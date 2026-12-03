"""CSV, Excel, PDF and Google Sheets upload endpoints."""

from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.api.deps import upload_settings
from app.core.config import Settings
from app.schemas.upload import (
    ExcelSheetListResponse,
    GoogleSheetImportRequest,
    PdfUploadResponse,
    UploadPreviewResponse,
)
from app.services.csv_processor import process_uploaded_csv
from app.services.excel_processor import list_uploaded_excel_sheets, process_uploaded_excel
from app.services.gsheet_importer import import_google_sheet
from app.services.pdf_processor import process_uploaded_pdf

router = APIRouter(prefix="/api", tags=["upload"])


@router.post("/upload", response_model=UploadPreviewResponse)
async def upload_csv(
    file: UploadFile = File(..., description="CSV file to validate and preview"),
    settings: Settings = Depends(upload_settings),
) -> UploadPreviewResponse:
    """Validate an uploaded CSV file, extract metadata, and return the first 10 rows."""
    try:
        return await process_uploaded_csv(upload_file=file, settings=settings)
    finally:
        await file.close()


@router.post("/upload/excel/sheets", response_model=ExcelSheetListResponse)
async def list_excel_sheets(
    file: UploadFile = File(..., description=".xlsx workbook to list sheets from"),
    settings: Settings = Depends(upload_settings),
) -> ExcelSheetListResponse:
    """List a workbook's visible sheets so the user can pick one. Nothing is stored."""
    try:
        return await list_uploaded_excel_sheets(upload_file=file, settings=settings)
    finally:
        await file.close()


@router.post("/upload/excel", response_model=UploadPreviewResponse)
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


@router.post("/import/google-sheet", response_model=UploadPreviewResponse)
async def import_from_google_sheet(
    body: GoogleSheetImportRequest,
    settings: Settings = Depends(upload_settings),
) -> UploadPreviewResponse:
    """Import one tab of a Google Sheet shared as "Anyone with the link"."""
    return await import_google_sheet(body.url, settings)


@router.post("/upload/pdf", response_model=PdfUploadResponse)
async def upload_pdf(
    file: UploadFile = File(..., description="PDF file to extract text and tables from"),
    settings: Settings = Depends(upload_settings),
) -> PdfUploadResponse:
    """Validate a PDF, detect scanned docs, extract text/tables, and register table sessions."""
    try:
        return await process_uploaded_pdf(upload_file=file, settings=settings)
    finally:
        await file.close()
