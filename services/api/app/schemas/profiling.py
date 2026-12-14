"""Pydantic schemas for Phase 2 data profiling, quality scoring, and recommendations."""

from typing import Any, Literal
from pydantic import BaseModel, Field


class CategoryFrequency(BaseModel):
    """Frequency entry for categorical or text column distributions."""

    value: str
    count: int = Field(ge=0)
    percentage: float = Field(ge=0.0, le=100.0)


class NumericStats(BaseModel):
    """Summary statistics and IQR outlier diagnostics for a numeric column."""

    mean: float | None = None
    median: float | None = None
    std: float | None = None
    min: float | None = None
    max: float | None = None
    q1: float | None = None
    q3: float | None = None
    iqr: float | None = None
    skewness: float | None = None
    outlier_lower_bound: float | None = None
    outlier_upper_bound: float | None = None
    outlier_count: int = Field(default=0, ge=0)
    outlier_percentage: float = Field(default=0.0, ge=0.0, le=100.0)


class FlaggedAnomalyRow(BaseModel):
    """Specific row flagged during profiling for IQR outliers or domain checks."""

    row_number: int = Field(ge=1)
    column: str
    value: str
    reason: str
    row_preview: dict[str, Any] = Field(default_factory=dict)


class TextCluster(BaseModel):
    """Spellings in one column that probably mean the same thing ('North America' / 'N. America').

    Only a suggestion: nothing changes until the user picks the value to keep.
    """

    variants: list[CategoryFrequency]
    suggested_value: str


class NearDuplicateGroup(BaseModel):
    """Rows that share a key (an ID or email) but differ elsewhere, listed for review, never deleted."""

    key_column: str
    key_value: str
    row_numbers: list[int]
    differing_columns: list[str]
    rows: list[dict[str, Any]] = Field(default_factory=list)


class ColumnProfile(BaseModel):
    """Detailed column-level quality metrics and distribution profile."""

    name: str
    inferred_type: Literal["numeric", "categorical", "boolean", "datetime", "text"]
    pandas_dtype: str
    total_count: int = Field(ge=0)
    non_null_count: int = Field(ge=0)
    missing_count: int = Field(ge=0)
    missing_percentage: float = Field(ge=0.0, le=100.0)
    unique_count: int = Field(ge=0)
    whitespace_issue_count: int = Field(default=0, ge=0)
    case_collision_count: int = Field(default=0, ge=0)
    case_collision_examples: list[str] = Field(default_factory=list)
    quality_status: Literal["good", "warning", "needs_attention"]
    issues: list[str] = Field(default_factory=list)
    numeric_stats: NumericStats | None = None
    top_categories: list[CategoryFrequency] = Field(default_factory=list)
    text_clusters: list[TextCluster] = Field(default_factory=list)


class QualityScoreBreakdown(BaseModel):
    """Transparent component scores summing to the 0-100 overall quality score."""

    completeness_score: float = Field(ge=0.0, le=40.0)
    uniqueness_score: float = Field(ge=0.0, le=25.0)
    outlier_score: float = Field(ge=0.0, le=20.0)
    formatting_score: float = Field(ge=0.0, le=15.0)
    formula_summary: str


class CleaningRecommendation(BaseModel):
    """Deterministic, rule-based cleaning suggestion derived from the column profile."""

    id: str
    operation_type: Literal[
        "remove_duplicates",
        "fill_missing_numeric",
        "fill_missing_categorical",
        "trim_whitespace",
        "standardize_text_case",
        "convert_dtype",
        "remove_columns",
        "standardize_dates",
    ]
    title: str
    description: str
    impact_summary: str
    priority: Literal["high", "medium", "low"]
    column: str | None = None
    suggested_params: dict[str, Any] = Field(default_factory=dict)
    # False when the fix is right for most rows but some need a person's eye (one-click auto-clean
    # skips it; it is still offered in the custom cleaning view).
    auto_apply: bool = True


class DatasetProfileReport(BaseModel):
    """Full dataset quality report returned by GET /api/datasets/{dataset_id}/profile."""

    dataset_id: str
    filename: str
    version: int = Field(ge=0)
    row_count: int = Field(ge=0)
    column_count: int = Field(ge=1)
    total_cells: int = Field(ge=0)
    missing_cell_count: int = Field(ge=0)
    missing_percentage: float = Field(ge=0.0, le=100.0)
    duplicate_row_count: int = Field(ge=0)
    duplicate_percentage: float = Field(ge=0.0, le=100.0)
    quality_score: float = Field(ge=0.0, le=100.0)
    quality_grade: Literal["Excellent", "Good", "Fair", "Poor"]
    score_breakdown: QualityScoreBreakdown
    columns: list[ColumnProfile]
    recommendations: list[CleaningRecommendation]
    flagged_rows: list[FlaggedAnomalyRow] = Field(default_factory=list)
    near_duplicate_groups: list[NearDuplicateGroup] = Field(default_factory=list)
    near_duplicate_group_count: int = Field(default=0, ge=0)
