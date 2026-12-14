"""Monthly checks: save how a file was cleaned, then re-apply it to the next export and explain
what changed, in plain language.

Built on the data-contract engine (starter rules, schema drift, regression report). Nothing is
stored here: the browser keeps the definition and last run's stats and sends them with each run.
"""

import math
import re

import pandas as pd

from app.schemas.cleaning import CleaningOperation
from app.schemas.contracts import RegressionReport, RuleEvaluationResult, SchemaDriftReport
from app.schemas.monthly import (
    CheckStatus,
    CreateMonthlyCheckResponse,
    Highlight,
    MonthlyCheckDefinition,
    MonthlyCheckReport,
    RecipeStepResult,
)
from app.services.cleaner import run_cleaning_pipeline
from app.services.contract_validator import (
    build_starter_contract_from_dataframe,
    evaluate_contract_rules,
)
from app.services.dataset_store import DatasetSession, DatasetStore, session_operations
from app.services.drift_and_regression import (
    capture_run_stats_snapshot,
    compute_regression_report,
    compute_schema_drift,
)
from app.services.run_summary import summarize_run

# Rules that mean "worth a look" in a monthly check, not "something broke": a few new blanks or
# duplicates are normal month to month. Missing columns and type changes still count as broken.
SOFTENED_RULE_TYPES = {"required_column", "no_duplicate_rows"}
# Ops where a partial column set would change their meaning: skip them unless every column is there.
ALL_COLUMNS_REQUIRED = {"remove_duplicates", "convert_dtype"}
NON_KPI_TOKENS = {"id", "code", "zip", "postal", "phone", "year", "month", "day", "index", "number", "no"}
MAX_AUTO_KPIS = 3
BIG_CHANGE_PCT = 20.0
MAX_SHIFT_HIGHLIGHTS = 3

STATUS_BY_RUN = {"passed": "all_good", "warning": "worth_a_look", "failed": "broken"}
LEVEL_ORDER = {"broken": 0, "warning": 1, "info": 2}


def _fmt(value: float | int | None) -> str:
    if value is None or (isinstance(value, float) and (math.isnan(value) or math.isinf(value))):
        return "n/a"
    if float(value).is_integer():
        return f"{int(value):,}"
    return f"{value:,.2f}".rstrip("0").rstrip(".")


def _pct(value: float) -> str:
    return f"{abs(value):.1f}%".replace(".0%", "%")


def _snapshot_label(session: DatasetSession) -> str:
    return session.filename


def _is_identifier_like(name: str) -> bool:
    """IDs, codes and dates are numbers, but their totals and averages mean nothing."""
    words = set(re.split(r"[^a-z0-9]+", re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name).lower()))
    return bool(words & NON_KPI_TOKENS)


def _data_error_text(column: str, explanation: str) -> str:
    lowered = explanation.lower()
    if "negative" in lowered:
        return f"{column} now has negative values; last time it had none."
    if "outlier" in lowered:
        return f"{column} has far more unusual values than last time."
    if "numeric cell count dropped" in lowered:
        return f"{column} has far fewer valid numbers than last time (text or blanks where numbers were)."
    return f"{column}: {explanation.removeprefix('Potential data error: ')}"


def _auto_kpis(df, kpis: list[str]) -> list[str]:  # type: ignore[no-untyped-def]
    """The contract builder only picks names like revenue/amount; fall back to other measures."""
    if kpis:
        return kpis
    picked: list[str] = []
    for col in df.columns:
        name = str(col)
        if _is_identifier_like(name):
            continue
        if pd.api.types.is_numeric_dtype(df[col]) and not pd.api.types.is_bool_dtype(df[col]):
            picked.append(name)
        if len(picked) >= MAX_AUTO_KPIS:
            break
    return picked


def create_definition(session: DatasetSession, name: str) -> CreateMonthlyCheckResponse:
    """Snapshot the cleaned file as a reusable check: its fixes, columns, rules and baseline."""
    df = session.current_snapshot.df
    recipe = session_operations(session)
    contract = build_starter_contract_from_dataframe(
        df, dataset_id=session.dataset_id, filename=session.filename, name=name, linked_recipe=recipe
    )
    rules = [
        rule.model_copy(update={"severity": "warning"}) if rule.rule_type in SOFTENED_RULE_TYPES else rule
        for rule in contract.rules
    ]
    definition = MonthlyCheckDefinition(
        name=name.strip(),
        rules=rules,
        expected_schema=contract.expected_schema,
        monitored_kpi_columns=_auto_kpis(df, contract.monitored_kpi_columns),
        recipe=recipe,
    )
    return CreateMonthlyCheckResponse(
        definition=definition,
        baseline=capture_run_stats_snapshot(df),
        baseline_label=_snapshot_label(session),
    )


