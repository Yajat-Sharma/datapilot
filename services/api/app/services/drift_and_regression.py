"""Deterministic Schema Drift Detection and Regression Monitoring across dataset runs."""

import math
import re
from difflib import SequenceMatcher

import numpy as np
import pandas as pd

from app.schemas.contracts import (
    ColumnTypeChange,
    KpiComparisonMetric,
    MissingIncreaseAlert,
    NumericDistributionDelta,
    PotentialRenameCandidate,
    RegressionReport,
    RunDatasetStatsSnapshot,
    SchemaDriftReport,
    SchemaExpectationColumn,
)
from app.services.contract_store import StoredRunEntry
from app.services.contract_validator import _missing_mask
from app.services.profiler import _infer_column_type


def _safe_round(value: float | None, digits: int = 4) -> float | None:
    if value is None or math.isnan(value) or math.isinf(value):
        return None
    return round(float(value), digits)


def _pct_delta(before: float | None, after: float | None) -> float | None:
    if before is None or after is None:
        return None
    if before == 0:
        return 0.0 if after == 0 else None
    return round(((after - before) / abs(before)) * 100.0, 2)


def _norm_tokens(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name).lower()).strip()


def capture_run_stats_snapshot(df: pd.DataFrame) -> RunDatasetStatsSnapshot:
    """Capture compact actual metrics from a DataFrame for schema drift & regression tracking."""
    row_count = int(len(df))
    col_count = int(len(df.columns))
    total_cells = row_count * col_count
    missing_cells = int(sum(int(_missing_mask(df[c]).sum()) for c in df.columns)) if total_cells > 0 else 0
    missing_pct = round((missing_cells / total_cells) * 100.0, 2) if total_cells > 0 else 0.0
    duplicate_count = int(df.duplicated(keep="first").sum()) if row_count > 0 else 0

    schema_columns: list[SchemaExpectationColumn] = []
    numeric_stats: dict[str, dict[str, float | int | None]] = {}

    for col in df.columns:
        col_str = str(col)
        series = df[col]
        inferred = _infer_column_type(series)
        miss_pct = round(float(_missing_mask(series).mean() * 100.0), 2) if row_count > 0 else 0.0
        sample_vals = (
            series.dropna().astype(str).str.strip().head(40).unique().tolist()[:25]
            if row_count > 0
            else []
        )
        schema_columns.append(
            SchemaExpectationColumn(
                name=col_str,
                expected_type=inferred,
                required=(miss_pct == 0.0),
                baseline_missing_pct=miss_pct,
                sample_values=sample_vals,
            )
        )

        if inferred == "numeric" and row_count > 0:
            nums = pd.to_numeric(series, errors="coerce").dropna().astype(float)
            if not nums.empty:
                vals = nums.to_numpy(dtype=float)
                q1 = float(np.percentile(vals, 25))
                q3 = float(np.percentile(vals, 75))
                iqr = q3 - q1
                low, high = q1 - 1.5 * iqr, q3 + 1.5 * iqr
                out_pct = round(float(np.mean((vals < low) | (vals > high)) * 100.0), 2)
                numeric_stats[col_str] = {
                    "count": int(len(vals)),
                    "mean": _safe_round(float(np.mean(vals))),
                    "median": _safe_round(float(np.median(vals))),
                    "sum": _safe_round(float(np.sum(vals))),
                    "outlier_pct": out_pct,
                    "negative_count": int(np.sum(vals < 0)),
                }

    return RunDatasetStatsSnapshot(
        row_count=row_count,
        column_count=col_count,
        missing_percentage=missing_pct,
        duplicate_row_count=duplicate_count,
        schema_columns=schema_columns,
        numeric_stats=numeric_stats,
    )


