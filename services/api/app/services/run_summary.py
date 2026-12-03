"""Overall verdict for a validation run: shared by data contracts and monthly checks."""

from dataclasses import dataclass, field
from typing import Literal

from app.schemas.contracts import RegressionReport, RuleEvaluationResult, SchemaDriftReport

RunStatus = Literal["passed", "warning", "failed"]


@dataclass
class RunSummary:
    overall_status: RunStatus
    passed_count: int
    error_failures: int
    warning_failures: int
    drift_breaking: bool
    important_issues: list[str] = field(default_factory=list)
    summary_headline: str = ""


def summarize_run(
    rule_results: list[RuleEvaluationResult],
    schema_drift: SchemaDriftReport,
    regression: RegressionReport,
    filename: str,
) -> RunSummary:
    """Failed: a blocking rule failed or columns disappeared/changed type. Warning: anything else off."""
    passed_count = sum(1 for r in rule_results if r.passed)
    error_failures = sum(1 for r in rule_results if not r.passed and r.severity == "error")
    warning_failures = sum(1 for r in rule_results if not r.passed and r.severity == "warning")
    drift_breaking = bool(schema_drift.removed_columns or schema_drift.type_changes)
    regression_errors = any(
        d.change_kind == "potential_data_error" for d in regression.numeric_distribution_changes
    )

    if error_failures > 0 or drift_breaking:
        overall_status: RunStatus = "failed"
    elif warning_failures > 0 or schema_drift.has_drift or regression_errors:
        overall_status = "warning"
    else:
        overall_status = "passed"

    important_issues: list[str] = []
    for res in rule_results:
        if not res.passed:
            important_issues.append(f"[{res.severity.upper()}] {res.rule_name}: {res.actual_result}")
    if schema_drift.removed_columns:
        important_issues.append(
            f"Removed baseline column(s): {', '.join(schema_drift.removed_columns)}"
        )
    if schema_drift.type_changes:
        important_issues.append(
            "Column type change(s): "
            + ", ".join(
                f"{tc.column} ({tc.previous_type} -> {tc.current_type})"
                for tc in schema_drift.type_changes
            )
        )
    for dist_delta in regression.numeric_distribution_changes:
        if dist_delta.change_kind == "potential_data_error":
            important_issues.append(f"{dist_delta.column}: {dist_delta.explanation}")

    if overall_status == "passed":
        summary_headline = f"All {len(rule_results)} contract check(s) passed for '{filename}'."
    elif overall_status == "warning":
        summary_headline = (
            f"Passed critical checks with warnings: {passed_count}/{len(rule_results)} rules passed."
        )
    else:
        summary_headline = (
            f"Validation failed: {error_failures} blocking rule(s) failed"
            + (" and schema drift detected." if drift_breaking else ".")
        )

    return RunSummary(
        overall_status=overall_status,
        passed_count=passed_count,
        error_failures=error_failures,
        warning_failures=warning_failures,
        drift_breaking=drift_breaking,
        important_issues=important_issues,
        summary_headline=summary_headline,
    )
