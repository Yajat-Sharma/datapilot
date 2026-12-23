"""Safe temporary CSV upload handling, validation, session storage, and preview generation."""

import tempfile
from pathlib import Path
from uuid import uuid4

import pandas as pd
from fastapi import UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.exceptions import CSVValidationError, FileTooLargeError
from app.schemas.upload import UploadPreviewResponse
from app.services.dataset_store import get_dataset_store
from app.services.serializers import dataframe_to_preview_rows
from app.services.type_inference import detect_text_encoding, read_csv_lossless

CHUNK_SIZE_BYTES = 64 * 1024  # Read uploads in 64 KB chunks to cap memory usage.

ALLOWED_MIME_TYPES = {
    "",
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "text/plain",
    "application/octet-stream",
    "text/x-csv",
    "application/x-csv",
}


def _sanitize_filename(raw_filename: str | None) -> str:
    """Strip directory paths and validate that the uploaded file has a .csv extension."""
    if not raw_filename:
        raise CSVValidationError(
            "A CSV file with a valid filename is required.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    clean_name = Path(raw_filename).name.strip()
    if not clean_name or Path(clean_name).suffix.lower() != ".csv":
        raise CSVValidationError(
            "Unsupported file format. Only .csv files are accepted.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return clean_name


def _validate_content_type(content_type: str | None) -> None:
    """Reject obvious non-CSV binary content types while allowing standard Windows CSV MIME types."""
    if not content_type:
        return
    normalized_type = content_type.split(";", 1)[0].strip().lower()
    if normalized_type not in ALLOWED_MIME_TYPES:
        raise CSVValidationError(
            f"Unsupported content type '{normalized_type}'. Please upload a valid CSV file.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


def _detect_encoding(file_path: Path) -> str:
    """Detect the encoding from the whole file (UTF-8 with optional BOM, else Windows-1252).

    Decoding only a prefix can split a multi-byte UTF-8 character at the cut and wrongly
    fall back to cp1252, silently garbling every non-ASCII character in the file.
    """
    raw = file_path.read_bytes()
    if not raw.strip():
        raise CSVValidationError(
            "The uploaded CSV file is empty or contains only whitespace.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    try:
        return detect_text_encoding(raw)
    except UnicodeDecodeError as exc:
        raise CSVValidationError(
            "Unable to decode file text. Save the CSV as UTF-8 and try again.",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc


async def _write_temp_csv(upload_file: UploadFile, temp_path: Path, max_bytes: int) -> int:
    """Stream an UploadFile to a temporary file while enforcing size and binary checks."""
    total_bytes = 0
    with temp_path.open("wb") as buffer:
        while True:
            chunk = await upload_file.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break

            if b"\x00" in chunk:
                raise CSVValidationError(
                    "Invalid CSV file: binary null bytes were detected.",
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
            "The uploaded CSV file is empty.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    return total_bytes


def _parse_csv_and_store(
    temp_path: Path,
    filename: str,
    file_size_bytes: int,
    preview_limit: int,
    keep_total_rows: bool = False,
) -> UploadPreviewResponse:
    """Read the temp CSV with Pandas, store an immutable session copy, and return a preview."""
    encoding = _detect_encoding(temp_path)

    try:
        notes: list[str] = []
        df = read_csv_lossless(
            str(temp_path), encoding=encoding, notes=notes, keep_total_rows=keep_total_rows
        )
    except pd.errors.EmptyDataError as exc:
        raise CSVValidationError(
            "The uploaded CSV file contains no columns or readable data.",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc
    except (pd.errors.ParserError, UnicodeDecodeError, ValueError) as exc:
        raise CSVValidationError(
            f"Malformed CSV file: {exc}",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    if df.shape[1] == 0:
        raise CSVValidationError(
            "The uploaded CSV file has no columns.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    columns = [str(col) for col in df.columns.tolist()]

    session = get_dataset_store().create_session(
        filename=filename,
        file_size_bytes=file_size_bytes,
        df=df,
        notes=notes,
        keep_total_rows=keep_total_rows,
    )

    return UploadPreviewResponse(
        dataset_id=session.dataset_id,
        filename=filename,
        file_size_bytes=file_size_bytes,
        row_count=int(df.shape[0]),
        column_count=int(df.shape[1]),
        columns=columns,
        preview_rows=dataframe_to_preview_rows(df, limit=preview_limit),
        notes=notes,
    )


async def process_uploaded_csv(
    upload_file: UploadFile, settings: Settings, keep_total_rows: bool = False
) -> UploadPreviewResponse:
    """Validate, temporarily store, parse, register session, and clean up temp upload."""
    clean_filename = _sanitize_filename(upload_file.filename)
    _validate_content_type(upload_file.content_type)

    with tempfile.TemporaryDirectory(prefix="datapilot_upload_") as temp_dir:
        safe_temp_path = Path(temp_dir) / f"{uuid4().hex}.csv"
        file_size_bytes = await _write_temp_csv(
            upload_file=upload_file,
            temp_path=safe_temp_path,
            max_bytes=settings.max_upload_size_bytes,
        )
        return await run_in_threadpool(
            _parse_csv_and_store,
            temp_path=safe_temp_path,
            filename=clean_filename,
            file_size_bytes=file_size_bytes,
            preview_limit=settings.preview_row_limit,
            keep_total_rows=keep_total_rows,
        )