def compute_schema_drift(
    current_stats: RunDatasetStatsSnapshot,
    baseline_schema: list[SchemaExpectationColumn],
    baseline_label: str | None,
) -> SchemaDriftReport:
    """Compare current dataset columns against baseline schema without assuming unverified renames."""
    if not baseline_schema:
        return SchemaDriftReport(
            has_baseline=False,
            baseline_label=None,
            has_drift=False,
            summary="No baseline schema defined on this contract.",
        )

    baseline_by_name = {c.name: c for c in baseline_schema}
    current_by_name = {c.name: c for c in current_stats.schema_columns}

    baseline_names = list(baseline_by_name.keys())
    current_names = list(current_by_name.keys())
    added = [c for c in current_names if c not in baseline_by_name]
    removed = [c for c in baseline_names if c not in current_by_name]

    type_changes: list[ColumnTypeChange] = []
    missing_increases: list[MissingIncreaseAlert] = []
    for name in current_names:
        if name not in baseline_by_name:
            continue
        base_col = baseline_by_name[name]
        curr_col = current_by_name[name]
        if base_col.expected_type != curr_col.expected_type:
            type_changes.append(
                ColumnTypeChange(
                    column=name,
                    previous_type=base_col.expected_type,
                    current_type=curr_col.expected_type,
                )
            )
        delta_missing = round(curr_col.baseline_missing_pct - base_col.baseline_missing_pct, 2)
        if delta_missing >= 2.0 or (base_col.baseline_missing_pct == 0.0 and curr_col.baseline_missing_pct > 0.0):
            missing_increases.append(
                MissingIncreaseAlert(
                    column=name,
                    previous_missing_pct=base_col.baseline_missing_pct,
                    current_missing_pct=curr_col.baseline_missing_pct,
                    delta_pct=delta_missing,
                )
            )

    # Conservative potential rename matching: requires same inferred type AND strong name or value overlap
    potential_renames: list[PotentialRenameCandidate] = []
    matched_added: set[str] = set()
    for old_name in removed:
        old_col = baseline_by_name[old_name]
        old_norm = _norm_tokens(old_name)
        old_vals = set(old_col.sample_values)

        best_candidate: PotentialRenameCandidate | None = None
        best_score = 0.0
        for new_name in added:
            if new_name in matched_added:
                continue
            new_col = current_by_name[new_name]
            type_match = old_col.expected_type == new_col.expected_type
            if not type_match:
                continue

            name_sim = round(SequenceMatcher(None, old_norm, _norm_tokens(new_name)).ratio(), 2)
            new_vals = set(new_col.sample_values)
            union_vals = old_vals | new_vals
            overlap = round(len(old_vals & new_vals) / len(union_vals), 2) if union_vals else 0.0

            combined = max(name_sim, overlap)
            if name_sim >= 0.45 or overlap >= 0.5:
                if combined > best_score:
                    best_score = combined
                    best_candidate = PotentialRenameCandidate(
                        old_column=old_name,
                        new_column=new_name,
                        type_match=True,
                        name_similarity=name_sim,
                        value_overlap_ratio=overlap,
                        evidence_note=(
                            f"Possible rename candidate (same type '{old_col.expected_type}', "
                            f"name similarity {int(name_sim * 100)}%, sample overlap {int(overlap * 100)}%). "
                            "Not automatically mapped—review to confirm."
                        ),
                    )
        if best_candidate is not None:
            matched_added.add(best_candidate.new_column)
            potential_renames.append(best_candidate)

    has_drift = bool(added or removed or type_changes or missing_increases)
    if not has_drift:
        summary = "Schema matches baseline: 0 added/removed columns and 0 type changes."
    else:
        parts = []
        if added:
            parts.append(f"{len(added)} added")
        if removed:
            parts.append(f"{len(removed)} removed")
        if type_changes:
            parts.append(f"{len(type_changes)} type change(s)")
        if missing_increases:
            parts.append(f"{len(missing_increases)} missing-rate increase(s)")
        if potential_renames:
            parts.append(f"{len(potential_renames)} possible rename candidate(s)")
        summary = f"Schema drift detected: {', '.join(parts)}."

    return SchemaDriftReport(
        has_baseline=True,
        baseline_label=baseline_label,
        added_columns=added,
        removed_columns=removed,
        potential_renames=potential_renames,
        type_changes=type_changes,
        missing_rate_increases=missing_increases,
        has_drift=has_drift,
        summary=summary,
    )


