"""Pydantic schemas for reversible data cleaning operations, previews, and diffs."""

from typing import Literal
from pydantic import BaseModel, Field, model_validator

from app.schemas.profiling import DatasetProfileReport, QualityScoreBreakdown
from app.schemas.upload import CellValue


class CleaningOperation(BaseModel):
    """Single user-selected cleaning transformation."""

    operation_type: Literal[
        "remove_duplicates",
        "fill_missing_numeric",
        "fill_missing_categorical",
        "remove_columns",
        "convert_dtype",
        "trim_whitespace",
        "standardize_text_case",
        "standardize_dates",
        "merge_text_values",
    ]
    columns: list[str] = Field(default_factory=list)
    strategy: Literal["mean", "median", "mode", "custom"] | None = None
    custom_value: str | None = None
    target_dtype: Literal["integer", "float", "string", "boolean", "datetime"] | None = None
    case_style: Literal["most_frequent", "title", "lower", "upper"] | None = None
    # standardize_dates: how numeric dates like 05/03/2026 are read. 'auto' uses the order the
    # column's own values prove (25/03 is day-first) and refuses to guess when none does.
    date_order: Literal["auto", "DMY", "MDY"] | None = None
    # merge_text_values: exact spelling -> the value the user chose to keep.
    value_map: dict[str, str] | None = None

    @model_validator(mode="after")
    def validate_operation_fields(self) -> "CleaningOperation":
        if self.operation_type == "fill_missing_numeric":
            if not self.columns:
                raise ValueError("fill_missing_numeric requires at least one column.")
            if self.strategy not in ("mean", "median"):
                raise ValueError("fill_missing_numeric strategy must be 'mean' or 'median'.")
        elif self.operation_type == "fill_missing_categorical":
            if not self.columns:
                raise ValueError("fill_missing_categorical requires at least one column.")
            if self.strategy not in ("mode", "custom"):
                raise ValueError("fill_missing_categorical strategy must be 'mode' or 'custom'.")
            if self.strategy == "custom" and (self.custom_value is None or self.custom_value == ""):
                raise ValueError("fill_missing_categorical with strategy 'custom' requires custom_value.")
        elif self.operation_type == "remove_columns":
            if not self.columns:
                raise ValueError("remove_columns requires at least one column.")
        elif self.operation_type == "convert_dtype":
            if len(self.columns) != 1:
                raise ValueError("convert_dtype requires exactly one target column.")
            if self.target_dtype is None:
                raise ValueError("convert_dtype requires target_dtype.")
        elif self.operation_type == "standardize_text_case":
            if not self.columns:
                raise ValueError("standardize_text_case requires at least one column.")
            if self.case_style not in ("most_frequent", "title", "lower", "upper"):
                raise ValueError(
                    "standardize_text_case case_style must be 'most_frequent', 'title', 'lower', or 'upper'."
                )
        elif self.operation_type == "standardize_dates":
            if not self.columns:
                raise ValueError("standardize_dates requires at least one column.")
            if self.date_order is None:
                self.date_order = "auto"
        elif self.operation_type == "merge_text_values":
            if len(self.columns) != 1:
                raise ValueError("merge_text_values requires exactly one column.")
            if not self.value_map:
                raise ValueError("merge_text_values requires value_map (spelling -> value to keep).")
            if any(old == new for old, new in self.value_map.items()):
                raise ValueError("merge_text_values value_map must not map a value to itself.")
        return self


class CleaningRequest(BaseModel):
    """Ordered pipeline of cleaning operations to preview or apply."""

    operations: list[CleaningOperation] = Field(min_length=1)


class OperationChangeSummary(BaseModel):
    """Per-operation change metrics recorded during preview or apply."""

    operation_type: str
    description: str
    cells_changed: int = Field(ge=0)
    rows_removed: int = Field(ge=0)
    columns_removed: int = Field(ge=0)


class ColumnDriftMetric(BaseModel):
    """Statistical distribution drift guard comparing a numeric column before and after cleaning."""

    column: str
    mean_before: float | None = None
    mean_after: float | None = None
    mean_shift_pct: float | None = None
    median_before: float | None = None
    median_after: float | None = None
    std_shift_pct: float | None = None
    distortion_level: Literal["minimal", "moderate", "high"]


class CleaningDiffSummary(BaseModel):
    """Exact before-and-after change report for a cleaning pipeline."""

    rows_before: int = Field(ge=0)
    rows_after: int = Field(ge=0)
    rows_removed: int = Field(ge=0)
    columns_before: int = Field(ge=0)
    columns_after: int = Field(ge=0)
    columns_removed: int = Field(ge=0)
    cells_changed: int = Field(ge=0)
    total_affected_cells: int = Field(ge=0)
    missing_cells_before: int = Field(ge=0)
    missing_cells_after: int = Field(ge=0)
    duplicate_rows_before: int = Field(ge=0)
    duplicate_rows_after: int = Field(ge=0)
    quality_score_before: float = Field(ge=0.0, le=100.0)
    quality_score_after: float = Field(ge=0.0, le=100.0)
    quality_score_delta: float
    operations_applied: list[OperationChangeSummary]
    column_drift: list[ColumnDriftMetric] = Field(default_factory=list)


