"""Modular dataset profiling, IQR outlier detection, quality scoring, and rule-based recommendations."""

import math
from typing import Literal

import numpy as np
import pandas as pd
from scipy import stats

from app.schemas.profiling import (
    CategoryFrequency,
    CleaningRecommendation,
    ColumnProfile,
    DatasetProfileReport,
    FlaggedAnomalyRow,
    NumericStats,
    QualityScoreBreakdown,
)
from app.services.serializers import to_json_safe_cell

QUALITY_FORMULA_SUMMARY = (
    "Quality Score (0-100) = Completeness (40 pts: 40 * (1 - missing_cells / total_cells)) "
    "+ Uniqueness (25 pts: 25 * (1 - duplicate_rows / total_rows)) "
    "+ Outlier Stability (20 pts: 20 * (1 - iqr_outliers / numeric_cells)) "
    "+ Formatting Hygiene (15 pts: 15 * (1 - whitespace_issues / text_cells))."
)

InferredType = Literal["numeric", "categorical", "boolean", "datetime", "text"]


def _safe_round(value: float | None, digits: int = 4) -> float | None:
    """Round finite floats cleanly while turning NaN/Inf into None."""
    if value is None or math.isnan(value) or math.isinf(value):
        return None
    return round(float(value), digits)


def _infer_column_type(series: pd.Series) -> InferredType:
    """Classify a Pandas series into a semantic DataPilot column type."""
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"
    if pd.api.types.is_numeric_dtype(series):
        return "numeric"

    non_null = series.dropna()
    if non_null.empty:
        return "text"

    # Nullable boolean columns read from CSV with missing values stay object dtype.
    if all(isinstance(val, (bool, np.bool_)) for val in non_null):
        return "boolean"

    unique_count = int(non_null.nunique())
    if unique_count <= 20 or (unique_count / len(non_null)) <= 0.5:
        return "categorical"
    return "text"


def _compute_numeric_stats(series: pd.Series) -> NumericStats:
    """Compute descriptive statistics and IQR-based outlier bounds for a numeric column."""
    clean = pd.to_numeric(series, errors="coerce").dropna().astype(float)
    if clean.empty:
        return NumericStats()

    values = clean.to_numpy(dtype=float)
    q1 = float(np.percentile(values, 25))
    q3 = float(np.percentile(values, 75))
    iqr = q3 - q1
    lower_bound = q1 - 1.5 * iqr
    upper_bound = q3 + 1.5 * iqr

    outlier_mask = (values < lower_bound) | (values > upper_bound)
    outlier_count = int(np.sum(outlier_mask))
    outlier_pct = (outlier_count / len(values)) * 100.0

    std_val = float(np.std(values, ddof=1)) if len(values) >= 2 else 0.0
    skew_val = 0.0
    if len(values) >= 3 and std_val > 0.0:
        computed_skew = float(stats.skew(values, bias=False))
        skew_val = 0.0 if math.isnan(computed_skew) or math.isinf(computed_skew) else computed_skew

    return NumericStats(
        mean=_safe_round(float(np.mean(values))),
        median=_safe_round(float(np.median(values))),
        std=_safe_round(std_val),
        min=_safe_round(float(np.min(values))),
        max=_safe_round(float(np.max(values))),
        q1=_safe_round(q1),
        q3=_safe_round(q3),
        iqr=_safe_round(iqr),
        skewness=_safe_round(skew_val),
        outlier_lower_bound=_safe_round(lower_bound),
        outlier_upper_bound=_safe_round(upper_bound),
        outlier_count=outlier_count,
        outlier_percentage=round(outlier_pct, 2),
    )


def _compute_top_categories(series: pd.Series, top_n: int = 6) -> list[CategoryFrequency]:
    """Compute the top N most frequent non-null values and their percentages."""
    non_null = series.dropna()
    if non_null.empty:
        return []

    counts = non_null.astype(str).value_counts().head(top_n)
    total = len(non_null)
    return [
        CategoryFrequency(
            value=str(val),
            count=int(cnt),
            percentage=round((int(cnt) / total) * 100.0, 2),
        )
        for val, cnt in counts.items()
    ]


def _count_whitespace_issues(series: pd.Series) -> tuple[int, int]:
    """Return (dirty_string_count, total_string_count) for leading/trailing whitespace checks."""
    non_null = series.dropna()
    if non_null.empty:
        return 0, 0

    str_values = [val for val in non_null if isinstance(val, str)]
    if not str_values:
        return 0, 0

    dirty_count = sum(1 for val in str_values if val != val.strip())
    return dirty_count, len(str_values)


