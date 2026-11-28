"""Unit tests for the Phase 3 Exploratory Data Analysis (EDA) engine."""

import json

import pandas as pd

from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation


def test_eda_computes_descriptive_stats_correlations_and_relationships() -> None:
    df = pd.DataFrame(
        {
            "hours": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0],
            "score": [50.0, 55.0, 60.0, 65.0, 70.0, 75.0, 80.0, 85.0, 90.0, 95.0],
            "department": ["Eng", "Eng", "Sales", "Sales", "Eng", "Sales", "Eng", "Sales", "Eng", "Sales"],
            "region": ["West", "East", "West", "East", "West", "East", "West", "East", "West", "East"],
        }
    )
    original_copy = df.copy(deep=True)

    report = analyze_dataset_eda(
        df=df,
        dataset_id="ds-eda-1",
        filename="study.csv",
        version=0,
        version_label="Original Upload",
        available_versions=[],
    )

    # Analytical engine must never mutate the source DataFrame.
    pd.testing.assert_frame_equal(df, original_copy)

    assert report.overview.numeric_column_count == 2
    assert report.overview.categorical_column_count == 2

    hours_stats = next(n for n in report.numeric_analysis if n.column == "hours")
    assert hours_stats.mean == 5.5
    assert hours_stats.median == 5.5
    assert hours_stats.min == 1.0
    assert hours_stats.max == 10.0
    assert hours_stats.std is not None
    assert hours_stats.variance is not None
    assert hours_stats.q1 is not None
    assert hours_stats.q3 is not None
    assert hours_stats.iqr is not None
    assert hours_stats.skewness is not None
    assert hours_stats.kurtosis is not None
    assert len(hours_stats.distribution.bins) >= 3

    # Perfect linear correlation between hours and score without causal claim
    assert report.correlations.numeric_columns == ["hours", "score"]
    assert report.correlations.pearson_matrix[0][1] == 1.0
    assert report.correlations.spearman_matrix[0][1] == 1.0
    assert "never proves causation" in report.correlations.methodology_note.lower()

    assert len(report.relationships.groupby_summaries) >= 1
    assert "do not establish cause-and-effect" in report.relationships.methodology_note.lower()


def test_eda_handles_constant_columns_missing_values_and_insufficient_samples() -> None:
    df = pd.DataFrame(
        {
            "constant_col": [42.0, 42.0, 42.0, 42.0],
            "tiny_col": [10.0, 20.0, None, None],
            "all_missing": [None, None, None, None],
            "age": [25.0, 26.0, 27.0, -5.0],
            "cat": ["A", "B", "A", None],
        }
    )

    report = analyze_dataset_eda(
        df=df,
        dataset_id="ds-edge",
        filename="edge.csv",
        version=0,
        version_label="Original Upload",
        available_versions=[],
    )

    # Must serialize cleanly to strict JSON (no NaN or Inf).
    json_str = json.dumps(report.model_dump(), allow_nan=False)
    assert len(json_str) > 0

    const_stat = next(n for n in report.numeric_analysis if n.column == "constant_col")
    assert const_stat.is_constant is True
    assert const_stat.skewness is None
    assert const_stat.kurtosis is None
    assert const_stat.distribution.shape == "constant"
    assert const_stat.outliers.classification == "none"

    tiny_stat = next(n for n in report.numeric_analysis if n.column == "tiny_col")
    assert tiny_stat.sample_sufficiency == "limited"
    assert tiny_stat.skewness is None
    assert tiny_stat.kurtosis is None

    age_stat = next(n for n in report.numeric_analysis if n.column == "age")
    assert age_stat.outliers.classification == "potential_data_error"

    assert any("constant_col" in ex for ex in report.correlations.excluded_columns)


def test_groupby_aggregation_handles_missing_groups() -> None:
    df = pd.DataFrame({"team": ["A", "A", None], "points": [10.0, 20.0, 30.0]})
    res = compute_groupby_aggregation(df, "team", "points")
    assert res.total_groups == 2
    group_a = next(g for g in res.groups if g.group_value == "A")
    assert group_a.count == 2
    assert group_a.mean == 15.0
