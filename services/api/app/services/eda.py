"""Modular Exploratory Data Analysis (EDA) engine built on Pandas, NumPy, and SciPy."""

import math
import re
from typing import Literal

import numpy as np
import pandas as pd
from scipy import stats

from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import SnapshotMeta
from app.schemas.eda import (
    CategoricalComparison,
    CategoricalEdaSummary,
    CorrelationAnalysis,
    CorrelationPair,
    DistributionSummary,
    EdaOverview,
    EdaReportResponse,
    GroupAggregationRow,
    GroupByResult,
    HistogramBin,
    NumericEdaSummary,
    OutlierAnalysis,
    RelationshipAnalysis,
)
from app.schemas.profiling import CategoryFrequency
from app.services.executive_summary import generate_executive_summary

NON_NEGATIVE_DOMAIN_TOKENS = (
    "age",
    "price",
    "cost",
    "salary",
    "revenue",
    "amount",
    "qty",
    "quantity",
    "count",
    "stock",
    "duration",
    "distance",
    "weight",
    "height",
)

CORRELATION_METHODOLOGY_NOTE = (
    "Correlation measures statistical association only and never proves causation. "
    "Confounding factors, non-linear patterns, or limited sample sizes may explain observed relationships."
)

RELATIONSHIP_METHODOLOGY_NOTE = (
    "GroupBy aggregations and contingency tests describe observed associations across groups; "
    "they do not establish cause-and-effect relationships."
)


def _safe_float(value: float | int | np.floating | np.integer | None, digits: int = 4) -> float | None:
    """Convert numeric scalars to finite rounded Python floats, or None if NaN/Inf."""
    if value is None:
        return None
    f_val = float(value)
    if math.isnan(f_val) or math.isinf(f_val):
        return None
    return round(f_val, digits)


_ID_WORDS = {"id", "code", "zip", "postal", "phone", "index", "sku", "uuid", "pin"}
_NUMBER_WORDS = {"no", "num", "number"}


def _name_words(name: str) -> list[str]:
    spaced = re.sub(r"([a-z0-9])([A-Z])", r" ", name)
    return [w for w in re.split(r"[^a-z0-9]+", spaced.lower()) if w]


def is_identifier_column(name: str, unique_count: int, count: int) -> bool:
    """True for number columns that label rows (Order ID, Zip, Invoice No) rather than measure them."""
    words = _name_words(name)
    if not words:
        return False
    if set(words) & _ID_WORDS:
        return True
    # "Invoice No" / "Ticket Number" are IDs only when every value is different.
    return words[-1] in _NUMBER_WORDS and count >= 3 and unique_count == count


def _format_bin_edge(value: float) -> str:
    if abs(value) >= 1000 or (0 < abs(value) < 0.01):
        return f"{value:.2g}"
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _build_distribution(values: np.ndarray, skewness: float | None) -> DistributionSummary:
    """Compute shape classification and histogram bins without requiring a charting library."""
    n = int(values.size)
    if n < 3:
        return DistributionSummary(shape="insufficient_data", direction="none", bins=[])

    if float(np.ptp(values)) == 0.0:
        val = float(values[0])
        label = _format_bin_edge(val)
        return DistributionSummary(
            shape="constant",
            direction="none",
            bins=[HistogramBin(label=label, lower=val, upper=val, count=n, percentage=100.0)],
        )

    bin_count = min(8, max(3, int(round(math.sqrt(n)))))
    counts, edges = np.histogram(values, bins=bin_count)
    bins = [
        HistogramBin(
            label=f"{_format_bin_edge(float(edges[i]))} – {_format_bin_edge(float(edges[i + 1]))}",
            lower=round(float(edges[i]), 4),
            upper=round(float(edges[i + 1]), 4),
            count=int(counts[i]),
            percentage=round((int(counts[i]) / n) * 100.0, 2),
        )
        for i in range(len(counts))
    ]

    if skewness is None or abs(skewness) < 0.5:
        shape: Literal[
            "constant",
            "insufficient_data",
            "approximately_symmetric",
            "moderately_skewed",
            "highly_skewed",
        ] = "approximately_symmetric"
        direction: Literal["none", "right", "left"] = "none"
    elif abs(skewness) < 1.0:
        shape = "moderately_skewed"
        direction = "right" if skewness > 0 else "left"
    else:
        shape = "highly_skewed"
        direction = "right" if skewness > 0 else "left"

    return DistributionSummary(shape=shape, direction=direction, bins=bins)