def describe_operation(op: CleaningOperation) -> str:
    cols = ", ".join(op.columns)
    on = f" in {cols}" if cols else ""
    return {
        "remove_duplicates": f"Remove duplicate rows{f' (matching {cols})' if cols else ''}",
        "fill_missing_numeric": f"Fill blanks{on} with the {op.strategy}",
        "fill_missing_categorical": (
            f"Fill blanks{on} with '{op.custom_value}'" if op.strategy == "custom" else f"Fill blanks{on} with the most common value"
        ),
        "remove_columns": f"Remove column(s) {cols}",
        "convert_dtype": f"Convert {cols} to {op.target_dtype}",
        "trim_whitespace": f"Trim extra spaces{on or ' in text columns'}",
        "standardize_text_case": f"Standardize text case{on or ' in text columns'}",
        "standardize_dates": f"Write dates{on} as YYYY-MM-DD",
        "merge_text_values": f"Merge spelling variants{on}",
    }.get(op.operation_type, op.operation_type.replace("_", " ").capitalize())


def adapt_recipe(
    recipe: list[CleaningOperation], columns: list[str]
) -> tuple[list[CleaningOperation], list[RecipeStepResult | None]]:
    """Fit saved fixes to this month's columns.

    Returns the ops to run, plus one slot per saved op: None where the op runs (filled in with its
    result later), or a skipped step explaining why.
    """
    present = set(columns)
    runnable: list[CleaningOperation] = []
    steps: list[RecipeStepResult | None] = []
    for op in recipe:
        if not op.columns:
            runnable.append(op)
            steps.append(None)
            continue
        missing = [c for c in op.columns if c not in present]
        if not missing:
            runnable.append(op)
            steps.append(None)
            continue
        kept = [c for c in op.columns if c in present]
        if kept and op.operation_type not in ALL_COLUMNS_REQUIRED:
            runnable.append(op.model_copy(update={"columns": kept}))
            steps.append(None)
            continue
        steps.append(
            RecipeStepResult(
                description=describe_operation(op),
                applied=False,
                note=f"Skipped: {', '.join(missing)} {'is' if len(missing) == 1 else 'are'} not in this file.",
            )
        )
    return runnable, steps


def _highlights(
    drift: SchemaDriftReport,
    regression: RegressionReport,
    rule_results: list[RuleEvaluationResult],
    previous_label: str | None,
) -> list[Highlight]:
    out: list[Highlight] = []
    error_cols: set[str] = set()  # numeric columns already flagged by the comparison
    renamed = {r.old_column: r.new_column for r in drift.potential_renames}

    for col in drift.removed_columns:
        hint = f" It may have been renamed to {renamed[col]}." if col in renamed else ""
        out.append(Highlight(level="broken", text=f"Column {col} is missing.{hint}"))
    for change in drift.type_changes:
        out.append(
            Highlight(level="broken", text=f"{change.column} changed from {change.previous_type} to {change.current_type} values.")
        )
    renamed_to = set(renamed.values())
    new_cols = [c for c in drift.added_columns if c not in renamed_to]
    if new_cols:
        out.append(Highlight(level="info", text=f"New column{'s' if len(new_cols) > 1 else ''}: {', '.join(new_cols)}."))
    for inc in drift.missing_rate_increases:
        out.append(
            Highlight(
                level="warning",
                text=f"{inc.column} blanks rose from {_fmt(inc.previous_missing_pct)}% to {_fmt(inc.current_missing_pct)}%.",
            )
        )

    if regression.has_previous_run:
        for kpi in regression.kpi_changes:
            if kpi.sum_before is None or kpi.sum_after is None:
                continue
            if kpi.sum_delta_pct is None or kpi.sum_delta_pct == 0:
                out.append(Highlight(level="info", text=f"{kpi.column} total is unchanged at {_fmt(kpi.sum_after)}."))
                continue
            verb = "rose" if kpi.sum_delta_pct > 0 else "fell"
            level = "warning" if abs(kpi.sum_delta_pct) >= BIG_CHANGE_PCT else "info"
            out.append(
                Highlight(
                    level=level,
                    text=f"{kpi.column} total {verb} {_pct(kpi.sum_delta_pct)} ({_fmt(kpi.sum_before)} → {_fmt(kpi.sum_after)}).",
                )
            )
        if regression.row_count_before is not None:
            delta = regression.row_count_delta_pct
            change = f" ({'+' if (delta or 0) >= 0 else '−'}{_pct(delta)})" if delta else ""
            level = "warning" if delta is not None and delta <= -BIG_CHANGE_PCT else "info"
            out.append(
                Highlight(
                    level=level,
                    text=f"Rows: {_fmt(regression.row_count_before)} → {_fmt(regression.row_count_after)}{change}.",
                )
            )
        shifts = 0
        kpi_cols = {k.column for k in regression.kpi_changes}
        for dist in regression.numeric_distribution_changes:
            if dist.change_kind == "potential_data_error":
                error_cols.add(dist.column)
                out.append(Highlight(level="warning", text=_data_error_text(dist.column, dist.explanation)))
            elif (
                dist.change_kind == "statistical_shift"
                and dist.column not in kpi_cols
                and not _is_identifier_like(dist.column)
                and shifts < MAX_SHIFT_HIGHLIGHTS
            ):
                shifts += 1
                verb = "up" if (dist.mean_shift_pct or 0) > 0 else "down"
                out.append(
                    Highlight(
                        level="info",
                        text=f"Average {dist.column} is {verb} {_pct(dist.mean_shift_pct or 0)} ({_fmt(dist.mean_before)} → {_fmt(dist.mean_after)}).",
                    )
                )
    else:
        out.append(
            Highlight(level="info", text="This is the first run of this check. Next time, the file will be compared with this one.")
        )

    # Rule failures not already explained above (a missing column fails every rule on it).
    covered = set(drift.removed_columns) | {c.column for c in drift.type_changes}
    blank_cols = {inc.column for inc in drift.missing_rate_increases}
    for res in rule_results:
        if res.passed or (res.column and res.column in covered):
            continue
        if res.rule_type == "required_column" and res.column in blank_cols:
            continue
        if res.rule_type == "numeric_range" and res.column in error_cols:
            continue
        level = "broken" if res.severity == "error" else "warning"
        out.append(Highlight(level=level, text=f"{res.rule_name}: {res.actual_result}"))

    out.sort(key=lambda h: LEVEL_ORDER[h.level])
    return out


