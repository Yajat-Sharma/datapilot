"""Pydantic schemas for health check and CSV upload responses."""

from typing import Literal, Union
from pydantic import BaseModel, Field

CellValue = Union[str, int, float, bool, None]


class HealthResponse(BaseModel):
    """Response returned by GET /health."""

    status: str = Field(examples=["ok"])
    service: str = Field(examples=["DataPilot API"])
    version: str = Field(examples=["0.1.0"])
    max_upload_mb: int = Field(examples=[10], description="Free plan upload limit")
    pro_max_upload_mb: int = Field(examples=[25])
    auth_enabled: bool = False
    billing_enabled: bool = False


class UploadPreviewResponse(BaseModel):
    """Structured summary and 10-row preview returned by POST /api/upload."""

    dataset_id: str | None = Field(
        default=None,
        description="Session identifier used by Phase 2 profiling and cleaning endpoints.",
    )
    filename: str = Field(description="Sanitized name of the uploaded CSV file.")
    file_size_bytes: int = Field(ge=0, description="Exact byte size of the uploaded file.")
    row_count: int = Field(ge=0, description="Total number of data rows in the CSV.")
    column_count: int = Field(ge=1, description="Total number of columns in the CSV.")
    columns: list[str] = Field(description="Ordered list of column names.")
    preview_rows: list[dict[str, CellValue]] = Field(
        description="First N rows (up to 10) serialized safely as JSON objects."
    )
    sheet_name: str | None = Field(
        default=None, description="Worksheet the data came from, for Excel uploads."
    )
    notes: list[str] = Field(
        default_factory=list,
        description="Plain-language notes about how the file was read (e.g. total rows left out).",
    )


class ExcelSheetInfo(BaseModel):
    """One visible worksheet in an uploaded workbook."""

    name: str
    row_count_estimate: int = Field(ge=0, description="Data rows below the first row, from the sheet's size.")
    column_count_estimate: int = Field(ge=0)


class ExcelSheetListResponse(BaseModel):
    """Sheets offered for analysis by POST /api/upload/excel/sheets."""

    sheets: list[ExcelSheetInfo]
    default_sheet: str


class GoogleSheetImportRequest(BaseModel):
    """Body of POST /api/import/google-sheet."""

    url: str = Field(min_length=1, max_length=2048)


class PdfUploadResponse(BaseModel):
    """Structured extraction result returned by POST /api/upload/pdf."""

    source_type: Literal["pdf"] = "pdf"
    dataset_id: str | None = None
    filename: str
    file_size_bytes: int = Field(ge=0)
    page_count: int = Field(ge=1)
    table_count: int = Field(ge=0)
    has_tables: bool
    is_scanned: bool = False
    word_count: int = Field(ge=0)
    extracted_text_preview: str = ""
    row_count: int = Field(default=0, ge=0)
    column_count: int = Field(default=0, ge=0)
    columns: list[str] = Field(default_factory=list)
    preview_rows: list[dict[str, CellValue]] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    table_index: int | None = Field(
        default=None, ge=0, description="Which table (from /api/upload/pdf/tables) the dataset holds."
    )
    table_name: str | None = Field(
        default=None, description='The chosen table, e.g. "Table 2 (page 3)", when the PDF has several.'
    )


class PdfTableInfo(BaseModel):
    """One table found in a PDF: a header row and the rows under it, across pages."""

    index: int = Field(ge=0)
    name: str = Field(description='e.g. "Table 2 (pages 3-4)"')
    first_page: int = Field(ge=1)
    last_page: int = Field(ge=1)
    row_count_estimate: int = Field(ge=0, description="Rows under the header, before cleaning.")
    column_count: int = Field(ge=0)
    columns: list[str] = Field(description="The table's header row.")


class PdfTableListResponse(BaseModel):
    """Tables offered for analysis by POST /api/upload/pdf/tables."""

    tables: list[PdfTableInfo]
    default_table: int | None = Field(
        default=None, description="Index of the largest table; null when the PDF has none."
    )
