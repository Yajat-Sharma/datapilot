"""Modular, reversible data cleaning engine with strict validation and exact diff reporting."""

from typing import Literal

import numpy as np
import pandas as pd

from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import (
    CleaningDiffSummary,
    CleaningOperation,
    ColumnDriftMetric,
    OperationChangeSummary,
)
from app.schemas.profiling import DatasetProfileReport
from app.services.profiler import profile_dataframe
from app.services.serializers import to_json_safe_cell

TRUE_TOKENS = {"true", "1", "yes", "y", "t"}
FALSE_TOKENS = {"false", "0", "no", "n", "f"}


def _ensure_columns_exist(df: pd.DataFrame, columns: list[str]) -> list[str]:
    """Validate requested columns exist and return deduplicated column names in order."""
    seen: set[str] = set()
    ordered: list[str] = []
    for col in columns:
        if col not in df.columns:
            raise CleaningValidationError(f"Column '{col}' does not exist in the dataset.")
        if col not in seen:
            seen.add(col)
            ordered.append(col)
    return ordered


def _apply_remove_duplicates(df: pd.DataFrame) -> tuple[pd.DataFrame, OperationChangeSummary]:
    before_rows = int(df.shape[0])
    cleaned = df.drop_duplicates(keep="first").reset_index(drop=True)
    rows_removed = before_rows - int(cleaned.shape[0])
    return cleaned, OperationChangeSummary(
        operation_type="remove_duplicates",
        description=f"Removed {rows_removed} duplicate row(s)",
        cells_changed=0,
        rows_removed=rows_removed,
        columns_removed=0,
    )


