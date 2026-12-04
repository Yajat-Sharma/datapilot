"""Pydantic schemas for Phase 3 Exploratory Data Analysis (EDA)."""

from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.cleaning import SnapshotMeta
from app.schemas.executive_summary import ExecutiveSummary
from app.schemas.profiling import CategoryFrequency


class HistogramBin(BaseModel):
    """Single numeric distribution bin computed with NumPy."""

    label: str
    lower: float
    upper: float
    count: int = Field(ge=0)
    percentage: float = Field(ge=0.0, le=100.0)


class DistributionSummary(BaseModel):
    """Shape classification and histogram bins for a numeric column."""

    shape: Literal[
        "constant",
        "insufficient_data",
        "approximately_symmetric",
        "moderately_skewed",
        "highly_skewed",
    ]
    direction: Literal["none", "right", "left"]
    bins: list[HistogramBin] = Field(default_factory=list)


class OutlierAnalysis(BaseModel):
    """Outlier diagnostics distinguishing statistical anomalies from potential data errors."""

    iqr_lower_bound: float | None = None
    iqr_upper_bound: float | None = None
    iqr_outlier_count: int = Field(default=0, ge=0)
    iqr_outlier_percentage: float = Field(default=0.0, ge=0.0, le=100.0)
    zscore_outlier_count: int = Field(default=0, ge=0)
    sample_outliers: list[float] = Field(default_factory=list)
    classification: Literal["none", "statistical_anomaly", "potential_data_error"]
    rationale: str


class NumericEdaSummary(BaseModel):
    """Full descriptive statistics, distribution, and outlier profile for one numeric column."""

    column: str
    count: int = Field(ge=0)
    missing_count: int = Field(ge=0)
    missing_percentage: float = Field(ge=0.0, le=100.0)
    # IDs, codes and phone numbers are stored as numbers but their averages mean nothing.
    is_identifier: bool = False
    unique_count: int = Field(ge=0)
    is_constant: bool
    sample_sufficiency: Literal["sufficient", "limited", "insufficient"]
    notes: list[str] = Field(default_factory=list)

    mean: float | None = None
    median: float | None = None
    mode: float | None = None
    mode_frequency: int = Field(default=0, ge=0)
    std: float | None = None
    variance: float | None = None
    min: float | None = None
    max: float | None = None
    value_range: float | None = None
    q1: float | None = None
    q3: float | None = None
    iqr: float | None = None
    skewness: float | None = None
    kurtosis: float | None = None

    distribution: DistributionSummary
    outliers: OutlierAnalysis


class CategoricalEdaSummary(BaseModel):
    """Frequency, proportion, and cardinality analysis for a categorical/text/boolean column."""

    column: str
    inferred_type: str
    count: int = Field(ge=0)
    missing_count: int = Field(ge=0)
    missing_percentage: float = Field(ge=0.0, le=100.0)
    unique_count: int = Field(ge=0)
    cardinality_ratio: float = Field(ge=0.0, le=1.0)
    cardinality_level: Literal[
        "empty",
        "constant",
        "binary",
        "low",
        "medium",
        "high",
        "identifier_like",
    ]
    mode: str | None = None
    mode_count: int = Field(default=0, ge=0)
    mode_percentage: float = Field(default=0.0, ge=0.0, le=100.0)
    frequencies: list[CategoryFrequency] = Field(default_factory=list)


class CorrelationPair(BaseModel):
    """Pairwise numerical correlation summary without causal claims."""

    column_a: str
    column_b: str
    pearson_r: float | None = None
    spearman_rho: float | None = None
    pair_count: int = Field(ge=0)
    strength: Literal["strong", "moderate", "weak", "negligible", "insufficient"]
    direction: Literal["positive", "negative", "none"]


class CorrelationAnalysis(BaseModel):
    """Pearson and Spearman correlation matrices and notable numerical pairs."""

    numeric_columns: list[str] = Field(default_factory=list)
    pearson_matrix: list[list[float | None]] = Field(default_factory=list)
    spearman_matrix: list[list[float | None]] = Field(default_factory=list)
    top_relationships: list[CorrelationPair] = Field(default_factory=list)
    excluded_columns: list[str] = Field(default_factory=list)
    methodology_note: str


class GroupAggregationRow(BaseModel):
    """Summary metrics for one group in a GroupBy aggregation."""

    group_value: str
    count: int = Field(ge=0)
    mean: float | None = None
    median: float | None = None
    std: float | None = None
    min: float | None = None
    max: float | None = None


class GroupByResult(BaseModel):
    """GroupBy aggregation of a numeric metric across a categorical column."""

    group_column: str
    metric_column: str
    total_groups: int = Field(ge=0)
    groups: list[GroupAggregationRow] = Field(default_factory=list)
    note: str


class CategoricalComparison(BaseModel):
    """Contingency / association summary between two categorical columns."""

    column_a: str
    column_b: str
    sample_size: int = Field(ge=0)
    chi2_statistic: float | None = None
    p_value: float | None = None
    association_note: str


class RelationshipAnalysis(BaseModel):
    """GroupBy aggregations and categorical comparisons."""

    groupby_summaries: list[GroupByResult] = Field(default_factory=list)
    categorical_comparisons: list[CategoricalComparison] = Field(default_factory=list)
    methodology_note: str


class EdaOverview(BaseModel):
    """High-level dataset metadata for the analyzed snapshot version."""

    dataset_id: str
    filename: str
    version: int = Field(ge=0)
    version_label: str
    row_count: int = Field(ge=0)
    column_count: int = Field(ge=1)
    numeric_column_count: int = Field(ge=0)
    categorical_column_count: int = Field(ge=0)
    missing_cell_count: int = Field(ge=0)
    missing_percentage: float = Field(ge=0.0, le=100.0)
    duplicate_row_count: int = Field(ge=0)
    available_versions: list[SnapshotMeta] = Field(default_factory=list)
    # True when the report describes the one-click cleaned file rather than a stored version.
    is_cleaned_file: bool = False
    warnings: list[str] = Field(default_factory=list)


class EdaReportResponse(BaseModel):
    """Complete Phase 3 & Phase 4 Exploratory Data Analysis report."""

    overview: EdaOverview
    executive_summary: ExecutiveSummary
    numeric_analysis: list[NumericEdaSummary] = Field(default_factory=list)
    categorical_analysis: list[CategoricalEdaSummary] = Field(default_factory=list)
    correlations: CorrelationAnalysis
    relationships: RelationshipAnalysis
