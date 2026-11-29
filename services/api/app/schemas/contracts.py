"""Pydantic schemas for Phase 5 Data Contracts, Schema Drift, and Regression Monitoring."""

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.cleaning import CleaningOperation

ContractRuleType = Literal[
    "required_column",
    "unique_column",
    "numeric_range",
    "allowed_values",
    "expected_type",
    "valid_datetime",
    "row_count_bounds",
    "no_duplicate_rows",
]

ExpectedColumnType = Literal[
    "numeric",
    "integer",
    "float",
    "categorical",
    "boolean",
    "datetime",
    "text",
]


class ContractRule(BaseModel):
    """Single deterministic validation rule attached to a Data Contract."""

    id: str = Field(..., min_length=1, max_length=100)
    name: str = Field(..., min_length=1, max_length=140)
    rule_type: ContractRuleType
    column: str | None = None
    severity: Literal["error", "warning"] = "error"
    min_value: float | None = None
    max_value: float | None = None
    allowed_values: list[str] = Field(default_factory=list)
    case_sensitive: bool = True
    expected_type: ExpectedColumnType | None = None
    min_rows: int | None = Field(default=None, ge=0)
    max_rows: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_rule_params(self) -> "ContractRule":
        column_scoped = {
            "required_column",
            "unique_column",
            "numeric_range",
            "allowed_values",
            "expected_type",
            "valid_datetime",
        }
        if self.rule_type in column_scoped and (not self.column or not self.column.strip()):
            raise ValueError(f"Rule '{self.name}' ({self.rule_type}) requires a non-empty column name.")

        if self.rule_type == "numeric_range":
            if self.min_value is None and self.max_value is None:
                raise ValueError(
                    f"Rule '{self.name}' (numeric_range) requires at least min_value or max_value."
                )
            if (
                self.min_value is not None
                and self.max_value is not None
                and self.min_value > self.max_value
            ):
                raise ValueError(
                    f"Rule '{self.name}' has min_value ({self.min_value}) greater than max_value ({self.max_value})."
                )

        if self.rule_type == "allowed_values" and len(self.allowed_values) == 0:
            raise ValueError(f"Rule '{self.name}' (allowed_values) requires at least one allowed value.")

        if self.rule_type == "expected_type" and self.expected_type is None:
            raise ValueError(f"Rule '{self.name}' (expected_type) requires expected_type.")

        if self.rule_type == "row_count_bounds":
            if self.min_rows is None and self.max_rows is None:
                raise ValueError(
                    f"Rule '{self.name}' (row_count_bounds) requires at least min_rows or max_rows."
                )
            if self.min_rows is not None and self.max_rows is not None and self.min_rows > self.max_rows:
                raise ValueError(
                    f"Rule '{self.name}' has min_rows ({self.min_rows}) greater than max_rows ({self.max_rows})."
                )

        return self


class SchemaExpectationColumn(BaseModel):
    """Expected column baseline captured from a dataset or defined manually for drift detection."""

    name: str = Field(..., min_length=1)
    expected_type: str = "text"
    required: bool = True
    baseline_missing_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    sample_values: list[str] = Field(default_factory=list)


class DataContractBase(BaseModel):
    """Editable fields of a reusable Data Contract."""

    name: str = Field(..., min_length=1, max_length=140)
    description: str = Field(default="", max_length=500)
    source_dataset_id: str | None = None
    source_filename: str | None = None
    rules: list[ContractRule] = Field(default_factory=list)
    expected_schema: list[SchemaExpectationColumn] = Field(default_factory=list)
    monitored_kpi_columns: list[str] = Field(default_factory=list)
    linked_recipe: list[CleaningOperation] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_unique_rule_ids(self) -> "DataContractBase":
        if not self.rules and not self.expected_schema:
            raise ValueError("Contract must define at least one validation rule or expected schema column.")
        seen: set[str] = set()
        for rule in self.rules:
            if rule.id in seen:
                raise ValueError(f"Duplicate rule id '{rule.id}' inside contract.")
            seen.add(rule.id)
        return self


class DataContractCreate(DataContractBase):
    """Payload to create a new Data Contract."""


class DataContractUpdate(DataContractBase):
    """Payload to update an existing Data Contract."""


class GenerateContractRequest(BaseModel):
    """Optional overrides when auto-generating a starter contract from an active dataset."""

    name: str | None = Field(default=None, max_length=140)
    description: str = Field(default="", max_length=500)
    monitored_kpi_columns: list[str] = Field(default_factory=list)
    include_recipe: bool = True


class DataContract(DataContractBase):
    """Stored Data Contract definition with versioning and run count."""

    id: str
    version: int = 1
    created_at: str
    updated_at: str
    run_count: int = 0


class ContractExportBundle(BaseModel):
    """Portable JSON representation for exporting and importing contracts."""

    schema_version: str = "1.0"
    exported_at: str
    contract: DataContractBase


