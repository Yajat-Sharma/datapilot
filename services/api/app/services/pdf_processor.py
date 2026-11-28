"""Safe PDF upload validation, text/table extraction, and scanned-document detection."""

import tempfile
from pathlib import Path
from uuid import uuid4

import pandas as pd
import pdfplumber
from fastapi import UploadFile, status

from app.core.config import Settings
from app.core.exceptions import CSVValidationError
from app.schemas.upload import PdfUploadResponse
from app.services.dataset_store import get_dataset_store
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
                raise CSVValidationError(
                    f"File exceeds the {max_mb} MB upload limit.",
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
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


def _tables_to_dataframe(raw_tables: list[list[list[str | None]]]) -> pd.DataFrame | None:
    """Convert extracted PDF tables into a clean DataFrame without silently dropping data."""
    valid_tables = [t for t in raw_tables if t and len(t) >= 2 and any(any(c for c in r) for r in t)]
    if not valid_tables:
        return None

    # Pick the largest extracted table (or merge tables sharing identical headers).
    primary = max(valid_tables, key=lambda t: (len(t) * max(len(r) for r in t)))
    headers = _deduplicate_headers(primary[0])
    col_count = len(headers)

    rows: list[list[str | None]] = []
    for table in valid_tables:
        t_headers = _deduplicate_headers(table[0])
        if table is not primary and t_headers != headers:
            continue
        for raw_row in table[1:]:
            normalized_row = [
                (cell.strip() if isinstance(cell, str) and cell.strip() != "" else None)
                for cell in raw_row[:col_count]
            ]
            while len(normalized_row) < col_count:
                normalized_row.append(None)
            if any(val is not None for val in normalized_row):
                rows.append(normalized_row)

    if not rows:
        return None

    df = pd.DataFrame(rows, columns=headers)

    # Safely convert columns that are 100% numeric (ignoring missing cells).
    for col in df.columns:
        non_null = df[col].dropna()
        if non_null.empty:
            continue
        parsed = pd.to_numeric(non_null, errors="coerce")
        if bool(parsed.notna().all()):
            full_parsed = pd.to_numeric(df[col], errors="coerce")
            if bool((parsed % 1 == 0).all()):
                df[col] = full_parsed.astype("Int64" if df[col].isna().any() else "int64")
            else:
                df[col] = full_parsed.astype("float64")

    return df


def _extract_pdf_contents(
    temp_path: Path, filename: str, file_size_bytes: int, preview_limit: int
) -> PdfUploadResponse:
    try:
        with pdfplumber.open(temp_path) as pdf:
            page_count = len(pdf.pages)
            if page_count == 0:
                raise CSVValidationError(
                    "The uploaded PDF contains 0 pages.",
                    status_code=status.HTTP_400_BAD_REQUEST,
                )

            text_chunks: list[str] = []
            extracted_tables: list[list[list[str | None]]] = []
            total_images = 0

            for page in pdf.pages:
                page_text = (page.extract_text() or "").strip()
                if page_text:
                    text_chunks.append(page_text)
                total_images += len(page.images)
                page_tables = page.extract_tables() or []
                extracted_tables.extend(page_tables)
    except CSVValidationError:
        raise
    except Exception as exc:
        raise CSVValidationError(
            f"Unable to read PDF file ({exc}). Ensure it is not corrupted or password-protected.",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    full_text = "\n\n".join(text_chunks).strip()
    words = full_text.split()
    has_meaningful_text = sum(1 for ch in full_text if ch.isalnum()) >= 10

    df = _tables_to_dataframe(extracted_tables)

    if not has_meaningful_text and df is None:
        reason = (
            "This PDF appears to be a scanned image document without selectable text or embedded tables."
            if total_images > 0
            else "No selectable text or embedded tables were found in this PDF."
        )
        raise CSVValidationError(
            f"{reason} OCR is not enabled; please upload a text-based PDF with tables or export to CSV.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    text_preview = full_text[:2000]
    if df is None:
        return PdfUploadResponse(
            source_type="pdf",
            dataset_id=None,
            filename=filename,
            file_size_bytes=file_size_bytes,
            page_count=page_count,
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
    )
    columns = [str(c) for c in df.columns.tolist()]

    return PdfUploadResponse(
        source_type="pdf",
        dataset_id=session.dataset_id,
        filename=filename,
        file_size_bytes=file_size_bytes,
        page_count=page_count,
        table_count=len([t for t in extracted_tables if t and len(t) >= 2]),
        has_tables=True,
        is_scanned=False,
        word_count=len(words),
        extracted_text_preview=text_preview,
        row_count=int(df.shape[0]),
        column_count=int(df.shape[1]),
        columns=columns,
        preview_rows=dataframe_to_preview_rows(df, limit=preview_limit),
    )


async def process_uploaded_pdf(upload_file: UploadFile, settings: Settings) -> PdfUploadResponse:
    """Validate, temporarily store, extract text/tables from a PDF, and clean up temp storage."""
    clean_filename = _sanitize_pdf_filename(upload_file.filename)
    _validate_pdf_content_type(upload_file.content_type)

    with tempfile.TemporaryDirectory(prefix="datapilot_pdf_") as temp_dir:
        safe_temp_path = Path(temp_dir) / f"{uuid4().hex}.pdf"
        file_size_bytes = await _write_temp_pdf(
            upload_file=upload_file,
            temp_path=safe_temp_path,
            max_bytes=settings.max_upload_size_bytes,
        )
        return _extract_pdf_contents(
            temp_path=safe_temp_path,
            filename=clean_filename,
            file_size_bytes=file_size_bytes,
            preview_limit=settings.preview_row_limit,
        )
