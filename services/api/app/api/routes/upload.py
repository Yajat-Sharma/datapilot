"""CSV and PDF upload endpoints."""

from fastapi import APIRouter, Depends, File, UploadFile

from app.core.config import Settings, get_settings
from app.schemas.upload import PdfUploadResponse, UploadPreviewResponse
from app.services.csv_processor import process_uploaded_csv
from app.services.pdf_processor import process_uploaded_pdf

router = APIRouter(prefix="/api", tags=["upload"])


@router.post("/upload", response_model=UploadPreviewResponse)
async def upload_csv(
    file: UploadFile = File(..., description="CSV file to validate and preview"),
    settings: Settings = Depends(get_settings),
) -> UploadPreviewResponse:
    """Validate an uploaded CSV file, extract metadata, and return the first 10 rows."""
    try:
        return await process_uploaded_csv(upload_file=file, settings=settings)
    finally:
        await file.close()


@router.post("/upload/pdf", response_model=PdfUploadResponse)
async def upload_pdf(
    file: UploadFile = File(..., description="PDF file to extract text and tables from"),
    settings: Settings = Depends(get_settings),
) -> PdfUploadResponse:
    """Validate a PDF, detect scanned docs, extract text/tables, and register table sessions."""
    try:
        return await process_uploaded_pdf(upload_file=file, settings=settings)
    finally:
        await file.close()
