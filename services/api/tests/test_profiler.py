"""Unit tests for the modular data profiling engine, IQR outliers, quality score, and recommendations."""

import pandas as pd

from app.services.profiler import profile_dataframe


def test_profile_clean_dataset_scores_100() -> None:
    df = pd.DataFrame(
        {
            "id": [1, 2, 3, 4],
            "category": ["A", "B", "A", "C"],
            "amount": [10.0, 12.0, 11.0, 13.0],
        }
    )

    report = profile_dataframe(df, dataset_id="ds-clean", filename="clean.csv", version=0)

    assert report.row_count == 4
    assert report.column_count == 3
    assert report.missing_cell_count == 0
    assert report.duplicate_row_count == 0
    assert report.quality_score == 100.0
    assert report.quality_grade == "Excellent"
    assert report.recommendations == []


def test_profile_detects_missing_duplicates_iqr_outliers_and_whitespace() -> None:
    df = pd.DataFrame(
        {
            "age": [20.0, 22.0, 21.0, 23.0, 22.0, 200.0, None, 20.0],
            "city": [" Paris ", "London", "Paris", None, "Berlin", "London", "Paris", " Paris "],
        }
    )
    # Force an exact duplicate row (row 0 and row 7 are identical)
    report = profile_dataframe(df, dataset_id="ds-dirty", filename="dirty.csv", version=0)

    assert report.row_count == 8
    assert report.column_count == 2
    assert report.missing_cell_count == 2
    assert report.duplicate_row_count == 1
    assert report.quality_score < 100.0

    age_col = next(c for c in report.columns if c.name == "age")
    assert age_col.inferred_type == "numeric"
    assert age_col.missing_count == 1
    assert age_col.numeric_stats is not None
    assert age_col.numeric_stats.outlier_count == 1
    assert age_col.numeric_stats.q1 is not None
    assert age_col.numeric_stats.q3 is not None

    city_col = next(c for c in report.columns if c.name == "city")
    assert city_col.inferred_type == "categorical"
    assert city_col.missing_count == 1
    assert city_col.whitespace_issue_count == 2
    assert len(city_col.top_categories) >= 1

    rec_types = {r.operation_type for r in report.recommendations}
    assert "remove_duplicates" in rec_types
    assert "fill_missing_numeric" in rec_types
    assert "fill_missing_categorical" in rec_types
    assert "trim_whitespace" in rec_types


def test_profile_does_not_mutate_input_dataframe() -> None:
    df = pd.DataFrame({"val": [1, 2, None], "name": [" a ", "b", "c"]})
    original_copy = df.copy(deep=True)

    profile_dataframe(df, dataset_id="ds-immut", filename="immut.csv")

    pd.testing.assert_frame_equal(df, original_copy)
