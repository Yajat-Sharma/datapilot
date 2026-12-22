"""Safe PDF upload validation, text/table extraction, and scanned-document detection."""

import re
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

import pandas as pd
import pdfplumber
from fastapi import UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.exceptions import CSVValidationError, FileTooLargeError
from app.schemas.upload import PdfTableInfo, PdfTableListResponse, PdfUploadResponse
from app.services.dataset_store import get_dataset_store
from app.services.type_inference import infer_column_types
from app.services.summary_rows import split_summary_rows, summary_rows_note
from app.services.serializers import dataframe_to_preview_rows

CHUNK_SIZE_BYTES = 64 * 1024

ALLOWED_PDF_MIME_TYPES = {
    "",
    "application/pdf",
    "application/x-pdf",
    "application/octet-stream",
}


def _sanitize_pdf_filename(raw_filename: str | None) -> str:
    if not raw_filename:
        raise CSVValidationError(
            "A PDF file with a valid filename is required.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    clean_name = Path(raw_filename).name.strip()
    if not clean_name or Path(clean_name).suffix.lower() != ".pdf":
        raise CSVValidationError(
            "Unsupported file format. Only .pdf files are accepted on this endpoint.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return clean_name


def _validate_pdf_content_type(content_type: str | None) -> None:
    if not content_type:
        return
    normalized = content_type.split(";", 1)[0].strip().lower()
    if normalized not in ALLOWED_PDF_MIME_TYPES:
        raise CSVValidationError(
            f"Unsupported content type '{normalized}'. Please upload a valid PDF file.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


async def _write_temp_pdf(upload_file: UploadFile, temp_path: Path, max_bytes: int) -> int:
    total_bytes = 0
    header_checked = False
    with temp_path.open("wb") as buffer:
        while True:
            chunk = await upload_file.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break

            if not header_checked:
                header_checked = True
                if not chunk.lstrip().startswith(b"%PDF-"):
                    raise CSVValidationError(
                        "Invalid PDF file: missing %PDF- header.",
                        status_code=status.HTTP_400_BAD_REQUEST,
                    )

            total_bytes += len(chunk)
            if total_bytes > max_bytes:
                max_mb = max_bytes // (1024 * 1024)
                raise FileTooLargeError(
                    f"File exceeds the {max_mb} MB upload limit.",
                )
            buffer.write(chunk)

    if total_bytes == 0:
        raise CSVValidationError(
            "The uploaded PDF file is empty.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return total_bytes


def _deduplicate_headers(raw_headers: list[str | None]) -> list[str]:
    seen: dict[str, int] = {}
    cleaned: list[str] = []
    for idx, cell in enumerate(raw_headers):
        base = (cell or "").strip() or f"column_{idx + 1}"
        base = " ".join(base.split())
        count = seen.get(base, 0) + 1
        seen[base] = count
        cleaned.append(base if count == 1 else f"{base}_{count}")
    return cleaned


_TEXT_TABLE_SETTINGS = {"vertical_strategy": "text", "horizontal_strategy": "text"}


def _looks_like_data_table(table: list[list[str | None]] | None) -> bool:
    """Whether a text-aligned table is real data rather than a paragraph split into columns.

    Needs 3+ columns and 3+ body rows, mostly filled cells, and a column that is mostly numbers.
    """
    if not table or len(table) < 4:
        return False
    width = max(len(row) for row in table)
    if width < 3:
        return False
    body = table[1:]
    cells = [cell for row in body for cell in row]
    filled = [c for c in cells if isinstance(c, str) and c.strip()]
    if len(filled) < 0.6 * width * len(body):
        return False
    for col in range(width):
        values = [row[col] for row in body if col < len(row) and isinstance(row[col], str) and row[col].strip()]
        numeric = sum(1 for v in values if re.fullmatch(r"[\s(+-]*[$€£¥₹]?[\d.,\s]+%?\)?", v))
        if values and numeric >= 0.8 * len(body):
            return True
    return False


RawTable = list[list[str | None]]


@dataclass
class _PdfTable:
    """One table a user can pick: a header row and every page-table that repeats it."""

    headers: list[str]
    parts: list[RawTable] = field(default_factory=list)
    first_page: int = 1
    last_page: int = 1

    @property
    def row_count(self) -> int:
        return sum(len(part) - 1 for part in self.parts)

    def name(self, index: int) -> str:
        pages = (
            f"page {self.first_page}"
            if self.first_page == self.last_page
            else f"pages {self.first_page}-{self.last_page}"
        )
        return f"Table {index + 1} ({pages})"


def _group_tables(raw_tables: list[tuple[int, RawTable]]) -> list[_PdfTable]:
    """Group page-tables by header row, in the order they first appear.

    A table that runs over several pages repeats its header on each, so tables sharing an
    identical header are one table; a different header starts a separate one.
    """
    groups: dict[tuple[str, ...], _PdfTable] = {}
    for page, table in raw_tables:
        if not table or len(table) < 2 or not any(any(cell for cell in row) for row in table):
            continue
        headers = _deduplicate_headers(table[0])
        group = groups.get(tuple(headers))
        if group is None:
            group = groups[tuple(headers)] = _PdfTable(headers=headers, first_page=page)
        group.parts.append(table)
        group.last_page = max(group.last_page, page)
    return list(groups.values())


def _default_table(tables: list[_PdfTable]) -> int | None:
    """The table with the most cells: usually the data rather than a header box or legend."""
    if not tables:
        return None
    return max(range(len(tables)), key=lambda i: tables[i].row_count * len(tables[i].headers))


def _table_to_dataframe(table: _PdfTable, notes: list[str] | None = None) -> pd.DataFrame | None:
    """Convert one (possibly multi-page) table into a clean DataFrame without dropping data.

    Total/subtotal rows are left out (see ``summary_rows``) and a note is appended to ``notes``.
    """
    col_count = len(table.headers)
    rows: list[list[str | None]] = []
    for part in table.parts:
        for raw_row in part[1:]:
            normalized_row = [
                (cell.strip() if isinstance(cell, str) and cell.strip() != "" else None)
                for cell in raw_row[:col_count]
            ]
            while len(normalized_row) < col_count:
                normalized_row.append(None)
            if any(val is not None for val in normalized_row):
                rows.append(normalized_row)

    rows, removed = split_summary_rows(rows)
    note = summary_rows_note(len(removed))
    if note and notes is not None:
        notes.append(note)

    if not rows:
        return None

    # Convert columns only where typing is lossless (leading-zero codes and huge IDs stay text).
    return infer_column_types(pd.DataFrame(rows, columns=table.headers))


def _tables_to_dataframe(
    raw_tables: list[RawTable], notes: list[str] | None = None
) -> pd.DataFrame | None:
    """The largest table of a list of page-tables as a DataFrame (pages unknown)."""
    tables = _group_tables([(1, table) for table in raw_tables])
    default = _default_table(tables)
    return None if default is None else _table_to_dataframe(tables[default], notes)


@dataclass
class _PdfContents:
    page_count: int
    text: str
    image_count: int
    tables: list[_PdfTable]


def _read_pdf(temp_path: Path) -> _PdfContents:
    """Extract text and tables (with their page numbers) from a PDF on disk."""
    try:
        with pdfplumber.open(temp_path) as pdf:
            page_count = len(pdf.pages)
            if page_count == 0:
                raise CSVValidationError(
                    "The uploaded PDF contains 0 pages.",
                    status_code=status.HTTP_400_BAD_REQUEST,
                )

            text_chunks: list[str] = []
            extracted: list[tuple[int, RawTable]] = []
            total_images = 0

            for number, page in enumerate(pdf.pages, start=1):
                page_text = (page.extract_text() or "").strip()
                if page_text:
                    text_chunks.append(page_text)
                total_images += len(page.images)
                extracted.extend((number, table) for table in page.extract_tables() or [])

            if not extracted:
                # Borderless statements and invoices have no ruling lines for the default
                # strategy to follow; fall back to aligning columns on the words themselves.
                for number, page in enumerate(pdf.pages, start=1):
                    text_tables = page.extract_tables(_TEXT_TABLE_SETTINGS) or []
                    extracted.extend((number, t) for t in text_tables if _looks_like_data_table(t))
    except CSVValidationError:
        raise
    except Exception as exc:
        raise CSVValidationError(
            f"Unable to read PDF file ({exc}). Ensure it is not corrupted or password-protected.",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    return _PdfContents(
        page_count=page_count,
        text="\n\n".join(text_chunks).strip(),
        image_count=total_images,
        tables=_group_tables(extracted),
    )


def _list_tables(temp_path: Path) -> PdfTableListResponse:
    contents = _read_pdf(temp_path)
    tables = [
        PdfTableInfo(
            index=i,
            name=table.name(i),
            first_page=table.first_page,
            last_page=table.last_page,
            row_count_estimate=table.row_count,
            column_count=len(table.headers),
            columns=table.headers,
        )
        for i, table in enumerate(contents.tables)
    ]
    return PdfTableListResponse(tables=tables, default_table=_default_table(contents.tables))


def _extract_pdf_contents(
    temp_path: Path,
    filename: str,
    file_size_bytes: int,
    preview_limit: int,
    table_index: int | None = None,
) -> PdfUploadResponse:
    contents = _read_pdf(temp_path)
    tables = contents.tables
    if table_index is not None and not 0 <= table_index < len(tables):
        found = f"only {len(tables)} table{'s' if len(tables) != 1 else ''}" if tables else "no tables"
        raise CSVValidationError(
            f"This PDF has {found}, so there's no table {table_index + 1}. Pick one from the list.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    chosen = table_index if table_index is not None else _default_table(tables)

    full_text = contents.text
    words = full_text.split()
    has_meaningful_text = sum(1 for ch in full_text if ch.isalnum()) >= 10

    notes: list[str] = []
    df = _table_to_dataframe(tables[chosen], notes) if chosen is not None else None

    if df is None and table_index is not None:
        raise CSVValidationError(
            f"{tables[table_index].name(table_index)} has no data rows. Pick another table.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    if not has_meaningful_text and df is None:
        reason = (
            "This PDF appears to be a scanned image document without selectable text or embedded tables."
            if contents.image_count > 0
            else "No selectable text or embedded tables were found in this PDF."
        )
        raise CSVValidationError(
            f"{reason} OCR is not enabled; please upload a text-based PDF with tables or export to CSV.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    text_preview = full_text[:2000]
    if df is None or chosen is None:
        return PdfUploadResponse(
            source_type="pdf",
            dataset_id=None,
            filename=filename,
            file_size_bytes=file_size_bytes,
            page_count=contents.page_count,
            table_count=0,
            has_tables=False,
            is_scanned=False,
            word_count=len(words),
            extracted_text_preview=text_preview,
        )

    session = get_dataset_store().create_session(
        filename=filename,
        file_size_bytes=file_size_bytes,
        df=df,
        notes=notes,
    )

    return PdfUploadResponse(
        source_type="pdf",
        dataset_id=session.dataset_id,
        filename=filename,
        file_size_bytes=file_size_bytes,
        page_count=contents.page_count,
        table_count=len(tables),
        has_tables=True,
        is_scanned=False,
        word_count=len(words),
        extracted_text_preview=text_preview,
        row_count=int(df.shape[0]),
        column_count=int(df.shape[1]),
        columns=[str(c) for c in df.columns.tolist()],
        preview_rows=dataframe_to_preview_rows(df, limit=preview_limit),
        notes=notes,
        table_index=chosen,
        table_name=tables[chosen].name(chosen) if len(tables) > 1 else None,
    )


async def _with_temp_pdf(upload_file: UploadFile, settings: Settings, work):  # type: ignore[no-untyped-def]
    """Validate and save the upload to a private temp file, run `work(path, size)`, then delete it."""
    _validate_pdf_content_type(upload_file.content_type)
    with tempfile.TemporaryDirectory(prefix="datapilot_pdf_") as temp_dir:
        safe_temp_path = Path(temp_dir) / f"{uuid4().hex}.pdf"
        file_size_bytes = await _write_temp_pdf(
            upload_file=upload_file,
            temp_path=safe_temp_path,
            max_bytes=settings.max_upload_size_bytes,
        )
        return await run_in_threadpool(work, safe_temp_path, file_size_bytes)


async def list_uploaded_pdf_tables(upload_file: UploadFile, settings: Settings) -> PdfTableListResponse:
    """Return the tables found in an uploaded PDF without creating a dataset."""
    _sanitize_pdf_filename(upload_file.filename)
    return await _with_temp_pdf(upload_file, settings, lambda path, _size: _list_tables(path))


async def process_uploaded_pdf(
    upload_file: UploadFile, settings: Settings, table_index: int | None = None
) -> PdfUploadResponse:
    """Validate, temporarily store, extract text/tables from a PDF, and clean up temp storage.

    ``table_index`` picks one of the tables listed by ``list_uploaded_pdf_tables``; by default
    the largest is used.
    """
    clean_filename = _sanitize_pdf_filename(upload_file.filename)
    return await _with_temp_pdf(
        upload_file,
        settings,
        lambda path, size: _extract_pdf_contents(
            temp_path=path,
            filename=clean_filename,
            file_size_bytes=size,
            preview_limit=settings.preview_row_limit,
            table_index=table_index,
        ),
    )