def _headline(status: CheckStatus, highlights: list[Highlight], previous_label: str | None) -> str:
    since = f" since {previous_label}" if previous_label else ""
    if status == "all_good":
        return f"All good: nothing unusual{since}."
    if status == "broken":
        first = next((h.text for h in highlights if h.level == "broken"), "a check failed.")
        return f"Something broke: {first}"
    count = sum(1 for h in highlights if h.level in ("broken", "warning"))
    return f"Worth a look: {count} thing{'s' if count != 1 else ''} changed{since}."


def run_check(
    store: DatasetStore,
    dataset_id: str,
    definition: MonthlyCheckDefinition,
    previous,  # RunDatasetStatsSnapshot | None
    previous_label: str | None,
) -> MonthlyCheckReport:
    session = store.get_session(dataset_id)
    before = session.current_snapshot
    columns = [str(c) for c in before.df.columns]

    runnable, slots = adapt_recipe(definition.recipe, columns)
    steps: list[RecipeStepResult] = []
    if runnable:
        cleaned_df, after_profile, diff = run_cleaning_pipeline(
            source_df=before.df,
            operations=runnable,
            dataset_id=session.dataset_id,
            filename=session.filename,
            before_profile=before.profile,
            next_version=before.version + 1,
        )
        session = store.commit_snapshot(
            dataset_id=dataset_id,
            cleaned_df=cleaned_df,
            label=f"Monthly check: {definition.name}",
            diff_summary=diff,
            operations_applied=runnable,
            expected_base_version=before.version,
            profile=after_profile,
        )
        results = iter(diff.operations_applied)
        for slot in slots:
            if slot is not None:
                steps.append(slot)
                continue
            summary = next(results, None)
            steps.append(RecipeStepResult(description=summary.description if summary else "Applied", applied=True))
    else:
        steps = [slot for slot in slots if slot is not None]

    current = session.current_snapshot
    df = current.df
    stats = capture_run_stats_snapshot(df)
    rule_results = evaluate_contract_rules(df, definition.rules)
    drift = compute_schema_drift(
        current_stats=stats,
        # Compare structure with last time's file, falling back to the file the check was made from.
        baseline_schema=(previous.schema_columns if previous and previous.schema_columns else definition.expected_schema),
        baseline_label=previous_label,
    )
    regression = compute_regression_report(
        current_stats=stats,
        previous_stats=previous,
        monitored_kpi_columns=definition.monitored_kpi_columns,
        previous_label=previous_label,
    )
    summary = summarize_run(rule_results, drift, regression, session.filename)
    status: CheckStatus = STATUS_BY_RUN[summary.overall_status]  # type: ignore[assignment]
    highlights = _highlights(drift, regression, rule_results, previous_label)

    return MonthlyCheckReport(
        dataset_id=session.dataset_id,
        filename=session.filename,
        status=status,
        headline=_headline(status, highlights, previous_label),
        highlights=highlights,
        recipe_steps=steps,
        dataset_version=current.version,
        row_count=stats.row_count,
        column_count=stats.column_count,
        rule_results=rule_results,
        schema_drift=drift,
        regression=regression,
        snapshot=stats,
        snapshot_label=_snapshot_label(session),
    )