def _analyze_outliers(
    column_name: str,
    values: np.ndarray,
    q1: float | None,
    q3: float | None,
    iqr: float | None,
    mean_val: float | None,
    std_val: float | None,
) -> OutlierAnalysis:
    """Detect IQR and Z-score outliers and distinguish statistical anomalies from domain errors."""
    n = int(values.size)
    if n < 4 or q1 is None or q3 is None or iqr is None:
        return OutlierAnalysis(
            classification="none",
            rationale="Insufficient observations (n < 4) to evaluate IQR outlier fences reliably.",
        )

    if float(np.ptp(values)) == 0.0:
        return OutlierAnalysis(
            iqr_lower_bound=_safe_float(q1),
            iqr_upper_bound=_safe_float(q3),
            classification="none",
            rationale="All values are identical (constant column); no outliers present.",
        )

    lower_bound = q1 - 1.5 * iqr
    upper_bound = q3 + 1.5 * iqr
    iqr_mask = (values < lower_bound) | (values > upper_bound)
    iqr_outliers = values[iqr_mask]
    iqr_count = int(iqr_outliers.size)
    iqr_pct = round((iqr_count / n) * 100.0, 2)

    zscore_count = 0
    max_abs_z = 0.0
    if std_val is not None and std_val > 0.0 and mean_val is not None:
        z_scores = np.abs((values - mean_val) / std_val)
        max_abs_z = float(np.max(z_scores))
        zscore_count = int(np.sum(z_scores > 3.0))

    if iqr_count == 0 and zscore_count == 0:
        return OutlierAnalysis(
            iqr_lower_bound=_safe_float(lower_bound),
            iqr_upper_bound=_safe_float(upper_bound),
            iqr_outlier_count=0,
            iqr_outlier_percentage=0.0,
            zscore_outlier_count=0,
            sample_outliers=[],
            classification="none",
            rationale="No observations fell outside the 1.5×IQR fence or |Z| > 3 threshold.",
        )

    # Sort outliers by distance from median to highlight the most extreme points.
    med = float(np.median(values))
    sorted_outliers = sorted((float(v) for v in iqr_outliers), key=lambda x: abs(x - med), reverse=True)
    sample_outliers = [round(v, 4) for v in sorted_outliers[:5]]

    lower_name = column_name.lower()
    expects_non_negative = any(tok in lower_name for tok in NON_NEGATIVE_DOMAIN_TOKENS)
    has_negative_violation = expects_non_negative and bool(np.any(values < 0))

    if has_negative_violation:
        classification: Literal["none", "statistical_anomaly", "potential_data_error"] = (
            "potential_data_error"
        )
        rationale = (
            f"Negative value(s) detected in '{column_name}', which normally represents a non-negative "
            "quantity. Verify whether these are sign errors or sentinel codes before removing."
        )
    elif max_abs_z >= 5.0:
        classification = "potential_data_error"
        rationale = (
            f"Extreme deviation (max |Z| = {max_abs_z:.1f}) exceeds typical tail variation. "
            "Inspect whether unit mismatches or entry typos occurred; statistical extremes alone do not prove an error."
        )
    else:
        classification = "statistical_anomaly"
        rationale = (
            "Observations exceed the 1.5×IQR fence but may represent legitimate tail behavior "
            "(e.g., skewed distributions). Confirm domain rules before modifying."
        )

    return OutlierAnalysis(
        iqr_lower_bound=_safe_float(lower_bound),
        iqr_upper_bound=_safe_float(upper_bound),
        iqr_outlier_count=iqr_count,
        iqr_outlier_percentage=iqr_pct,
        zscore_outlier_count=zscore_count,
        sample_outliers=sample_outliers,
        classification=classification,
        rationale=rationale,
    )


