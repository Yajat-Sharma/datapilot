"""Deterministic Data Contract validator and starter-contract generator."""

import numpy as np
import pandas as pd

from app.schemas.cleaning import CleaningOperation
from app.schemas.contracts import (
    ContractRule,
    DataContractBase,
    RuleEvaluationResult,
    SchemaExpectationColumn,
)
from app.services.profiler import _infer_column_type

MAX_FLAGGED_ROW_NUMBERS = 200


def _collect_flagged_rows(mask: pd.Series | np.ndarray) -> tuple[int, list[int], bool]:
    """Return total flagged count, capped 1-based row numbers, and truncation indicator."""
    bool_arr = np.asarray(mask, dtype=bool)
    positions = np.flatnonzero(bool_arr)
    total = int(positions.size)
    truncated = total > MAX_FLAGGED_ROW_NUMBERS
    row_numbers = [int(pos) + 1 for pos in positions[:MAX_FLAGGED_ROW_NUMBERS]]
    return total, row_numbers, truncated


def _missing_mask(series: pd.Series) -> pd.Series:
    """True for null values and whitespace-only strings on object/string columns."""
    is_na = series.isna()
    if pd.api.types.is_object_dtype(series) or pd.api.types.is_string_dtype(series):
        stripped_empty = series.where(~is_na, "").astype(str).str.strip() == ""
        return is_na | stripped_empty
    return is_na