def _detect_case_collisions(series: pd.Series) -> tuple[int, list[str]]:
    """Detect text categories that differ only by letter casing (e.g. 'Pro Plan' vs 'pro plan')."""
    non_null = series.dropna()
    if non_null.empty:
        return 0, []

    buckets: dict[str, set[str]] = {}
    for val in non_null:
        if not isinstance(val, str):
            continue
        cleaned = val.strip()
        if not cleaned:
            continue
        buckets.setdefault(cleaned.lower(), set()).add(cleaned)

    collision_groups = [sorted(variants) for variants in buckets.values() if len(variants) > 1]
    examples = [" vs ".join(f"'{v}'" for v in grp[:3]) for grp in collision_groups[:3]]
    return len(collision_groups), examples


def _detect_convertible_target(series: pd.Series, inferred_type: InferredType) -> str | None:
    """Detect if a text/categorical column is cleanly parseable as numeric or integer."""
    if inferred_type not in ("categorical", "text"):
        return None
    non_null = series.dropna()
    if non_null.empty:
        return None

    stripped = non_null.astype(str).str.strip()
    # Leading-zero codes (ZIPs, SKUs, account numbers) would lose their zeros as numbers.
    if bool(stripped.str.match(r"^[+-]?0\d").any()):
        return None
    parsed = pd.to_numeric(stripped, errors="coerce")
    # Only recommend conversions that convert_dtype can actually apply without dropping data.
    if not bool(parsed.notna().all()):
        return None

    non_na_nums = parsed.dropna()
    if not non_na_nums.empty and bool((non_na_nums % 1 == 0).all()):
        return "integer"
    return "float"


def _grade_from_score(score: float) -> Literal["Excellent", "Good", "Fair", "Poor"]:
    if score >= 90.0:
        return "Excellent"
    if score >= 75.0:
        return "Good"
    if score >= 50.0:
        return "Fair"
    return "Poor"