def _analyze_numeric_column(col_name: str, series: pd.Series, total_rows: int) -> NumericEdaSummary:
    """Compute descriptive statistics, distribution shape, and outlier analysis for a numeric column."""
    missing_count = int(series.isna().sum())
    missing_pct = round((missing_count / total_rows) * 100.0, 2) if total_rows > 0 else 0.0

    finite_series = pd.to_numeric(series, errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    values = finite_series.to_numpy(dtype=float)
    n = int(values.size)
    unique_count = int(finite_series.nunique())
    notes: list[str] = []

    if n == 0:
        notes.append("All values are missing or non-finite; descriptive statistics are unavailable.")
        return NumericEdaSummary(
            column=col_name,
            count=0,
            missing_count=missing_count,
            missing_percentage=missing_pct,
            unique_count=0,
            is_constant=False,
            sample_sufficiency="insufficient",
            notes=notes,
            distribution=DistributionSummary(shape="insufficient_data", direction="none"),
            outliers=OutlierAnalysis(
                classification="none",
                rationale="No non-null numeric observations available.",
            ),
        )

    is_constant = float(np.ptp(values)) == 0.0
    mean_val = _safe_float(float(np.mean(values)))
    median_val = _safe_float(float(np.median(values)))
    min_val = _safe_float(float(np.min(values)))
    max_val = _safe_float(float(np.max(values)))
    range_val = _safe_float(float(np.max(values) - np.min(values)))
    q1_raw = float(np.percentile(values, 25))
    q3_raw = float(np.percentile(values, 75))
    iqr_raw = q3_raw - q1_raw

    modes = finite_series.mode()
    mode_val = _safe_float(float(modes.iloc[0])) if not modes.empty else None
    mode_freq = int((values == float(modes.iloc[0])).sum()) if not modes.empty else 0
    if n > 1 and mode_freq == 1:
        notes.append("All non-null values appear once (no dominant mode).")

    if n < 2:
        std_val = None
        var_val = None
        notes.append("Insufficient observations (n < 2) for standard deviation and variance.")
    else:
        std_raw = float(np.std(values, ddof=1))
        var_raw = float(np.var(values, ddof=1))
        std_val = _safe_float(std_raw)
        var_val = _safe_float(var_raw)

    skew_val: float | None = None
    kurt_val: float | None = None

    if is_constant:
        notes.append("Constant column (zero variance): skewness, kurtosis, and correlation are undefined.")
    else:
        if n >= 3:
            raw_skew = float(stats.skew(values, bias=False))
            skew_val = _safe_float(raw_skew)
        else:
            notes.append("Insufficient observations (n < 3) for unbiased skewness.")

        if n >= 4:
            raw_kurt = float(stats.kurtosis(values, fisher=True, bias=False))
            kurt_val = _safe_float(raw_kurt)
        else:
            notes.append("Insufficient observations (n < 4) for unbiased excess kurtosis.")

    if n < 2:
        sufficiency: Literal["sufficient", "limited", "insufficient"] = "insufficient"
    elif n < 4:
        sufficiency = "limited"
    else:
        sufficiency = "sufficient"

    distribution = _build_distribution(values, skew_val)
    outliers = _analyze_outliers(
        column_name=col_name,
        values=values,
        q1=q1_raw,
        q3=q3_raw,
        iqr=iqr_raw,
        mean_val=mean_val,
        std_val=std_val,
    )

    return NumericEdaSummary(
        column=col_name,
        count=n,
        missing_count=missing_count,
        missing_percentage=missing_pct,
        is_identifier=is_identifier_column(col_name, unique_count, n),
        unique_count=unique_count,
        is_constant=is_constant,
        sample_sufficiency=sufficiency,
        notes=notes,
        mean=mean_val,
        median=median_val,
        mode=mode_val,
        mode_frequency=mode_freq,
        std=std_val,
        variance=var_val,
        min=min_val,
        max=max_val,
        value_range=range_val,
        q1=_safe_float(q1_raw),
        q3=_safe_float(q3_raw),
        iqr=_safe_float(iqr_raw),
        skewness=skew_val,
        kurtosis=kurt_val,
        distribution=distribution,
        outliers=outliers,
    )


def _classify_cardinality(
    count: int, unique_count: int, ratio: float
) -> Literal["empty", "constant", "binary", "low", "medium", "high", "identifier_like"]:
    if count == 0:
        return "empty"
    if unique_count == 1:
        return "constant"
    if unique_count == 2:
        return "binary"
    if unique_count <= 10:
        return "low"
    if ratio >= 0.9 and count >= 10:
        return "identifier_like"
    if unique_count <= 30:
        return "medium"
    return "high"


def _analyze_categorical_column(
    col_name: str, series: pd.Series, total_rows: int
) -> CategoricalEdaSummary:
    """Compute value frequencies, proportions, and cardinality for a non-numeric column."""
    missing_count = int(series.isna().sum())
    missing_pct = round((missing_count / total_rows) * 100.0, 2) if total_rows > 0 else 0.0
    non_null = series.dropna()
    count = int(len(non_null))

    if count == 0:
        return CategoricalEdaSummary(
            column=col_name,
            inferred_type="text",
            count=0,
            missing_count=missing_count,
            missing_percentage=missing_pct,
            unique_count=0,
            cardinality_ratio=0.0,
            cardinality_level="empty",
            mode=None,
            mode_count=0,
            mode_percentage=0.0,
            frequencies=[],
        )

    str_series = non_null.astype(str)
    value_counts = str_series.value_counts()
    unique_count = int(len(value_counts))
    ratio = round(unique_count / count, 4)
    level = _classify_cardinality(count, unique_count, ratio)

    mode_val = str(value_counts.index[0])
    mode_count = int(value_counts.iloc[0])
    mode_pct = round((mode_count / count) * 100.0, 2)

    frequencies = [
        CategoryFrequency(
            value=str(val),
            count=int(cnt),
            percentage=round((int(cnt) / count) * 100.0, 2),
        )
        for val, cnt in value_counts.head(10).items()
    ]

    inferred = (
        "boolean"
        if pd.api.types.is_bool_dtype(series) or all(isinstance(v, (bool, np.bool_)) for v in non_null)
        else "categorical"
        if unique_count <= 20 or ratio <= 0.5
        else "text"
    )

    return CategoricalEdaSummary(
        column=col_name,
        inferred_type=inferred,
        count=count,
        missing_count=missing_count,
        missing_percentage=missing_pct,
        unique_count=unique_count,
        cardinality_ratio=ratio,
        cardinality_level=level,
        mode=mode_val,
        mode_count=mode_count,
        mode_percentage=mode_pct,
        frequencies=frequencies,
    )


def _classify_correlation_strength(
    r_val: float | None,
) -> tuple[Literal["strong", "moderate", "weak", "negligible", "insufficient"], Literal["positive", "negative", "none"]]:
    if r_val is None:
        return "insufficient", "none"
    direction: Literal["positive", "negative", "none"] = (
        "positive" if r_val > 0 else "negative" if r_val < 0 else "none"
    )
    abs_r = abs(r_val)
    if abs_r >= 0.7:
        return "strong", direction
    if abs_r >= 0.4:
        return "moderate", direction
    if abs_r >= 0.2:
        return "weak", direction
    return "negligible", direction


def _compute_correlations(
    df: pd.DataFrame, numeric_summaries: list[NumericEdaSummary]
) -> CorrelationAnalysis:
    """Compute safe Pearson and Spearman correlation matrices handling constant/sparse columns."""
    valid_cols: list[str] = []
    excluded_cols: list[str] = []

    for summary in numeric_summaries:
        if summary.is_constant:
            excluded_cols.append(f"{summary.column} (constant values)")
        elif summary.count < 3:
            excluded_cols.append(f"{summary.column} (fewer than 3 non-null values)")
        else:
            valid_cols.append(summary.column)

    if len(valid_cols) < 2:
        return CorrelationAnalysis(
            numeric_columns=valid_cols,
            pearson_matrix=[[1.0]] if len(valid_cols) == 1 else [],
            spearman_matrix=[[1.0]] if len(valid_cols) == 1 else [],
            top_relationships=[],
            excluded_columns=excluded_cols,
            methodology_note=CORRELATION_METHODOLOGY_NOTE,
        )

    k = len(valid_cols)
    pearson_matrix: list[list[float | None]] = [[None] * k for _ in range(k)]
    spearman_matrix: list[list[float | None]] = [[None] * k for _ in range(k)]
    pairs: list[CorrelationPair] = []

    numeric_df = df[valid_cols].apply(pd.to_numeric, errors="coerce").replace([np.inf, -np.inf], np.nan)

    for i in range(k):
        pearson_matrix[i][i] = 1.0
        spearman_matrix[i][i] = 1.0
        for j in range(i + 1, k):
            col_a = valid_cols[i]
            col_b = valid_cols[j]
            pair_df = numeric_df[[col_a, col_b]].dropna()
            pair_n = int(len(pair_df))

            if pair_n < 3 or pair_df[col_a].nunique() < 2 or pair_df[col_b].nunique() < 2:
                pearson_r = None
                spearman_rho = None
            else:
                p_res = stats.pearsonr(pair_df[col_a].to_numpy(dtype=float), pair_df[col_b].to_numpy(dtype=float))
                s_res = stats.spearmanr(pair_df[col_a].to_numpy(dtype=float), pair_df[col_b].to_numpy(dtype=float))
                pearson_r = _safe_float(float(p_res.statistic))
                spearman_rho = _safe_float(float(s_res.statistic))

            pearson_matrix[i][j] = pearson_r
            pearson_matrix[j][i] = pearson_r
            spearman_matrix[i][j] = spearman_rho
            spearman_matrix[j][i] = spearman_rho

            strength, direction = _classify_correlation_strength(
                pearson_r if pearson_r is not None else spearman_rho
            )
            pairs.append(
                CorrelationPair(
                    column_a=col_a,
                    column_b=col_b,
                    pearson_r=pearson_r,
                    spearman_rho=spearman_rho,
                    pair_count=pair_n,
                    strength=strength,
                    direction=direction,
                )
            )

    pairs.sort(
        key=lambda p: max(abs(p.pearson_r or 0.0), abs(p.spearman_rho or 0.0)),
        reverse=True,
    )

    return CorrelationAnalysis(
        numeric_columns=valid_cols,
        pearson_matrix=pearson_matrix,
        spearman_matrix=spearman_matrix,
        top_relationships=pairs[:10],
        excluded_columns=excluded_cols,
        methodology_note=CORRELATION_METHODOLOGY_NOTE,
    )


def compute_groupby_aggregation(
    df: pd.DataFrame,
    group_column: str,
    metric_column: str,
    max_groups: int = 12,
) -> GroupByResult:
    """Compute safe GroupBy descriptive metrics for one categorical/group column and numeric metric."""
    if group_column not in df.columns:
        raise CleaningValidationError(f"Group column '{group_column}' does not exist.")
    if metric_column not in df.columns:
        raise CleaningValidationError(f"Metric column '{metric_column}' does not exist.")
    if pd.api.types.is_bool_dtype(df[metric_column]) or not pd.api.types.is_numeric_dtype(
        df[metric_column]
    ):
        raise CleaningValidationError(f"Metric column '{metric_column}' must be numeric.")

    subset = pd.DataFrame(
        {
            "group": df[group_column].where(df[group_column].notna(), "(Missing)").astype(str),
            "metric": pd.to_numeric(df[metric_column], errors="coerce").replace(
                [np.inf, -np.inf], np.nan
            ),
        }
    ).dropna(subset=["metric"])

    if subset.empty:
        return GroupByResult(
            group_column=group_column,
            metric_column=metric_column,
            total_groups=0,
            groups=[],
            note="Insufficient non-null numeric metric observations for GroupBy aggregation.",
        )

    grouped = subset.groupby("group", sort=False)["metric"]
    agg_df = grouped.agg(["count", "mean", "median", "std", "min", "max"]).sort_values(
        by="count", ascending=False
    )
    total_groups = int(len(agg_df))
    top_df = agg_df.head(max_groups)

    rows = [
        GroupAggregationRow(
            group_value=str(group_val),
            count=int(row["count"]),
            mean=_safe_float(row["mean"]),
            median=_safe_float(row["median"]),
            std=_safe_float(row["std"]) if int(row["count"]) >= 2 else None,
            min=_safe_float(row["min"]),
            max=_safe_float(row["max"]),
        )
        for group_val, row in top_df.iterrows()
    ]

    note = (
        f"Showing top {len(rows)} of {total_groups} group(s) by count."
        if total_groups > max_groups
        else f"Showing all {total_groups} group(s)."
    )
    return GroupByResult(
        group_column=group_column,
        metric_column=metric_column,
        total_groups=total_groups,
        groups=rows,
        note=note,
    )


def _compute_relationships(
    df: pd.DataFrame,
    numeric_summaries: list[NumericEdaSummary],
    categorical_summaries: list[CategoricalEdaSummary],
) -> RelationshipAnalysis:
    """Compute default GroupBy summaries and safe categorical association comparisons."""
    usable_groups = [
        c.column
        for c in categorical_summaries
        if c.cardinality_level in ("binary", "low", "medium") and c.unique_count >= 2
    ]
    usable_metrics = [n.column for n in numeric_summaries if n.count >= 2 and not n.is_identifier]

    groupby_summaries: list[GroupByResult] = []
    for group_col in usable_groups[:2]:
        for metric_col in usable_metrics[:2]:
            groupby_summaries.append(compute_groupby_aggregation(df, group_col, metric_col))

    categorical_comparisons: list[CategoricalComparison] = []
    for i in range(len(usable_groups)):
        for j in range(i + 1, len(usable_groups)):
            if len(categorical_comparisons) >= 3:
                break
            col_a = usable_groups[i]
            col_b = usable_groups[j]
            pair = df[[col_a, col_b]].dropna()
            sample_n = int(len(pair))

            if sample_n < 10:
                categorical_comparisons.append(
                    CategoricalComparison(
                        column_a=col_a,
                        column_b=col_b,
                        sample_size=sample_n,
                        association_note="Insufficient paired observations (n < 10) for chi-square independence check.",
                    )
                )
                continue

            table = pd.crosstab(pair[col_a].astype(str), pair[col_b].astype(str))
            if table.shape[0] < 2 or table.shape[1] < 2:
                categorical_comparisons.append(
                    CategoricalComparison(
                        column_a=col_a,
                        column_b=col_b,
                        sample_size=sample_n,
                        association_note="Fewer than 2 observed categories per axis; contingency test skipped.",
                    )
                )
                continue

            chi2_val, p_val, _dof, expected = stats.chi2_contingency(table.to_numpy())
            if float(np.min(expected)) < 1.0:
                categorical_comparisons.append(
                    CategoricalComparison(
                        column_a=col_a,
                        column_b=col_b,
                        sample_size=sample_n,
                        association_note="Sparse contingency cells (expected count < 1); chi-square approximation omitted.",
                    )
                )
                continue

            chi2_rounded = _safe_float(float(chi2_val))
            p_rounded = _safe_float(float(p_val), digits=6)
            strength_text = (
                "Statistically notable dependence between categories (association only, not causation)."
                if p_rounded is not None and p_rounded < 0.05
                else "No strong statistical dependence detected between categories."
            )
            categorical_comparisons.append(
                CategoricalComparison(
                    column_a=col_a,
                    column_b=col_b,
                    sample_size=sample_n,
                    chi2_statistic=chi2_rounded,
                    p_value=p_rounded,
                    association_note=strength_text,
                )
            )

    return RelationshipAnalysis(
        groupby_summaries=groupby_summaries,
        categorical_comparisons=categorical_comparisons,
        methodology_note=RELATIONSHIP_METHODOLOGY_NOTE,
    )


def analyze_dataset_eda(
    df: pd.DataFrame,
    dataset_id: str,
    filename: str,
    version: int,
    version_label: str,
    available_versions: list[SnapshotMeta],
) -> EdaReportResponse:
    """Run full Phase 3 Exploratory Data Analysis without mutating the source DataFrame."""
    row_count = int(df.shape[0])
    column_count = int(df.shape[1])
    total_cells = row_count * column_count
    missing_cell_count = int(df.isna().sum().sum())
    missing_pct = round((missing_cell_count / total_cells) * 100.0, 2) if total_cells > 0 else 0.0
    duplicate_count = int(df.duplicated().sum()) if row_count > 0 else 0

    numeric_summaries: list[NumericEdaSummary] = []
    categorical_summaries: list[CategoricalEdaSummary] = []

    for col in df.columns:
        col_name = str(col)
        series = df[col]
        if pd.api.types.is_numeric_dtype(series) and not pd.api.types.is_bool_dtype(series):
            numeric_summaries.append(_analyze_numeric_column(col_name, series, row_count))
        else:
            categorical_summaries.append(_analyze_categorical_column(col_name, series, row_count))

    warnings: list[str] = []
    if row_count == 0:
        warnings.append("Dataset contains 0 rows; statistical summaries and correlations are unavailable.")
    elif row_count < 5:
        warnings.append(
            f"Small sample size ({row_count} rows): correlations, outlier fences, and higher-order moments should be interpreted cautiously."
        )
    if len(numeric_summaries) < 2:
        warnings.append("Fewer than 2 numeric columns available for pairwise correlation analysis.")

    correlations = _compute_correlations(df, numeric_summaries)
    relationships = _compute_relationships(df, numeric_summaries, categorical_summaries)

    overview = EdaOverview(
        dataset_id=dataset_id,
        filename=filename,
        version=version,
        version_label=version_label,
        row_count=row_count,
        column_count=column_count,
        numeric_column_count=len(numeric_summaries),
        categorical_column_count=len(categorical_summaries),
        missing_cell_count=missing_cell_count,
        missing_percentage=missing_pct,
        duplicate_row_count=duplicate_count,
        available_versions=available_versions,
        warnings=warnings,
    )

    executive_summary = generate_executive_summary(
        df=df,
        overview=overview,
        numeric_analysis=numeric_summaries,
        categorical_analysis=categorical_summaries,
        correlations=correlations,
        relationships=relationships,
    )

    return EdaReportResponse(
        overview=overview,
        executive_summary=executive_summary,
        numeric_analysis=numeric_summaries,
        categorical_analysis=categorical_summaries,
        correlations=correlations,
        relationships=relationships,
    )
