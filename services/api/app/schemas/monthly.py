"""Monthly checks: re-apply saved fixes to a new export and report what changed since last time.

The server keeps nothing between runs. The browser stores the check definition and the last
run's stats, and sends them with each run.
"""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.cleaning import CleaningOperation
from app.schemas.contracts import (
    ContractRule,
    RegressionReport,
    RuleEvaluationResult,
    RunDatasetStatsSnapshot,
    SchemaDriftReport,
    SchemaExpectationColumn,
)

CheckStatus = Literal["all_good", "worth_a_look", "broken"]
HighlightLevel = Literal["broken", "warning", "info"]


class MonthlyCheckDefinition(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    rules: list[ContractRule] = Field(default_factory=list, max_length=500)
    expected_schema: list[SchemaExpectationColumn] = Field(default_factory=list, max_length=1000)
    monitored_kpi_columns: list[str] = Field(default_factory=list, max_length=20)
    recipe: list[CleaningOperation] = Field(default_factory=list, max_length=200)


class CreateMonthlyCheckRequest(BaseModel):
    dataset_id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=120)


class CreateMonthlyCheckResponse(BaseModel):
    definition: MonthlyCheckDefinition
    baseline: RunDatasetStatsSnapshot
    baseline_label: str


class RunMonthlyCheckRequest(BaseModel):
    dataset_id: str = Field(min_length=1, max_length=100)
    definition: MonthlyCheckDefinition
    previous: RunDatasetStatsSnapshot | None = None
    previous_label: str | None = Field(default=None, max_length=300)


class RecipeStepResult(BaseModel):
    description: str
    applied: bool
    note: str | None = None


class Highlight(BaseModel):
    level: HighlightLevel
    text: str


class MonthlyCheckReport(BaseModel):
    dataset_id: str
    filename: str
    status: CheckStatus
    headline: str
    highlights: list[Highlight]
    recipe_steps: list[RecipeStepResult]
    dataset_version: int
    row_count: int
    column_count: int
    rule_results: list[RuleEvaluationResult]
    schema_drift: SchemaDriftReport
    regression: RegressionReport
    snapshot: RunDatasetStatsSnapshot
    snapshot_label: str