def profile_dataframe(
    df: pd.DataFrame,
    dataset_id: str,
    filename: str,
    version: int = 0,
) -> DatasetProfileReport:
    """Profile a DataFrame without mutating it and generate quality metrics & recommendations."""
    row_count = int(df.shape[0])
    column_count = int(df.shape[1])
    total_cells = row_count * column_count

    missing_cell_count = int(df.isna().sum().sum())
    missing_percentage = round((missing_cell_count / total_cells) * 100.0, 2) if total_cells > 0 else 0.0

    duplicate_row_count = int(df.duplicated().sum()) if row_count > 0 else 0
    duplicate_percentage = round((duplicate_row_count / row_count) * 100.0, 2) if row_count > 0 else 0.0

    column_profiles: list[ColumnProfile] = []
    recommendations: list[CleaningRecommendation] = []

    if duplicate_row_count > 0:
        recommendations.append(
            CleaningRecommendation(
                id="rec-remove-duplicates",
                operation_type="remove_duplicates",
                title=f"Remove {duplicate_row_count} duplicate row(s)",
                description=(
                    f"Detected {duplicate_row_count} exact duplicate row(s) "
                    f"({duplicate_percentage}% of dataset). Deduplicating preserves the first occurrence."
                ),
                impact_summary=f"Removes {duplicate_row_count} duplicate row(s)",
                priority="high",
                column=None,
                suggested_params={},
            )
        )

    total_numeric_non_null = 0
    total_outlier_cells = 0
    total_text_non_null = 0
    total_whitespace_issues = 0
    flagged_rows: list[FlaggedAnomalyRow] = []

    if duplicate_row_count > 0:
        dup_mask = df.duplicated(keep="first")
        for idx in df.index[dup_mask][:3]:
            row_dict = {str(c): to_json_safe_cell(df.loc[idx, c]) for c in df.columns[:5]}
            flagged_rows.append(
                FlaggedAnomalyRow(
                    row_number=int(idx) + 1 if isinstance(idx, (int, np.integer)) else 1,
                    column="(Entire Row)",
                    value="Exact duplicate",
                    reason="Identical to an earlier row",
                    row_preview=row_dict,
                )
            )

    for col_name in df.columns:
        col_str = str(col_name)
        series = df[col_name]
        inferred_type = _infer_column_type(series)
        missing_count = int(series.isna().sum())
        non_null_count = row_count - missing_count
        col_missing_pct = round((missing_count / row_count) * 100.0, 2) if row_count > 0 else 0.0
        unique_count = int(series.nunique(dropna=True))

        whitespace_dirty, text_count = _count_whitespace_issues(series)
        total_whitespace_issues += whitespace_dirty
        total_text_non_null += text_count
        case_collisions, collision_examples = (
            _detect_case_collisions(series)
            if inferred_type in ("categorical", "text")
            else (0, [])
        )

        numeric_stats: NumericStats | None = None
        top_categories: list[CategoryFrequency] = []
        issues: list[str] = []

        if inferred_type == "numeric":
            numeric_stats = _compute_numeric_stats(series)
            total_numeric_non_null += non_null_count
            total_outlier_cells += numeric_stats.outlier_count

            if numeric_stats.outlier_count > 0:
                issues.append(
                    f"{numeric_stats.outlier_count} IQR outlier(s) outside "
                    f"[{numeric_stats.outlier_lower_bound}, {numeric_stats.outlier_upper_bound}]"
                )
                if (
                    numeric_stats.outlier_lower_bound is not None
                    and numeric_stats.outlier_upper_bound is not None
                ):
                    num_vals = pd.to_numeric(series, errors="coerce")
                    out_mask = (num_vals < numeric_stats.outlier_lower_bound) | (
                        num_vals > numeric_stats.outlier_upper_bound
                    )
                    for idx in df.index[out_mask][:4]:
                        if len(flagged_rows) >= 10:
                            break
                        val = num_vals.loc[idx]
                        row_dict = {str(c): to_json_safe_cell(df.loc[idx, c]) for c in df.columns[:5]}
                        flagged_rows.append(
                            FlaggedAnomalyRow(
                                row_number=int(idx) + 1 if isinstance(idx, (int, np.integer)) else 1,
                                column=col_str,
                                value=str(to_json_safe_cell(val)),
                                reason=(
                                    f"Outside IQR range [{numeric_stats.outlier_lower_bound}, "
                                    f"{numeric_stats.outlier_upper_bound}]"
                                ),
                                row_preview=row_dict,
                            )
                        )
        else:
            top_categories = _compute_top_categories(series)

        if missing_count > 0:
            issues.append(f"{missing_count} missing value(s) ({col_missing_pct}%)")

        if whitespace_dirty > 0:
            issues.append(f"{whitespace_dirty} value(s) with leading/trailing whitespace")

        if case_collisions > 0:
            issues.append(
                f"{case_collisions} inconsistent casing group(s) ({'; '.join(collision_examples)})"
            )

        convertible_target = _detect_convertible_target(series, inferred_type)
        if convertible_target is not None:
            issues.append(f"Stored as text but looks {convertible_target}")

        # Determine column status
        if col_missing_pct >= 20.0 or (numeric_stats and numeric_stats.outlier_percentage >= 15.0):
            quality_status: Literal["good", "warning", "needs_attention"] = "needs_attention"
        elif issues:
            quality_status = "warning"
        else:
            quality_status = "good"

        column_profiles.append(
            ColumnProfile(
                name=col_str,
                inferred_type=inferred_type,
                pandas_dtype=str(series.dtype),
                total_count=row_count,
                non_null_count=non_null_count,
                missing_count=missing_count,
                missing_percentage=col_missing_pct,
                unique_count=unique_count,
                whitespace_issue_count=whitespace_dirty,
                case_collision_count=case_collisions,
                case_collision_examples=collision_examples,
                quality_status=quality_status,
                issues=issues,
                numeric_stats=numeric_stats,
                top_categories=top_categories,
            )
        )

        # Deterministic rule-based recommendations per column
        if missing_count > 0 and inferred_type == "numeric" and non_null_count > 0:
            use_median = bool(
                numeric_stats
                and (
                    (numeric_stats.skewness is not None and abs(numeric_stats.skewness) > 1.0)
                    or numeric_stats.outlier_count > 0
                )
            )
            strategy = "median" if use_median else "mean"
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-fill-num-{col_str}",
                    operation_type="fill_missing_numeric",
                    title=f"Fill missing '{col_str}' with {strategy}",
                    description=(
                        f"Column '{col_str}' has {missing_count} missing numeric value(s). "
                        + (
                            "Median is recommended because outliers or skewness were detected."
                            if use_median
                            else "Mean is recommended for this symmetric numeric distribution."
                        )
                    ),
                    impact_summary=f"Fills {missing_count} missing cell(s)",
                    priority="high" if col_missing_pct >= 10.0 else "medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "strategy": strategy},
                )
            )
        elif missing_count > 0 and inferred_type in ("categorical", "boolean", "text") and non_null_count > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-fill-cat-{col_str}",
                    operation_type="fill_missing_categorical",
                    title=f"Fill missing '{col_str}' with mode",
                    description=(
                        f"Column '{col_str}' has {missing_count} missing value(s). "
                        "Imputing with the most frequent category (mode) preserves row count."
                    ),
                    impact_summary=f"Fills {missing_count} missing cell(s)",
                    priority="high" if col_missing_pct >= 10.0 else "medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "strategy": "mode"},
                )
            )

        if whitespace_dirty > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-trim-{col_str}",
                    operation_type="trim_whitespace",
                    title=f"Trim whitespace in '{col_str}'",
                    description=(
                        f"{whitespace_dirty} text value(s) contain extra leading or trailing spaces, "
                        "which can fragment categories and duplicate checks."
                    ),
                    impact_summary=f"Cleans {whitespace_dirty} cell(s)",
                    priority="medium",
                    column=col_str,
                    suggested_params={"columns": [col_str]},
                )
            )

        if case_collisions > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-case-{col_str}",
                    operation_type="standardize_text_case",
                    title=f"Standardize letter casing in '{col_str}'",
                    description=(
                        f"Found {case_collisions} group(s) differing only by capitalization "
                        f"({'; '.join(collision_examples)}), which splits identical categories. "
                        "Each group is merged to its most common spelling; other values are untouched."
                    ),
                    impact_summary=f"Merges {case_collisions} inconsistent category group(s)",
                    priority="medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "case_style": "most_frequent"},
                )
            )

        if convertible_target is not None:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-dtype-{col_str}",
                    operation_type="convert_dtype",
                    title=f"Convert '{col_str}' to {convertible_target}",
                    description=(
                        f"Values in '{col_str}' are stored as text but parse cleanly as {convertible_target}."
                    ),
                    impact_summary=f"Converts '{col_str}' dtype to {convertible_target}",
                    priority="low",
                    column=col_str,
                    suggested_params={"columns": [col_str], "target_dtype": convertible_target},
                )
            )

    # Calculate deterministic, documented 0-100 quality score
    completeness_score = (
        40.0 * (1.0 - (missing_cell_count / total_cells)) if total_cells > 0 else 40.0
    )
    uniqueness_score = (
        25.0 * (1.0 - (duplicate_row_count / row_count)) if row_count > 0 else 25.0
    )
    outlier_score = (
        20.0 * (1.0 - (total_outlier_cells / total_numeric_non_null))
        if total_numeric_non_null > 0
        else 20.0
    )
    formatting_score = (
        15.0 * (1.0 - (total_whitespace_issues / total_text_non_null))
        if total_text_non_null > 0
        else 15.0
    )

    completeness_rounded = round(max(0.0, min(40.0, completeness_score)), 2)
    uniqueness_rounded = round(max(0.0, min(25.0, uniqueness_score)), 2)
    outlier_rounded = round(max(0.0, min(20.0, outlier_score)), 2)
    formatting_rounded = round(max(0.0, min(15.0, formatting_score)), 2)

    quality_score = round(
        max(
            0.0,
            min(
                100.0,
                completeness_rounded + uniqueness_rounded + outlier_rounded + formatting_rounded,
            ),
        ),
        1,
    )

    return DatasetProfileReport(
        dataset_id=dataset_id,
        filename=filename,
        version=version,
        row_count=row_count,
        column_count=column_count,
        total_cells=total_cells,
        missing_cell_count=missing_cell_count,
        missing_percentage=missing_percentage,
        duplicate_row_count=duplicate_row_count,
        duplicate_percentage=duplicate_percentage,
        quality_score=quality_score,
        quality_grade=_grade_from_score(quality_score),
        score_breakdown=QualityScoreBreakdown(
            completeness_score=completeness_rounded,
            uniqueness_score=uniqueness_rounded,
            outlier_score=outlier_rounded,
            formatting_score=formatting_rounded,
            formula_summary=QUALITY_FORMULA_SUMMARY,
        ),
        columns=column_profiles,
        recommendations=recommendations,
        flagged_rows=flagged_rows[:10],
    )