def compute_regression_report(
    current_stats: RunDatasetStatsSnapshot,
    previous_run: StoredRunEntry | None,
    monitored_kpi_columns: list[str],
) -> RegressionReport:
    """Compare current run stats against previous actual stored run, distinguishing shift from errors."""
    if previous_run is None:
        return RegressionReport(
            has_previous_run=False,
            row_count_after=current_stats.row_count,
            missing_pct_after=current_stats.missing_percentage,
            duplicate_count_after=current_stats.duplicate_row_count,
        )

    prev_stats = previous_run.stats_snapshot
    prev_label = f"{previous_run.record.filename} (v{previous_run.record.dataset_version})"
    row_delta = current_stats.row_count - prev_stats.row_count
    row_delta_pct = _pct_delta(float(prev_stats.row_count), float(current_stats.row_count))
    missing_delta = round(current_stats.missing_percentage - prev_stats.missing_percentage, 2)
    dup_delta = current_stats.duplicate_row_count - prev_stats.duplicate_row_count

    distribution_changes: list[NumericDistributionDelta] = []
    for col, curr in current_stats.numeric_stats.items():
        if col not in prev_stats.numeric_stats:
            continue
        prev = prev_stats.numeric_stats[col]
        mean_before = prev.get("mean")
        mean_after = curr.get("mean")
        mean_shift_pct = _pct_delta(
            float(mean_before) if mean_before is not None else None,
            float(mean_after) if mean_after is not None else None,
        )
        out_before = float(prev.get("outlier_pct") or 0.0)
        out_after = float(curr.get("outlier_pct") or 0.0)
        neg_before = int(prev.get("negative_count") or 0)
        neg_after = int(curr.get("negative_count") or 0)
        cnt_before = int(prev.get("count") or 0)
        cnt_after = int(curr.get("count") or 0)

        # Clearly separate data errors from genuine statistical distribution changes
        lost_numeric_share = (
            ((cnt_before - cnt_after) / cnt_before) * 100.0
            if cnt_before > 0 and prev_stats.row_count == current_stats.row_count
            else 0.0
        )
        if (neg_before == 0 and neg_after > 0) or (out_after - out_before >= 10.0) or lost_numeric_share >= 25.0:
            change_kind = "potential_data_error"
            if neg_before == 0 and neg_after > 0:
                explanation = (
                    f"Potential data error: {neg_after} negative value(s) appeared where previous run had 0."
                )
            elif out_after - out_before >= 10.0:
                explanation = (
                    f"Potential data error: IQR outlier rate jumped from {out_before}% to {out_after}%."
                )
            else:
                explanation = (
                    f"Potential data error: valid numeric cell count dropped {lost_numeric_share:.1f}% vs prior run."
                )
        elif mean_shift_pct is not None and abs(mean_shift_pct) >= 10.0:
            change_kind = "statistical_shift"
            explanation = (
                f"Statistical distribution change: average shifted {mean_shift_pct:+.1f}% "
                f"({mean_before} -> {mean_after}) without structural type errors."
            )
        else:
            change_kind = "stable"
            explanation = "Numeric distribution remains within expected historical range."

        distribution_changes.append(
            NumericDistributionDelta(
                column=col,
                mean_before=float(mean_before) if mean_before is not None else None,
                mean_after=float(mean_after) if mean_after is not None else None,
                mean_shift_pct=mean_shift_pct,
                median_before=float(prev["median"]) if prev.get("median") is not None else None,
                median_after=float(curr["median"]) if curr.get("median") is not None else None,
                outlier_pct_before=out_before,
                outlier_pct_after=out_after,
                change_kind=change_kind,  # type: ignore[arg-type]
                explanation=explanation,
            )
        )

    kpi_changes: list[KpiComparisonMetric] = []
    for kpi_col in monitored_kpi_columns:
        prev_kpi = prev_stats.numeric_stats.get(kpi_col)
        curr_kpi = current_stats.numeric_stats.get(kpi_col)
        if not prev_kpi and not curr_kpi:
            continue
        sum_b = float(prev_kpi["sum"]) if prev_kpi and prev_kpi.get("sum") is not None else None
        sum_a = float(curr_kpi["sum"]) if curr_kpi and curr_kpi.get("sum") is not None else None
        mean_b = float(prev_kpi["mean"]) if prev_kpi and prev_kpi.get("mean") is not None else None
        mean_a = float(curr_kpi["mean"]) if curr_kpi and curr_kpi.get("mean") is not None else None
        sum_pct = _pct_delta(sum_b, sum_a)
        mean_pct = _pct_delta(mean_b, mean_a)
        note = (
            f"Total {sum_b} -> {sum_a}" + (f" ({sum_pct:+.1f}%)" if sum_pct is not None else "")
            if sum_b is not None and sum_a is not None
            else f"KPI '{kpi_col}' numeric metrics unavailable in one of the runs."
        )
        kpi_changes.append(
            KpiComparisonMetric(
                column=kpi_col,
                sum_before=sum_b,
                sum_after=sum_a,
                sum_delta_pct=sum_pct,
                mean_before=mean_b,
                mean_after=mean_a,
                mean_delta_pct=mean_pct,
                note=note,
            )
        )

    error_shifts = sum(1 for d in distribution_changes if d.change_kind == "potential_data_error")
    stat_shifts = sum(1 for d in distribution_changes if d.change_kind == "statistical_shift")
    summary = (
        f"Compared to {prev_label}: rows {row_delta:+d}, missingness {missing_delta:+.2f}%, "
        f"duplicates {dup_delta:+d}; {stat_shifts} statistical shift(s), {error_shifts} potential error alert(s)."
    )

    return RegressionReport(
        has_previous_run=True,
        previous_run_id=previous_run.record.run_id,
        previous_run_label=prev_label,
        row_count_before=prev_stats.row_count,
        row_count_after=current_stats.row_count,
        row_count_delta=row_delta,
        row_count_delta_pct=row_delta_pct,
        missing_pct_before=prev_stats.missing_percentage,
        missing_pct_after=current_stats.missing_percentage,
        missing_pct_delta=missing_delta,
        duplicate_count_before=prev_stats.duplicate_row_count,
        duplicate_count_after=current_stats.duplicate_row_count,
        duplicate_count_delta=dup_delta,
        numeric_distribution_changes=distribution_changes,
        kpi_changes=kpi_changes,
        summary=summary,
    )
