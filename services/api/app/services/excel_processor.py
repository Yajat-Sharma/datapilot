"""Excel (.xlsx) upload: list sheets, find the header row, and register a lossless dataset.

Cells are turned into text first and then typed with the same lossless rules as CSV uploads
(``infer_column_types``), so leading-zero codes stay text, whole numbers stay integers and
dates become ISO strings instead of being reformatted.
"""

import datetime as dt
import math
import tempfile
from pathlib import Path
from uuid import uuid4

import numpy as np
import pandas as pd
from fastapi import UploadFile, status
from fastapi.concurrency import run_in_threadpool
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from app.core.config import Settings
from app.core.exceptions import CSVValidationError, FileTooLargeError
from app.schemas.upload import ExcelSheetInfo, ExcelSheetListResponse, UploadPreviewResponse
from app.services.dataset_store import get_dataset_store
from app.services.serializers import dataframe_to_preview_rows
from app.services.type_inference import infer_column_types
from app.services.summary_rows import split_summary_rows, summary_rows_note

CHUNK_SIZE_BYTES = 64 * 1024
# .xlsx files are zip archives; a small file can expand to a huge sheet, so cap the cells read.
MAX_CELLS = 5_000_000
# Rows scanned when looking for the header row (title rows and notes usually sit above it).
HEADER_SCAN_ROWS = 30

ALLOWED_EXCEL_MIME_TYPES = {
    "",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
    "application/zip",
    "application/x-zip-compressed",
}


def _sanitize_excel_filename(raw_filename: str | None) -> str:
    if not raw_filename:
        raise CSVValidationError("An Excel file with a valid filename is required.")
    clean_name = Path(raw_filename).name.strip()
    suffix = Path(clean_name).suffix.lower()
    if suffix == ".xls":
        raise CSVValidationError(
            "Old .xls files aren't supported. Open the file in Excel and save it as .xlsx."
        )
    if not clean_name or suffix != ".xlsx":
        raise CSVValidationError("Unsupported file format. Only .xlsx files are accepted here.")
    return clean_name


def _validate_excel_content_type(content_type: str | None) -> None:
    if not content_type:
        return
    normalized = content_type.split(";", 1)[0].strip().lower()
    if normalized not in ALLOWED_EXCEL_MIME_TYPES:
        raise CSVValidationError(
            f"Unsupported content type '{normalized}'. Please upload a valid .xlsx file."
        )


async def _write_temp_excel(upload_file: UploadFile, temp_path: Path, max_bytes: int) -> int:
    total_bytes = 0
    header_checked = False
    with temp_path.open("wb") as buffer:
        while True:
            chunk = await upload_file.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break
            if not header_checked:
                header_checked = True
                if not chunk.startswith(b"PK\x03\x04"):
                    raise CSVValidationError(
                        "This doesn't look like an .xlsx file. Save it from Excel as .xlsx and try again."
                    )
            total_bytes += len(chunk)
            if total_bytes > max_bytes:
                max_mb = max_bytes // (1024 * 1024)
                raise FileTooLargeError(
                    f"File exceeds the {max_mb} MB upload limit.",
                )
            buffer.write(chunk)

    if total_bytes == 0:
        raise CSVValidationError("The uploaded Excel file is empty.")
    return total_bytes


def _open_workbook(path: Path):  # type: ignore[no-untyped-def]
    try:
        # data_only: read the last calculated value of formulas, not the formula text.
        return load_workbook(path, read_only=True, data_only=True)
    except (InvalidFileException, KeyError, OSError, ValueError) as exc:
        raise CSVValidationError(
            "Couldn't open this Excel file. It may be damaged or password-protected."
        ) from exc
    except Exception as exc:  # zipfile.BadZipFile and other parser errors
        raise CSVValidationError(
            "Couldn't open this Excel file. It may be damaged or password-protected."
        ) from exc


def _visible_sheets(workbook) -> list:  # type: ignore[no-untyped-def]
    return [ws for ws in workbook.worksheets if getattr(ws, "sheet_state", "visible") == "visible"]


