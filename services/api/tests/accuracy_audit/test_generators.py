import pandas as pd
import pytest

from app.services import recipe_runtime as runtime
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.generators import (
    make_all_missing_column_dataset,
    make_duplicates_dataset,
    make_dates_dataset,
    make_missing_values_dataset,
    make_mixed_quality_dataset,
    make_realworld_dataset,
)
from tests.accuracy_audit.large_generators import make_large_dataset
from tests.accuracy_audit.pipeline_runner import run_pipeline

def test_errors_of_type_filters_by_type():
    gt = GroundTruth(
        dataset_name="x", seed=1, clean_row_count=2, clean_column_count=1,
        errors=[
            InjectedError(row=0, column="a", error_type="missing", expected_fix=1.0),
            InjectedError(row=1, column="a", error_type="whitespace", expected_fix="b"),
        ],
    )
    assert [e.row for e in gt.errors_of_type("missing")] == [0]


def test_missing_values_dataset_matches_ground_truth():
    df, gt = make_missing_values_dataset(seed=42)
    missing_errors = gt.errors_of_type("missing")
    actual_missing = sum(
        1 for e in missing_errors if pd.isna(df.loc[e.row, e.column])
    )
    assert actual_missing == len(missing_errors)
    assert len(missing_errors) > 0


def test_duplicates_dataset_near_duplicates_are_not_exact():
    df, gt = make_duplicates_dataset(seed=7)
    near = gt.errors_of_type("duplicate_near")
    assert near, "fixture must include at least one near-duplicate"
    # a near-duplicate row must differ from its exact-duplicate counterpart by design,
    # i.e. it must not appear in df.duplicated(keep=False) as an exact match
    exact_dup_mask = df.duplicated(keep=False)
    for e in near:
        assert not exact_dup_mask.loc[e.row]


def test_dates_dataset_hire_date_column_is_parseable_by_the_real_engine():
    # Regression test: recipe_runtime.convert_dtype's datetime branch is a single bare
    # pd.to_datetime(series, errors="coerce") call over the WHOLE column -- pandas infers one
    # format from the first row and applies it to every row. A column mixing ISO and slash
    # date formats made that single inferred format wrong for most rows and raised ValueError
    # for the entire column. This test calls the real engine function end-to-end, the same way
    # a pipeline runner would, to make sure the fixture never regresses into being unusable.
    df, gt = make_dates_dataset(seed=3)
    parsed = runtime.convert_dtype(df["hire_date"], "datetime")  # must not raise
    assert not parsed.isna().any()

    for e in gt.errors_of_type("date_format"):
        if e.column != "hire_date":
            continue
        assert parsed.loc[e.row] == pd.Timestamp(e.expected_fix)


def test_dates_dataset_signup_date_column_is_parseable_by_the_real_engine():
    # signup_date is ISO ("%Y-%m-%d"), kept in its own column (separate from hire_date's
    # "%d/%m/%Y" rows) specifically so a single column-wide convert_dtype call succeeds on it.
    df, gt = make_dates_dataset(seed=3)
    parsed = runtime.convert_dtype(df["signup_date"], "datetime")  # must not raise
    assert not parsed.isna().any()

    for e in gt.errors_of_type("date_format"):
        if e.column != "signup_date":
            continue
        assert parsed.loc[e.row] == pd.Timestamp(e.expected_fix)


def test_dates_dataset_last_review_date_column_is_parseable_by_the_real_engine():
    # last_review_date is US "%m-%d-%Y", also kept in its own column, with every row's day
    # component forced > 12 so the whole column is unambiguous by construction.
    df, gt = make_dates_dataset(seed=3)
    parsed = runtime.convert_dtype(df["last_review_date"], "datetime")  # must not raise
    assert not parsed.isna().any()

    for e in gt.errors_of_type("date_format"):
        if e.column != "last_review_date":
            continue
        assert parsed.loc[e.row] == pd.Timestamp(e.expected_fix)


@pytest.mark.parametrize(
    "factory",
    [
        make_missing_values_dataset,
        make_mixed_quality_dataset,
        make_all_missing_column_dataset,
        lambda: make_realworld_dataset("students"),
        lambda: make_realworld_dataset("sales"),
        lambda: make_realworld_dataset("employees"),
        lambda: make_realworld_dataset("customers"),
    ],
)
def test_the_real_pipeline_leaves_every_injected_blank_blank(factory):
    """One click never invents a value: every injected blank is recorded as protected, and the
    real end-to-end auto-clean pipeline leaves it blank (a blank deposit means no deposit)."""
    df, gt = factory()
    result = run_pipeline(df)
    assert not [op for op in result.operations if op.operation_type.startswith("fill_missing")]
    missing = gt.errors_of_type("missing")
    assert missing and all(e.must_not_autofix and e.expected_fix is None for e in missing)
    id_col = df.columns[0]
    for e in missing:
        # Locate the same row in the output by its unique id column, not by position.
        out = result.after_df.loc[result.after_df[id_col] == df.loc[e.row, id_col], e.column]
        assert len(out) == 1
        assert pd.isna(out.iloc[0])


def test_large_dataset_row_count_and_vectorized_speed():
    import time
    start = time.perf_counter()
    df, gt = make_large_dataset(row_count=100_000, seed=1)
    elapsed = time.perf_counter() - start
    assert len(df) == 100_000
    assert gt.clean_row_count == 100_000
    assert elapsed < 10.0  # vectorized generation should be fast, not a 100k-iteration Python loop


def test_large_dataset_supports_10k_and_500k_row_counts():
    for row_count in (10_000, 500_000):
        df, gt = make_large_dataset(row_count=row_count, seed=2)
        assert len(df) == row_count
        assert gt.clean_row_count == row_count
        assert gt.clean_column_count == len(df.columns)


def test_large_dataset_ground_truth_matches_actual_data():
    df, gt = make_large_dataset(row_count=10_000, seed=4)

    missing_errors = gt.errors_of_type("missing")
    assert missing_errors
    for e in missing_errors:
        assert pd.isna(df.loc[e.row, e.column])
        # Blanks are protected: the engine must leave them blank, never fill them.
        assert e.must_not_autofix and e.expected_fix is None

    ws_errors = gt.errors_of_type("whitespace")
    assert ws_errors
    for e in ws_errors:
        cell = df.loc[e.row, e.column]
        assert isinstance(cell, str) and cell != cell.strip()
    trimmed_city = runtime.trim_whitespace(df["city"])
    for e in ws_errors:
        assert trimmed_city.loc[e.row] == e.expected_fix

    outlier_errors = gt.errors_of_type("outlier_true")
    assert outlier_errors
    for e in outlier_errors:
        assert df.loc[e.row, "age"] == 999

    dup_errors = gt.errors_of_type("duplicate_exact")
    assert dup_errors
    exact_dup_mask = df.duplicated(keep=False)
    for e in dup_errors:
        assert exact_dup_mask.loc[e.row]