class DatasetRowsResponse(BaseModel):
    """One page of a file's rows, for previewing it without downloading.

    Paging, sorting, search and the changed-rows filter all run on the server, so they cover the
    whole file rather than only the rows already loaded.
    """

    dataset_id: str
    columns: list[str]
    rows: list[dict[str, CellValue]]
    offset: int = Field(ge=0)
    total_rows: int = Field(ge=0)
    # Rows left after the search and changed-rows filter (equals total_rows when neither is on).
    matched_rows: int = Field(default=0, ge=0)
    # 1-based position of each returned row in the cleaned file, so numbering survives sorting.
    row_numbers: list[int] = Field(default_factory=list)
    # Per returned row: the original upload's value for each cell that cleaning changed.
    changes: list[dict[str, CellValue]] = Field(default_factory=list)
    # False when the cleaned rows can't be traced back to the original (no highlighting then).
    diff_available: bool = False
    changed_row_count: int = Field(default=0, ge=0)
    changed_cell_count: int = Field(default=0, ge=0)


class AutoCleanResponse(BaseModel):
    """Summary of the one-click cleaned file: every suggested fix applied to the original upload."""

    dataset_id: str
    filename: str
    source_format: Literal["csv", "pdf", "xlsx"]
    quality_score_before: float = Field(ge=0.0, le=100.0)
    quality_score_after: float = Field(ge=0.0, le=100.0)
    quality_grade_after: str
    score_breakdown_after: QualityScoreBreakdown
    diff: CleaningDiffSummary
    fixes: list[str]
    # The same fixes as committable steps, so each can be switched off before applying.
    steps: list["AutoCleanStep"] = Field(default_factory=list)
    after_columns: list[str]
    after_preview_rows: list[dict[str, CellValue]]


class SnapshotMeta(BaseModel):
    """Metadata for one version in a dataset's reversible snapshot history."""

    version: int = Field(ge=0)
    label: str
    created_at: str
    row_count: int = Field(ge=0)
    column_count: int = Field(ge=1)
    quality_score: float = Field(ge=0.0, le=100.0)


class DatasetStateResponse(BaseModel):
    """Current state and preview of an active dataset session."""

    dataset_id: str
    filename: str
    file_size_bytes: int = Field(ge=0)
    current_version: int = Field(ge=0)
    can_undo: bool
    row_count: int = Field(ge=0)
    column_count: int = Field(ge=1)
    columns: list[str]
    preview_rows: list[dict[str, CellValue]]
    profile: DatasetProfileReport
    history: list[SnapshotMeta]
    # How the file was read: title lines skipped, total rows left out.
    notes: list[str] = Field(default_factory=list)


class CleaningResponse(BaseModel):
    """Response returned by clean/preview, clean/apply, undo, and reset."""

    dataset_id: str
    filename: str
    is_preview: bool
    current_version: int = Field(ge=0)
    can_undo: bool
    diff: CleaningDiffSummary
    before_columns: list[str]
    before_preview_rows: list[dict[str, CellValue]]
    after_columns: list[str]
    after_preview_rows: list[dict[str, CellValue]]
    after_profile: DatasetProfileReport
    history: list[SnapshotMeta]


class CleaningRecipeResponse(BaseModel):
    """Reproducible JSON recipe and standalone Pandas Python script for applied cleaning steps."""

    dataset_id: str
    filename: str
    current_version: int = Field(ge=0)
    operations: list[CleaningOperation] = Field(default_factory=list)
    python_script: str
    summary: str


class AutoCleanStep(BaseModel):
    """One suggested fix from the one-click clean, as an operation that can be committed."""

    index: int = Field(ge=0)
    operation: CleaningOperation
    description: str
    cells_changed: int = Field(ge=0)
    rows_removed: int = Field(ge=0)
    columns_removed: int = Field(ge=0)


class AutoCleanApplyRequest(BaseModel):
    """Commit the one-click fixes as a real snapshot, minus any the person switched off."""

    skip_steps: list[int] = Field(
        default_factory=list, description="Indexes of AutoCleanResponse.steps to leave out."
    )
    expected_version: int | None = Field(
        default=None,
        ge=0,
        description="Version the page was showing; the apply is refused (409) if it has moved on.",
    )


class AutoCleanApplyResponse(CleaningResponse):
    """Result of committing the one-click fixes."""

    applied_steps: list[int]
    # Chosen steps that no longer fit the current version (e.g. a column you already removed).
    skipped_steps: list[int] = Field(default_factory=list)


AutoCleanResponse.model_rebuild()
