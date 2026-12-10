import pandas as pd

from app.services import recipe_runtime as runtime
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.generators import (
    make_duplicates_dataset,
    make_dates_dataset,
    make_missing_values_dataset,
)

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
        assert parsed.loc[e.row] == e.expected_fix


def test_dates_dataset_signup_date_column_is_parseable_by_the_real_engine():
    # signup_date is ISO ("%Y-%m-%d"), kept in its own column (separate from hire_date's
    # "%d/%m/%Y" rows) specifically so a single column-wide convert_dtype call succeeds on it.
    df, gt = make_dates_dataset(seed=3)
    parsed = runtime.convert_dtype(df["signup_date"], "datetime")  # must not raise
    assert not parsed.isna().any()

    for e in gt.errors_of_type("date_format"):
        if e.column != "signup_date":
            continue
        assert parsed.loc[e.row] == e.expected_fix


def test_dates_dataset_last_review_date_column_is_parseable_by_the_real_engine():
    # last_review_date is US "%m-%d-%Y", also kept in its own column, with every row's day
    # component forced > 12 so the whole column is unambiguous by construction.
    df, gt = make_dates_dataset(seed=3)
    parsed = runtime.convert_dtype(df["last_review_date"], "datetime")  # must not raise
    assert not parsed.isna().any()

    for e in gt.errors_of_type("date_format"):
        if e.column != "last_review_date":
            continue
        assert parsed.loc[e.row] == e.expected_fix
