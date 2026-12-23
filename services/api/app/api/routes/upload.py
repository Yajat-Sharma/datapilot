"""CSV, Excel, PDF and Google Sheets upload endpoints."""

from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.api.deps import sheet_listing_rate_limit, upload_rate_limit, upload_settings
from app.core.config import Settings
from app.schemas.upload import (
    ExcelSheetListResponse,
    GoogleSheetImportRequest,
    PdfTableListResponse,
    PdfUploadResponse,
    UploadPreviewResponse,
)
from app.services.csv_processor import process_uploaded_csv
from app.services.excel_processor import list_uploaded_excel_sheets, process_uploaded_excel
from app.services.gsheet_importer import import_google_sheet
from app.services.pdf_processor import list_uploaded_pdf_tables, process_uploaded_pdf

router = APIRouter(prefix="/api", tags=["upload"])
# Every route that stores a new dataset counts toward the visitor's upload limit.
_limited = [Depends(upload_rate_limit)]


@router.post("/upload", dependencies=_limited, response_model=UploadPreviewResponse)
async def upload_csv(
    file: UploadFile = File(..., description="CSV file to validate and preview"),
    keep_total_rows: bool = Form(
        default=False, description="Keep rows that look like totals (left out by default)"
    ),
    settings: Settings = Depends(upload_settings),
) -> UploadPreviewResponse:
    """Validate an uploaded CSV file, extract metadata, and return the first 10 rows."""
    try:
        return await process_uploaded_csv(
            upload_file=file, settings=settings, keep_total_rows=keep_total_rows
        )
    finally:
        await file.close()


@router.post(
    "/upload/excel/sheets",
    dependencies=[Depends(sheet_listing_rate_limit)],
    response_model=ExcelSheetListResponse,
)
async def list_excel_sheets(
    file: UploadFile = File(..., description=".xlsx workbook to list sheets from"),
    settings: Settings = Depends(upload_settings),
) -> ExcelSheetListResponse:
    """List a workbook's visible sheets so the user can pick one. Nothing is stored."""
    try:
        return await list_uploaded_excel_sheets(upload_file=file, settings=settings)
    finally:
        await file.close()


@router.post("/upload/excel", dependencies=_limited, response_model=UploadPreviewResponse)
async def upload_excel(
    file: UploadFile = File(..., description=".xlsx workbook"),
    sheet: str | None = Form(default=None, description="Sheet to analyze (first sheet if omitted)"),
    settings: Settings = Depends(upload_settings),
) -> UploadPreviewResponse:
    """Read one sheet of an .xlsx workbook, detect its header row, and register a dataset."""
    try:
        return await process_uploaded_excel(upload_file=file, settings=settings, sheet_name=sheet)
    finally:
        await file.close()


@router.post("/import/google-sheet", dependencies=_limited, response_model=UploadPreviewResponse)
async def import_from_google_sheet(
    body: GoogleSheetImportRequest,
    settings: Settings = Depends(upload_settings),
) -> UploadPreviewResponse:
    """Import one tab of a Google Sheet shared as "Anyone with the link"."""
    return await import_google_sheet(body.url, settings)


@router.post(
    "/upload/pdf/tables",
    dependencies=[Depends(sheet_listing_rate_limit)],
    response_model=PdfTableListResponse,
)
async def list_pdf_tables(
    file: UploadFile = File(..., description="PDF to list tables from"),
    settings: Settings = Depends(upload_settings),
) -> PdfTableListResponse:
    """List the tables in a PDF so the user can pick one. Nothing is stored."""
    try:
        return await list_uploaded_pdf_tables(upload_file=file, settings=settings)
    finally:
        await file.close()


@router.post("/upload/pdf", dependencies=_limited, response_model=PdfUploadResponse)
async def upload_pdf(
    file: UploadFile = File(..., description="PDF file to extract text and tables from"),
    table: int | None = Form(
        default=None, ge=0, description="Table to analyze, from /api/upload/pdf/tables (largest if omitted)"
    ),
    settings: Settings = Depends(upload_settings),
) -> PdfUploadResponse:
    """Validate a PDF, detect scanned docs, extract text/tables, and register one table as a dataset."""
    try:
        return await process_uploaded_pdf(upload_file=file, settings=settings, table_index=table)
    finally:
        await file.close()