class RuleEvaluationResult(BaseModel):
    """Detailed outcome of evaluating one rule against a dataset."""

    rule_id: str
    rule_name: str
    rule_type: ContractRuleType
    column: str | None = None
    severity: Literal["error", "warning"] = "error"
    passed: bool
    actual_result: str
    expected_condition: str
    affected_row_count: int = Field(default=0, ge=0)
    flagged_row_numbers: list[int] = Field(default_factory=list)
    flagged_rows_truncated: bool = False
    details: str


class PotentialRenameCandidate(BaseModel):
    """Conservative candidate pair where a removed and added column might represent a rename."""

    old_column: str
    new_column: str
    type_match: bool
    name_similarity: float = Field(ge=0.0, le=1.0)
    value_overlap_ratio: float = Field(ge=0.0, le=1.0)
    evidence_note: str


class ColumnTypeChange(BaseModel):
    """Detected inferred semantic type change for an existing column."""

    column: str
    previous_type: str
    current_type: str


class MissingIncreaseAlert(BaseModel):
    """Unexpected increase in missingness for a baseline column."""

    column: str
    previous_missing_pct: float
    current_missing_pct: float
    delta_pct: float


class SchemaDriftReport(BaseModel):
    """Deterministic structural comparison between current dataset and contract/baseline schema."""

    has_baseline: bool = False
    baseline_label: str | None = None
    added_columns: list[str] = Field(default_factory=list)
    removed_columns: list[str] = Field(default_factory=list)
    potential_renames: list[PotentialRenameCandidate] = Field(default_factory=list)
    type_changes: list[ColumnTypeChange] = Field(default_factory=list)
    missing_rate_increases: list[MissingIncreaseAlert] = Field(default_factory=list)
    has_drift: bool = False
    summary: str = "No baseline schema to compare against."


class NumericDistributionDelta(BaseModel):
    """Comparison of a numeric column across successive dataset runs."""

    column: str
    mean_before: float | None = None
    mean_after: float | None = None
    mean_shift_pct: float | None = None
    median_before: float | None = None
    median_after: float | None = None
    outlier_pct_before: float = 0.0
    outlier_pct_after: float = 0.0
    change_kind: Literal["stable", "statistical_shift", "potential_data_error"]
    explanation: str


class KpiComparisonMetric(BaseModel):
    """Comparison of user-selected KPI column totals and averages across runs."""

    column: str
    sum_before: float | None = None
    sum_after: float | None = None
    sum_delta_pct: float | None = None
    mean_before: float | None = None
    mean_after: float | None = None
    mean_delta_pct: float | None = None
    note: str


class RegressionReport(BaseModel):
    """Comparison between the current dataset validation run and the previous stored run."""

    has_previous_run: bool = False
    previous_run_id: str | None = None
    previous_run_label: str | None = None
    row_count_before: int | None = None
    row_count_after: int
    row_count_delta: int | None = None
    row_count_delta_pct: float | None = None
    missing_pct_before: float | None = None
    missing_pct_after: float
    missing_pct_delta: float | None = None
    duplicate_count_before: int | None = None
    duplicate_count_after: int
    duplicate_count_delta: int | None = None
    numeric_distribution_changes: list[NumericDistributionDelta] = Field(default_factory=list)
    kpi_changes: list[KpiComparisonMetric] = Field(default_factory=list)
    summary: str = "First run recorded — upload a future dataset and validate against this contract to track regressions."


class RunDatasetStatsSnapshot(BaseModel):
    """Compact deterministic stats saved with each actual run for future regression comparison."""

    row_count: int
    column_count: int
    missing_percentage: float
    duplicate_row_count: int
    schema_columns: list[SchemaExpectationColumn] = Field(default_factory=list)
    numeric_stats: dict[str, dict[str, float | int | None]] = Field(default_factory=dict)


class ContractRunRecord(BaseModel):
    """Stored result of validating a dataset against a Data Contract."""

    run_id: str
    contract_id: str
    contract_name: str
    contract_version: int
    dataset_id: str
    filename: str
    dataset_version: int
    executed_at: str
    overall_status: Literal["passed", "failed", "warning"]
    passed_rules_count: int = Field(ge=0)
    failed_rules_count: int = Field(ge=0)
    warning_rules_count: int = Field(ge=0)
    total_rules_count: int = Field(ge=0)
    summary_headline: str
    important_issues: list[str] = Field(default_factory=list)
    rule_results: list[RuleEvaluationResult] = Field(default_factory=list)
    schema_drift: SchemaDriftReport
    regression: RegressionReport
    row_count: int
    column_count: int
    missing_percentage: float
    duplicate_row_count: int
    linked_recipe_available: bool = False


class ValidateContractRequest(BaseModel):
    """Optional parameters when running a contract against a dataset."""

    version: int | None = Field(default=None, ge=0)


class ContractListResponse(BaseModel):
    """List of saved contracts."""

    contracts: list[DataContract]


class ContractRunsResponse(BaseModel):
    """Actual recorded validation runs for a contract."""

    contract_id: str
    contract_name: str
    runs: list[ContractRunRecord]