def cell_to_text(value: object) -> str:
    """Render one Excel cell as the text a CSV export would hold ("" for empty)."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return ""
        if value.is_integer() and abs(value) < 2**53:
            return str(int(value))
        return repr(value)
    if isinstance(value, dt.datetime):
        if value.time() == dt.time(0, 0):
            return value.date().isoformat()
        return value.isoformat(sep=" ")
    if isinstance(value, (dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, dt.timedelta):
        return str(value)
    return str(value)


def _looks_numeric(text: str) -> bool:
    try:
        float(text.replace(",", ""))
        return True
    except ValueError:
        return False


def find_header_row(rows: list[list[str]]) -> int:
    """Index of the row that holds column names, skipping titles and notes above the table.

    The header is the first row that fills at least half of the table's width with mostly
    non-numeric labels. A one-cell title ("Q3 sales report") or a blank spacer never qualifies.
    """
    scan = rows[:HEADER_SCAN_ROWS]
    filled = [sum(1 for cell in row if cell.strip()) for row in scan]
    width = max(filled, default=0)
    if width == 0:
        return 0
    needed = 1 if width == 1 else max(2, math.ceil(width * 0.5))
    for index, row in enumerate(scan):
        labels = [cell for cell in row if cell.strip()]
        if len(labels) < needed:
            continue
        text_labels = sum(1 for cell in labels if not _looks_numeric(cell))
        if text_labels / len(labels) >= 0.6:
            return index
    # No label-like row: treat the first non-empty row as the header, like a CSV.
    return next(i for i, count in enumerate(filled) if count > 0)


def _unique_column_names(raw: list[str]) -> list[str]:
    names: list[str] = []
    seen: dict[str, int] = {}
    for position, label in enumerate(raw, start=1):
        name = label.strip() or f"Column {position}"
        count = seen.get(name, 0) + 1
        seen[name] = count
        names.append(name if count == 1 else f"{name} ({count})")
    return names


def _read_sheet_rows(worksheet) -> list[list[str]]:  # type: ignore[no-untyped-def]
    rows: list[list[str]] = []
    cells_read = 0
    for raw_row in worksheet.iter_rows(values_only=True):
        cells_read += len(raw_row)
        if cells_read > MAX_CELLS:
            raise CSVValidationError(
                "This sheet is too large to analyze (over 5 million cells). "
                "Remove unused rows or columns, or split it into smaller files.",
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            )
        rows.append([cell_to_text(value) for value in raw_row])
    return rows


def sheet_rows_to_dataframe(rows: list[list[str]], notes: list[str] | None = None) -> pd.DataFrame:
    """Turn raw sheet rows into a typed DataFrame using the detected header row.

    Total/subtotal rows are left out (see ``summary_rows``); a note saying so is appended to
    ``notes`` when given.
    """
    non_empty = [row for row in rows if any(cell.strip() for cell in row)]
    if not non_empty:
        raise CSVValidationError("This sheet is empty. Pick a sheet that contains a table.")

    # Keep the original blank rows out of header detection but preserve order.
    header_index = find_header_row(non_empty)
    header = non_empty[header_index]
    body = non_empty[header_index + 1 :]

    # Drop columns that are empty in the header and in every data row (Excel's trailing blanks).
    width = max(len(row) for row in [header, *body])
    padded = [row + [""] * (width - len(row)) for row in [header, *body]]
    keep = [col for col in range(width) if any(row[col].strip() for row in padded)]
    if not keep:
        raise CSVValidationError("This sheet is empty. Pick a sheet that contains a table.")

    columns = _unique_column_names([padded[0][col] for col in keep])
    data, removed = split_summary_rows([[row[col] for col in keep] for row in padded[1:]])
    note = summary_rows_note(len(removed))
    if note and notes is not None:
        notes.append(note)

    raw_df = pd.DataFrame(data, columns=columns, dtype=object)
    # Exactly-empty cells are missing, as with CSV uploads (na_values=[""]); "  " stays text.
    raw_df = raw_df.where(raw_df != "", np.nan)
    return infer_column_types(raw_df)


def _list_sheets(path: Path) -> ExcelSheetListResponse:
    workbook = _open_workbook(path)
    try:
        sheets: list[ExcelSheetInfo] = []
        for ws in _visible_sheets(workbook):
            max_row = ws.max_row or 0
            max_col = ws.max_column or 0
            sheets.append(
                ExcelSheetInfo(
                    name=ws.title,
                    row_count_estimate=max(max_row - 1, 0),
                    column_count_estimate=max_col,
                )
            )
    finally:
        workbook.close()

    if not sheets:
        raise CSVValidationError("This workbook has no visible sheets.")
    # Default to the largest sheet: usually the data, not a cover page or notes.
    default = max(sheets, key=lambda s: s.row_count_estimate * max(s.column_count_estimate, 1))
    return ExcelSheetListResponse(sheets=sheets, default_sheet=default.name)


def _parse_excel_and_store(
    temp_path: Path,
    filename: str,
    file_size_bytes: int,
    sheet_name: str | None,
    preview_limit: int,
) -> UploadPreviewResponse:
    workbook = _open_workbook(temp_path)
    try:
        sheets = _visible_sheets(workbook)
        if not sheets:
            raise CSVValidationError("This workbook has no visible sheets.")
        if sheet_name is None:
            worksheet = sheets[0]
        else:
            matches = [ws for ws in sheets if ws.title == sheet_name]
            if not matches:
                raise CSVValidationError(f"There's no sheet called '{sheet_name}' in this workbook.")
            worksheet = matches[0]
        rows = _read_sheet_rows(worksheet)
        chosen_sheet = worksheet.title
    finally:
        workbook.close()

    notes: list[str] = []
    df = sheet_rows_to_dataframe(rows, notes)
    session = get_dataset_store().create_session(
        filename=filename, file_size_bytes=file_size_bytes, df=df, notes=notes
    )
    return UploadPreviewResponse(
        dataset_id=session.dataset_id,
        filename=filename,
        file_size_bytes=file_size_bytes,
        row_count=int(df.shape[0]),
        column_count=int(df.shape[1]),
        columns=[str(col) for col in df.columns],
        preview_rows=dataframe_to_preview_rows(df, limit=preview_limit),
        sheet_name=chosen_sheet,
        notes=notes,
    )


async def list_uploaded_excel_sheets(
    upload_file: UploadFile, settings: Settings
) -> ExcelSheetListResponse:
    """Return the visible sheets of an uploaded workbook without creating a dataset."""
    _sanitize_excel_filename(upload_file.filename)
    _validate_excel_content_type(upload_file.content_type)
    with tempfile.TemporaryDirectory(prefix="datapilot_xlsx_") as temp_dir:
        temp_path = Path(temp_dir) / f"{uuid4().hex}.xlsx"
        await _write_temp_excel(upload_file, temp_path, settings.max_upload_size_bytes)
        return await run_in_threadpool(_list_sheets, temp_path)


async def process_uploaded_excel(
    upload_file: UploadFile, settings: Settings, sheet_name: str | None
) -> UploadPreviewResponse:
    """Validate an .xlsx upload, read one sheet losslessly, and register a dataset session."""
    clean_filename = _sanitize_excel_filename(upload_file.filename)
    _validate_excel_content_type(upload_file.content_type)
    with tempfile.TemporaryDirectory(prefix="datapilot_xlsx_") as temp_dir:
        temp_path = Path(temp_dir) / f"{uuid4().hex}.xlsx"
        file_size_bytes = await _write_temp_excel(
            upload_file, temp_path, settings.max_upload_size_bytes
        )
        return await run_in_threadpool(
            _parse_excel_and_store,
            temp_path=temp_path,
            filename=clean_filename,
            file_size_bytes=file_size_bytes,
            sheet_name=sheet_name,
            preview_limit=settings.preview_row_limit,
        )