def _apply_fill_missing_numeric(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    target_cols = _ensure_columns_exist(df, op.columns)
    working = df.copy(deep=True)
    total_changed = 0

    for col in target_cols:
        series = working[col]
        if pd.api.types.is_bool_dtype(series) or not pd.api.types.is_numeric_dtype(series):
            raise CleaningValidationError(
                f"Column '{col}' is not numeric (dtype: {series.dtype}). "
                "Convert it to numeric or use categorical filling instead."
            )

        missing_count = int(series.isna().sum())
        non_null = series.dropna()
        if non_null.empty:
            raise CleaningValidationError(
                f"Cannot compute {op.strategy} for '{col}' because all values are missing."
            )

        fill_val = float(non_null.mean()) if op.strategy == "mean" else float(non_null.median())
        if missing_count > 0:
            if pd.api.types.is_integer_dtype(series) and not fill_val.is_integer():
                working[col] = series.astype("float64").fillna(fill_val)
            elif pd.api.types.is_integer_dtype(series):
                working[col] = series.fillna(int(fill_val))
            else:
                working[col] = series.fillna(fill_val)
            total_changed += missing_count

    return working, OperationChangeSummary(
        operation_type="fill_missing_numeric",
        description=f"Filled {total_changed} missing numeric cell(s) using {op.strategy} in {', '.join(target_cols)}",
        cells_changed=total_changed,
        rows_removed=0,
        columns_removed=0,
    )


def _apply_fill_missing_categorical(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    target_cols = _ensure_columns_exist(df, op.columns)
    working = df.copy(deep=True)
    total_changed = 0

    for col in target_cols:
        series = working[col]
        if pd.api.types.is_numeric_dtype(series) and not pd.api.types.is_bool_dtype(series):
            raise CleaningValidationError(
                f"Column '{col}' is numeric; use fill_missing_numeric instead."
            )

        missing_count = int(series.isna().sum())
        if op.strategy == "mode":
            modes = series.dropna().mode()
            if modes.empty:
                raise CleaningValidationError(
                    f"Cannot compute mode for '{col}' because all values are missing."
                )
            fill_val = modes.iloc[0]
        else:
            fill_val = op.custom_value

        if missing_count > 0:
            if pd.api.types.is_bool_dtype(series) and not isinstance(fill_val, (bool, np.bool_)):
                # Convert nullable/object column safely when filling bool with custom text.
                working[col] = series.astype(object).fillna(fill_val)
            else:
                working[col] = series.fillna(fill_val)
            total_changed += missing_count

    strategy_label = f"'{op.custom_value}'" if op.strategy == "custom" else "mode"
    return working, OperationChangeSummary(
        operation_type="fill_missing_categorical",
        description=f"Filled {total_changed} missing cell(s) with {strategy_label} in {', '.join(target_cols)}",
        cells_changed=total_changed,
        rows_removed=0,
        columns_removed=0,
    )


def _apply_remove_columns(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    target_cols = _ensure_columns_exist(df, op.columns)
    if len(target_cols) >= len(df.columns):
        raise CleaningValidationError(
            "Cannot remove all columns from the dataset; at least one column must remain."
        )

    cleaned = df.drop(columns=target_cols)
    return cleaned, OperationChangeSummary(
        operation_type="remove_columns",
        description=f"Removed {len(target_cols)} column(s): {', '.join(target_cols)}",
        cells_changed=0,
        rows_removed=0,
        columns_removed=len(target_cols),
    )


def _apply_trim_whitespace(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    if op.columns:
        target_cols = _ensure_columns_exist(df, op.columns)
        for col in target_cols:
            if pd.api.types.is_numeric_dtype(df[col]) or pd.api.types.is_bool_dtype(df[col]):
                raise CleaningValidationError(
                    f"Column '{col}' is not a text column and cannot be whitespace-trimmed."
                )
    else:
        target_cols = [
            str(col)
            for col in df.columns
            if not pd.api.types.is_numeric_dtype(df[col])
            and not pd.api.types.is_bool_dtype(df[col])
            and not pd.api.types.is_datetime64_any_dtype(df[col])
        ]

    working = df.copy(deep=True)
    cells_changed = 0

    for col in target_cols:
        before_vals = working[col].tolist()
        after_vals = [val.strip() if isinstance(val, str) else val for val in before_vals]
        cells_changed += sum(
            1 for old, new in zip(before_vals, after_vals) if isinstance(old, str) and old != new
        )
        working[col] = pd.Series(after_vals, index=working.index, dtype=working[col].dtype)

    scope_label = ", ".join(target_cols) if target_cols else "no text columns"
    return working, OperationChangeSummary(
        operation_type="trim_whitespace",
        description=f"Trimmed whitespace in {cells_changed} cell(s) across {scope_label}",
        cells_changed=cells_changed,
        rows_removed=0,
        columns_removed=0,
    )


def _apply_standardize_text_case(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    target_cols = _ensure_columns_exist(df, op.columns)
    for col in target_cols:
        if pd.api.types.is_numeric_dtype(df[col]) or pd.api.types.is_bool_dtype(df[col]):
            raise CleaningValidationError(
                f"Column '{col}' is not a text column and cannot have letter casing standardized."
            )

    working = df.copy(deep=True)
    cells_changed = 0

    def _transform(val: object) -> object:
        if not isinstance(val, str):
            return val
        if op.case_style == "lower":
            return val.lower()
        if op.case_style == "upper":
            return val.upper()
        return val.title()

    for col in target_cols:
        before_vals = working[col].tolist()
        after_vals = [_transform(val) for val in before_vals]
        cells_changed += sum(
            1 for old, new in zip(before_vals, after_vals) if isinstance(old, str) and old != new
        )
        working[col] = pd.Series(after_vals, index=working.index, dtype=working[col].dtype)

    return working, OperationChangeSummary(
        operation_type="standardize_text_case",
        description=(
            f"Standardized casing ({op.case_style}) in {cells_changed} cell(s) "
            f"across {', '.join(target_cols)}"
        ),
        cells_changed=cells_changed,
        rows_removed=0,
        columns_removed=0,
    )


def _compute_column_drift(
    before_profile: DatasetProfileReport, after_profile: DatasetProfileReport
) -> list[ColumnDriftMetric]:
    """Compare numeric mean/median/std before vs after cleaning to warn on distribution distortion."""
    before_map = {c.name: c for c in before_profile.columns if c.numeric_stats is not None}
    after_map = {c.name: c for c in after_profile.columns if c.numeric_stats is not None}
    drifts: list[ColumnDriftMetric] = []

    for col_name, after_col in after_map.items():
        before_col = before_map.get(col_name)
        if not before_col or not before_col.numeric_stats or not after_col.numeric_stats:
            continue
        b_stats = before_col.numeric_stats
        a_stats = after_col.numeric_stats

        mean_shift_pct: float | None = None
        if b_stats.mean is not None and a_stats.mean is not None and b_stats.mean != 0:
            mean_shift_pct = round(((a_stats.mean - b_stats.mean) / abs(b_stats.mean)) * 100.0, 2)
        elif b_stats.mean == 0 and a_stats.mean == 0:
            mean_shift_pct = 0.0

        std_shift_pct: float | None = None
        if b_stats.std is not None and a_stats.std is not None and b_stats.std != 0:
            std_shift_pct = round(((a_stats.std - b_stats.std) / abs(b_stats.std)) * 100.0, 2)
        elif b_stats.std == 0 and a_stats.std == 0:
            std_shift_pct = 0.0

        max_abs_shift = max(abs(mean_shift_pct or 0.0), abs(std_shift_pct or 0.0))
        if max_abs_shift == 0.0 and b_stats.median == a_stats.median:
            continue

        distortion: Literal["minimal", "moderate", "high"]
        if max_abs_shift >= 15.0:
            distortion = "high"
        elif max_abs_shift >= 5.0:
            distortion = "moderate"
        else:
            distortion = "minimal"

        drifts.append(
            ColumnDriftMetric(
                column=col_name,
                mean_before=b_stats.mean,
                mean_after=a_stats.mean,
                mean_shift_pct=mean_shift_pct,
                median_before=b_stats.median,
                median_after=a_stats.median,
                std_shift_pct=std_shift_pct,
                distortion_level=distortion,
            )
        )

    return drifts


def _convert_boolean_series(series: pd.Series, col_name: str) -> pd.Series:
    has_nulls = bool(series.isna().any())
    converted: list[bool | object] = []
    invalid_samples: list[str] = []

    for val in series.tolist():
        if pd.isna(val):
            converted.append(pd.NA)
            continue
        if isinstance(val, (bool, np.bool_)):
            converted.append(bool(val))
            continue
        if isinstance(val, (int, np.integer)) and val in (0, 1):
            converted.append(bool(val))
            continue
        token = str(val).strip().lower()
        if token in TRUE_TOKENS:
            converted.append(True)
        elif token in FALSE_TOKENS:
            converted.append(False)
        else:
            if len(invalid_samples) < 3:
                invalid_samples.append(repr(val))
            converted.append(pd.NA)

    if invalid_samples:
        raise CleaningValidationError(
            f"Cannot convert '{col_name}' to boolean without dropping data. "
            f"Invalid value(s): {', '.join(invalid_samples)}."
        )

    return pd.Series(converted, index=series.index, dtype="boolean" if has_nulls else "bool")


def _apply_convert_dtype(
    df: pd.DataFrame, op: CleaningOperation
) -> tuple[pd.DataFrame, OperationChangeSummary]:
    col = _ensure_columns_exist(df, op.columns)[0]
    target = op.target_dtype
    working = df.copy(deep=True)
    series = working[col]
    non_null_mask = series.notna()
    has_nulls = bool(series.isna().any())

    if target in ("integer", "float"):
        prepared = series.apply(lambda v: v.strip() if isinstance(v, str) else v)
        parsed = pd.to_numeric(prepared, errors="coerce")
        invalid_mask = non_null_mask & parsed.isna()
        if bool(invalid_mask.any()):
            samples = [repr(v) for v in series[invalid_mask].head(3).tolist()]
            raise CleaningValidationError(
                f"Cannot convert '{col}' to {target} without dropping data. "
                f"Unparseable value(s): {', '.join(samples)}."
            )

        non_na_vals = parsed.dropna()
        if not non_na_vals.empty and bool(np.isinf(non_na_vals.to_numpy(dtype=float)).any()):
            raise CleaningValidationError(f"Column '{col}' contains infinite values.")

        if target == "integer":
            fractional_mask = non_null_mask & ((parsed % 1) != 0)
            if bool(fractional_mask.any()):
                samples = [repr(v) for v in series[fractional_mask].head(3).tolist()]
                raise CleaningValidationError(
                    f"Cannot convert '{col}' to integer because decimal values exist: "
                    f"{', '.join(samples)}."
                )
            working[col] = parsed.astype("Int64" if has_nulls else "int64")
        else:
            working[col] = parsed.astype("float64")

    elif target == "boolean":
        working[col] = _convert_boolean_series(series, col)

    elif target == "datetime":
        prepared = series.apply(lambda v: v.strip() if isinstance(v, str) else v)
        parsed = pd.to_datetime(prepared, errors="coerce")
        invalid_mask = non_null_mask & parsed.isna()
        if bool(invalid_mask.any()):
            samples = [repr(v) for v in series[invalid_mask].head(3).tolist()]
            raise CleaningValidationError(
                f"Cannot convert '{col}' to datetime without dropping data. "
                f"Invalid date value(s): {', '.join(samples)}."
            )
        working[col] = parsed

    elif target == "string":
        converted = [None if pd.isna(v) else str(v) for v in series.tolist()]
        working[col] = pd.Series(converted, index=working.index, dtype="object")

    else:
        raise CleaningValidationError(f"Unsupported target dtype '{target}'.")

    # Count exact cells whose serialized value changed.
    before_cells = [to_json_safe_cell(v) for v in series.tolist()]
    after_cells = [to_json_safe_cell(v) for v in working[col].tolist()]
    cells_changed = sum(1 for a, b in zip(before_cells, after_cells) if a != b)

    return working, OperationChangeSummary(
        operation_type="convert_dtype",
        description=f"Converted '{col}' to {target} ({cells_changed} cell representation(s) updated)",
        cells_changed=cells_changed,
        rows_removed=0,
        columns_removed=0,
    )


def run_cleaning_pipeline(
    source_df: pd.DataFrame,
    operations: list[CleaningOperation],
    dataset_id: str,
    filename: str,
    before_profile: DatasetProfileReport,
    next_version: int,
) -> tuple[pd.DataFrame, DatasetProfileReport, CleaningDiffSummary]:
    """Execute cleaning operations on a deep copy of source_df and compute exact before/after diffs."""
    working_df = source_df.copy(deep=True)
    operation_summaries: list[OperationChangeSummary] = []

    total_cells_changed = 0
    total_affected_cells = 0

    for op in operations:
        step_rows_before = int(working_df.shape[0])
        step_cols_before = int(working_df.shape[1])

        if op.operation_type == "remove_duplicates":
            working_df, summary = _apply_remove_duplicates(working_df)
        elif op.operation_type == "fill_missing_numeric":
            working_df, summary = _apply_fill_missing_numeric(working_df, op)
        elif op.operation_type == "fill_missing_categorical":
            working_df, summary = _apply_fill_missing_categorical(working_df, op)
        elif op.operation_type == "remove_columns":
            working_df, summary = _apply_remove_columns(working_df, op)
        elif op.operation_type == "trim_whitespace":
            working_df, summary = _apply_trim_whitespace(working_df, op)
        elif op.operation_type == "standardize_text_case":
            working_df, summary = _apply_standardize_text_case(working_df, op)
        elif op.operation_type == "convert_dtype":
            working_df, summary = _apply_convert_dtype(working_df, op)
        else:
            raise CleaningValidationError(f"Unsupported operation '{op.operation_type}'.")

        operation_summaries.append(summary)
        total_cells_changed += summary.cells_changed
        total_affected_cells += (
            summary.cells_changed
            + (summary.rows_removed * step_cols_before)
            + (summary.columns_removed * step_rows_before)
        )

    after_profile = profile_dataframe(
        working_df,
        dataset_id=dataset_id,
        filename=filename,
        version=next_version,
    )

    rows_before = int(source_df.shape[0])
    rows_after = int(working_df.shape[0])
    cols_before = int(source_df.shape[1])
    cols_after = int(working_df.shape[1])

    diff_summary = CleaningDiffSummary(
        rows_before=rows_before,
        rows_after=rows_after,
        rows_removed=max(0, rows_before - rows_after),
        columns_before=cols_before,
        columns_after=cols_after,
        columns_removed=max(0, cols_before - cols_after),
        cells_changed=total_cells_changed,
        total_affected_cells=total_affected_cells,
        missing_cells_before=before_profile.missing_cell_count,
        missing_cells_after=after_profile.missing_cell_count,
        duplicate_rows_before=before_profile.duplicate_row_count,
        duplicate_rows_after=after_profile.duplicate_row_count,
        quality_score_before=before_profile.quality_score,
        quality_score_after=after_profile.quality_score,
        quality_score_delta=round(after_profile.quality_score - before_profile.quality_score, 1),
        operations_applied=operation_summaries,
        column_drift=_compute_column_drift(before_profile, after_profile),
    )

    return working_df, after_profile, diff_summary


def compute_snapshot_diff(
    previous_df: pd.DataFrame,
    previous_profile: DatasetProfileReport,
    restored_df: pd.DataFrame,
    restored_profile: DatasetProfileReport,
    label: str,
) -> CleaningDiffSummary:
    """Build a summary diff when undoing or resetting between stored snapshots."""
    rows_before = int(previous_df.shape[0])
    rows_after = int(restored_df.shape[0])
    cols_before = int(previous_df.shape[1])
    cols_after = int(restored_df.shape[1])

    cells_changed = 0
    if rows_before == rows_after and list(previous_df.columns) == list(restored_df.columns):
        for col in restored_df.columns:
            old_vals = [to_json_safe_cell(v) for v in previous_df[col].tolist()]
            new_vals = [to_json_safe_cell(v) for v in restored_df[col].tolist()]
            cells_changed += sum(1 for a, b in zip(old_vals, new_vals) if a != b)

    return CleaningDiffSummary(
        rows_before=rows_before,
        rows_after=rows_after,
        rows_removed=max(0, rows_before - rows_after),
        columns_before=cols_before,
        columns_after=cols_after,
        columns_removed=max(0, cols_before - cols_after),
        cells_changed=cells_changed,
        total_affected_cells=cells_changed + abs(rows_after - rows_before) * max(cols_after, 1),
        missing_cells_before=previous_profile.missing_cell_count,
        missing_cells_after=restored_profile.missing_cell_count,
        duplicate_rows_before=previous_profile.duplicate_row_count,
        duplicate_rows_after=restored_profile.duplicate_row_count,
        quality_score_before=previous_profile.quality_score,
        quality_score_after=restored_profile.quality_score,
        quality_score_delta=round(restored_profile.quality_score - previous_profile.quality_score, 1),
        operations_applied=[
            OperationChangeSummary(
                operation_type="revert",
                description=label,
                cells_changed=cells_changed,
                rows_removed=0,
                columns_removed=0,
            )
        ],
    )