def _parse_numeric_series(series: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Return numeric parsed series and boolean mask of non-missing unparseable cells."""
    miss = _missing_mask(series)
    parsed = pd.to_numeric(series, errors="coerce")
    bad_parse = (~miss) & parsed.isna()
    return parsed, bad_parse


def _evaluate_rule(df: pd.DataFrame, rule: ContractRule) -> RuleEvaluationResult:
    """Evaluate one ContractRule deterministically without mutating the DataFrame."""
    row_count = int(len(df))
    rtype = rule.rule_type
    col = rule.column

    if rtype == "row_count_bounds":
        parts: list[str] = []
        if rule.min_rows is not None:
            parts.append(f">= {rule.min_rows:,}")
        if rule.max_rows is not None:
            parts.append(f"<= {rule.max_rows:,}")
        expected = f"Row count {' and '.join(parts)}"
        too_low = rule.min_rows is not None and row_count < rule.min_rows
        too_high = rule.max_rows is not None and row_count > rule.max_rows
        passed = not (too_low or too_high)
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=None,
            severity=rule.severity,
            passed=passed,
            actual_result=f"{row_count:,} row(s)",
            expected_condition=expected,
            affected_row_count=0 if passed else row_count,
            flagged_row_numbers=[],
            flagged_rows_truncated=False,
            details=(
                "Dataset row count is within expected bounds."
                if passed
                else f"Observed {row_count:,} row(s), violating expected range ({expected})."
            ),
        )

    if rtype == "no_duplicate_rows":
        if row_count == 0:
            return RuleEvaluationResult(
                rule_id=rule.id,
                rule_name=rule.name,
                rule_type=rtype,
                column=None,
                severity=rule.severity,
                passed=True,
                actual_result="0 duplicate rows (empty dataset)",
                expected_condition="0 exact duplicate rows",
                affected_row_count=0,
                flagged_row_numbers=[],
                details="Dataset has 0 rows.",
            )
        dup_mask = df.duplicated(keep="first")
        affected, rows, truncated = _collect_flagged_rows(dup_mask)
        passed = affected == 0
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=None,
            severity=rule.severity,
            passed=passed,
            actual_result=f"{affected:,} duplicate row(s)",
            expected_condition="0 exact duplicate rows",
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                "All rows are unique."
                if passed
                else f"Detected {affected:,} repeated row(s) beyond the first occurrence."
            ),
        )

    # All remaining rules are column-scoped
    assert col is not None
    if col not in df.columns:
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=False,
            actual_result=f"Column '{col}' missing from dataset",
            expected_condition=f"Column '{col}' present and valid for {rtype}",
            affected_row_count=row_count,
            flagged_row_numbers=[],
            details=f"Expected column '{col}' was not found in the uploaded dataset.",
        )

    series = df[col]

    if rtype == "required_column":
        miss = _missing_mask(series)
        affected, rows, truncated = _collect_flagged_rows(miss)
        passed = affected == 0
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=passed,
            actual_result=f"{affected:,} missing cell(s)" if affected > 0 else "0 missing cells (100% present)",
            expected_condition=f"'{col}' required with 0 null/blank values",
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                f"All {row_count:,} row(s) contain non-empty values for '{col}'."
                if passed
                else f"{affected:,} row(s) have null or blank values in required column '{col}'."
            ),
        )

    if rtype == "unique_column":
        miss = _missing_mask(series)
        normalized = series.where(~miss, pd.NA)
        non_null_mask = normalized.notna()
        if not non_null_mask.any():
            return RuleEvaluationResult(
                rule_id=rule.id,
                rule_name=rule.name,
                rule_type=rtype,
                column=col,
                severity=rule.severity,
                passed=True,
                actual_result="0 duplicate values (no non-null entries)",
                expected_condition=f"All non-null values in '{col}' must be unique",
                affected_row_count=0,
                flagged_row_numbers=[],
                details=f"No duplicate non-null values found in '{col}'.",
            )
        dup_vals_mask = non_null_mask & normalized.duplicated(keep=False)
        affected, rows, truncated = _collect_flagged_rows(dup_vals_mask)
        passed = affected == 0
        dup_distinct = int(normalized[dup_vals_mask].nunique()) if affected > 0 else 0
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=passed,
            actual_result=(
                f"{dup_distinct:,} duplicated value(s) across {affected:,} row(s)"
                if affected > 0
                else "100% unique values"
            ),
            expected_condition=f"All values in '{col}' must be unique",
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                f"Every non-null value in '{col}' is unique."
                if passed
                else f"Found {affected:,} row(s) sharing {dup_distinct:,} duplicate value(s) in '{col}'."
            ),
        )

    if rtype == "numeric_range":
        bounds_parts: list[str] = []
        if rule.min_value is not None:
            bounds_parts.append(f">= {rule.min_value:g}")
        if rule.max_value is not None:
            bounds_parts.append(f"<= {rule.max_value:g}")
        expected = f"'{col}' numeric {' and '.join(bounds_parts)}"

        if row_count == 0:
            return RuleEvaluationResult(
                rule_id=rule.id,
                rule_name=rule.name,
                rule_type=rtype,
                column=col,
                severity=rule.severity,
                passed=True,
                actual_result="0 rows (empty dataset)",
                expected_condition=expected,
                affected_row_count=0,
                flagged_row_numbers=[],
                details=f"No rows to validate numeric range for '{col}'.",
            )

        parsed, bad_parse = _parse_numeric_series(series)
        out_of_range = pd.Series(False, index=df.index)
        if rule.min_value is not None:
            out_of_range = out_of_range | (parsed.notna() & (parsed < rule.min_value))
        if rule.max_value is not None:
            out_of_range = out_of_range | (parsed.notna() & (parsed > rule.max_value))

        violated = bad_parse | out_of_range
        affected, rows, truncated = _collect_flagged_rows(violated)
        passed = affected == 0
        valid_nums = parsed.dropna()
        if valid_nums.empty:
            actual = f"No valid numbers ({int(bad_parse.sum())} unparseable)"
        else:
            actual = f"Min {float(valid_nums.min()):g}, Max {float(valid_nums.max()):g} ({affected:,} violation(s))"

        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=passed,
            actual_result=actual,
            expected_condition=expected,
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                f"All numeric values in '{col}' fall within range."
                if passed
                else f"{affected:,} row(s) in '{col}' fell outside {expected} or were non-numeric."
            ),
        )

    if rtype == "allowed_values":
        allowed_set = (
            set(rule.allowed_values)
            if rule.case_sensitive
            else {v.strip().lower() for v in rule.allowed_values}
        )
        expected = f"'{col}' in {{{', '.join(rule.allowed_values[:6])}" + (
            ", …}" if len(rule.allowed_values) > 6 else "}"
        )
        miss = _missing_mask(series)
        non_null = ~miss
        if not non_null.any():
            return RuleEvaluationResult(
                rule_id=rule.id,
                rule_name=rule.name,
                rule_type=rtype,
                column=col,
                severity=rule.severity,
                passed=True,
                actual_result="0 non-null values",
                expected_condition=expected,
                affected_row_count=0,
                flagged_row_numbers=[],
                details=f"No non-null values in '{col}' violated allowed set.",
            )

        str_vals = series.where(non_null, "").astype(str).str.strip()
        if not rule.case_sensitive:
            str_vals = str_vals.str.lower()

        invalid_mask = non_null & (~str_vals.isin(allowed_set))
        affected, rows, truncated = _collect_flagged_rows(invalid_mask)
        passed = affected == 0
        unexpected_examples = list(dict.fromkeys(series[invalid_mask].astype(str).tolist()))[:4]
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=passed,
            actual_result=(
                f"{affected:,} disallowed value(s): {', '.join(unexpected_examples)}"
                if affected > 0
                else "All values within allowed set"
            ),
            expected_condition=expected,
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                f"All non-null entries in '{col}' match the allowed category list."
                if passed
                else f"Found {affected:,} row(s) in '{col}' outside allowed categories."
            ),
        )

    if rtype == "expected_type":
        expected_t = rule.expected_type or "text"
        inferred = _infer_column_type(series)
        miss = _missing_mask(series)
        non_null_count = int((~miss).sum())

        if non_null_count == 0:
            passed = True
            actual = f"Empty column (inferred {inferred})"
            affected, rows, truncated = 0, [], False
        elif expected_t == "integer":
            parsed, bad_parse = _parse_numeric_series(series)
            non_int = parsed.notna() & ((parsed % 1) != 0)
            bad_mask = bad_parse | non_int
            affected, rows, truncated = _collect_flagged_rows(bad_mask)
            passed = affected == 0
            actual = "integer" if passed else f"{affected:,} non-integer value(s) (inferred {inferred})"
        elif expected_t in ("numeric", "float"):
            parsed, bad_parse = _parse_numeric_series(series)
            affected, rows, truncated = _collect_flagged_rows(bad_parse)
            passed = affected == 0 and inferred in ("numeric", "text", "categorical")
            actual = inferred if passed else f"{inferred} ({affected:,} non-numeric)"
        elif expected_t == "boolean":
            if inferred == "boolean":
                passed = True
                actual = "boolean"
                affected, rows, truncated = 0, [], False
            else:
                norm = series.where(~miss, "").astype(str).str.strip().str.lower()
                valid_bool = norm.isin({"true", "false", "1", "0", "yes", "no"})
                bad_mask = (~miss) & (~valid_bool)
                affected, rows, truncated = _collect_flagged_rows(bad_mask)
                passed = affected == 0
                actual = inferred
        elif expected_t == "datetime":
            if pd.api.types.is_datetime64_any_dtype(series):
                passed = True
                actual = "datetime"
                affected, rows, truncated = 0, [], False
            else:
                parsed_dt = pd.to_datetime(series.where(~miss, pd.NA), errors="coerce", format="mixed")
                bad_mask = (~miss) & parsed_dt.isna()
                affected, rows, truncated = _collect_flagged_rows(bad_mask)
                passed = affected == 0
                actual = "datetime" if passed else f"{inferred} ({affected:,} unparseable)"
        elif expected_t == "categorical":
            passed = inferred in ("categorical", "text", "boolean")
            actual = inferred
            affected, rows, truncated = (0, [], False) if passed else (non_null_count, [], False)
        else:
            passed = inferred in ("text", "categorical")
            actual = inferred
            affected, rows, truncated = (0, [], False) if passed else (non_null_count, [], False)

        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=passed,
            actual_result=actual,
            expected_condition=f"'{col}' expected type: {expected_t}",
            affected_row_count=affected,
            flagged_row_numbers=rows,
            flagged_rows_truncated=truncated,
            details=(
                f"Column '{col}' matches expected type '{expected_t}'."
                if passed
                else f"Column '{col}' failed expected type '{expected_t}' (actual: {actual})."
            ),
        )

    # valid_datetime
    miss = _missing_mask(series)
    non_null = ~miss
    if not non_null.any():
        return RuleEvaluationResult(
            rule_id=rule.id,
            rule_name=rule.name,
            rule_type=rtype,
            column=col,
            severity=rule.severity,
            passed=True,
            actual_result="0 non-null datetime entries",
            expected_condition=f"All non-null values in '{col}' must be valid datetimes",
            affected_row_count=0,
            flagged_row_numbers=[],
            details=f"No non-null values present in datetime column '{col}'.",
        )

    if pd.api.types.is_datetime64_any_dtype(series):
        invalid_dt = pd.Series(False, index=df.index)
    else:
        parsed_dt = pd.to_datetime(series.where(non_null, pd.NA), errors="coerce", format="mixed")
        invalid_dt = non_null & parsed_dt.isna()

    affected, rows, truncated = _collect_flagged_rows(invalid_dt)
    passed = affected == 0
    return RuleEvaluationResult(
        rule_id=rule.id,
        rule_name=rule.name,
        rule_type=rtype,
        column=col,
        severity=rule.severity,
        passed=passed,
        actual_result=(
            f"{affected:,} invalid datetime value(s)"
            if affected > 0
            else "All non-null entries parse as valid dates"
        ),
        expected_condition=f"'{col}' valid datetime format",
        affected_row_count=affected,
        flagged_row_numbers=rows,
        flagged_rows_truncated=truncated,
        details=(
            f"All non-null entries in '{col}' are valid datetimes."
            if passed
            else f"{affected:,} row(s) in '{col}' could not be parsed as valid dates/times."
        ),
    )


def evaluate_contract_rules(df: pd.DataFrame, rules: list[ContractRule]) -> list[RuleEvaluationResult]:
    """Evaluate all contract rules deterministically against a read-only DataFrame."""
    return [_evaluate_rule(df, rule) for rule in rules]


def build_starter_contract_from_dataframe(
    df: pd.DataFrame,
    dataset_id: str,
    filename: str,
    name: str | None = None,
    description: str = "",
    monitored_kpi_columns: list[str] | None = None,
    linked_recipe: list[CleaningOperation] | None = None,
) -> DataContractBase:
    """Inspect an active dataset and generate a sensible starter Data Contract & expected schema."""
    rules: list[ContractRule] = []
    schema_cols: list[SchemaExpectationColumn] = []
    kpis: list[str] = list(monitored_kpi_columns or [])

    row_count = int(len(df))
    if row_count > 0:
        min_expected_rows = max(1, int(row_count * 0.5))
        rules.append(
            ContractRule(
                id="rule-row-bounds",
                name="Minimum expected row volume",
                rule_type="row_count_bounds",
                min_rows=min_expected_rows,
                severity="warning",
            )
        )

    if row_count > 0 and int(df.duplicated(keep="first").sum()) == 0:
        rules.append(
            ContractRule(
                id="rule-no-dups",
                name="No exact duplicate rows",
                rule_type="no_duplicate_rows",
                severity="error",
            )
        )

    for idx, col in enumerate(df.columns):
        col_str = str(col)
        series = df[col]
        inferred = _infer_column_type(series)
        miss_pct = round(float(_missing_mask(series).mean() * 100.0), 2) if row_count > 0 else 0.0
        non_null_strs = (
            series.dropna().astype(str).str.strip().head(40).unique().tolist() if row_count > 0 else []
        )

        schema_cols.append(
            SchemaExpectationColumn(
                name=col_str,
                expected_type=inferred,
                required=(miss_pct == 0.0),
                baseline_missing_pct=miss_pct,
                sample_values=non_null_strs[:25],
            )
        )

        if miss_pct == 0.0 and row_count > 0:
            rules.append(
                ContractRule(
                    id=f"rule-req-{idx}",
                    name=f"{col_str} is required",
                    rule_type="required_column",
                    column=col_str,
                    severity="error",
                )
            )

        rules.append(
            ContractRule(
                id=f"rule-type-{idx}",
                name=f"{col_str} keeps type {inferred}",
                rule_type="expected_type",
                column=col_str,
                expected_type=inferred,  # type: ignore[arg-type]
                severity="error",
            )
        )

        if inferred == "numeric" and row_count > 0:
            if not monitored_kpi_columns and len(kpis) < 3:
                lower = col_str.lower()
                if any(tok in lower for tok in ("revenue", "amount", "sales", "price", "income", "duration", "orders", "total")):
                    kpis.append(col_str)
            nums = pd.to_numeric(series, errors="coerce").dropna()
            if not nums.empty and float(nums.min()) >= 0.0:
                rules.append(
                    ContractRule(
                        id=f"rule-nonneg-{idx}",
                        name=f"{col_str} must be non-negative",
                        rule_type="numeric_range",
                        column=col_str,
                        min_value=0.0,
                        severity="warning",
                    )
                )
        elif inferred in ("categorical", "text") and row_count > 0:
            non_null = series.dropna().astype(str).str.strip()
            nunique = int(non_null.nunique())
            if nunique == row_count and any(tok in col_str.lower() for tok in ("id", "code", "email", "key")):
                rules.append(
                    ContractRule(
                        id=f"rule-uniq-{idx}",
                        name=f"{col_str} must be unique",
                        rule_type="unique_column",
                        column=col_str,
                        severity="error",
                    )
                )
            elif 2 <= nunique <= 12:
                rules.append(
                    ContractRule(
                        id=f"rule-cat-{idx}",
                        name=f"{col_str} allowed categories",
                        rule_type="allowed_values",
                        column=col_str,
                        allowed_values=sorted(non_null.unique().tolist()),
                        severity="warning",
                    )
                )
        elif inferred == "datetime":
            rules.append(
                ContractRule(
                    id=f"rule-dt-{idx}",
                    name=f"{col_str} valid datetime",
                    rule_type="valid_datetime",
                    column=col_str,
                    severity="error",
                )
            )

    contract_name = (name or "").strip() or f"{filename} Contract"
    return DataContractBase(
        name=contract_name,
        description=description or f"Auto-generated baseline contract from '{filename}'.",
        source_dataset_id=dataset_id,
        source_filename=filename,
        rules=rules,
        expected_schema=schema_cols,
        monitored_kpi_columns=kpis,
        linked_recipe=linked_recipe or [],
    )
