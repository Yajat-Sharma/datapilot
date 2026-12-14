import pandas as pd
import pytest

from app.services import recipe_runtime as runtime
from app.services.profiler import profile_dataframe
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.generators import (
    expected_numeric_fill,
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
def test_missing_numeric_expected_fix_matches_what_the_real_pipeline_writes(factory):
    """Regression test for the hardcoded-"mean" bug (fixed in large_generators.py first, then
    found again in generators.py): every missing-numeric expected_fix must equal the value the
    real end-to-end auto-clean pipeline actually writes into that cell -- whatever strategy the
    profiler picks and however many duplicate rows the final frame contains."""
    df, gt = factory()
    result = run_pipeline(df)
    fill_ops = [op for op in result.operations if op.operation_type == "fill_missing_numeric"]
    missing = [e for e in gt.errors_of_type("missing") if pd.api.types.is_numeric_dtype(df[e.column])]
    assert missing and fill_ops
    for e in missing:
        # Locate the same row in the output by its unique id column, not by position.
        id_col = df.columns[0]
        out = result.after_df.loc[result.after_df[id_col] == df.loc[e.row, id_col], e.column]
        assert len(out) == 1
        assert out.iloc[0] == pytest.approx(e.expected_fix)


def test_expected_numeric_fill_uses_the_engines_strategy_not_a_hardcoded_mean():
    # A tiny column with an obvious IQR outlier: profiler.py recommends median here.
    df = pd.DataFrame({"x": [1.0, 2.0, 3.0, 4.0, None, 1000.0]})
    filled = expected_numeric_fill(df, "x")
    assert filled.loc[4] == 3.0  # median of present values, not the mean (202.0)


def test_expected_numeric_fill_ignores_exact_duplicate_rows_like_the_engine_does():
    df = pd.DataFrame({"k": [1, 2, 2, 3, 4], "x": [1.0, 10.0, 10.0, None, 1.0]})
    filled = expected_numeric_fill(df, "x")
    # Engine drops row 2 (exact duplicate of row 1) before filling: mean of [1, 10, 1] = 4.0.
    assert filled.loc[3] == 4.0
    assert 2 not in filled.index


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
    # Recomputing the fix independently must match what was recorded inline. The fill strategy
    # itself is not assumed here -- it is read from the real engine's own profiler
    # recommendation for this exact column, the same way large_generators.py derives it, because
    # a normally distributed salary column at this row count will often have an IQR outlier or
    # skewness > 1, which flips profiler.py's deterministic rule from "mean" to "median".
    profile = profile_dataframe(df, dataset_id="test", filename="test.csv")
    salary_strategy = "mean"
    for rec in profile.recommendations:
        if rec.operation_type == "fill_missing_numeric" and rec.column == "salary":
            salary_strategy = rec.suggested_params.get("strategy", "mean")
            break
    # The real engine's build_auto_clean always runs remove_duplicates before
    # fill_missing_numeric, so the actual fill value comes from the POST-dedup column, not the
    # original one -- large_generators.py computes it the same way (see its own comment).
    dedup_df = runtime.remove_duplicate_rows(df)
    survive_mask = ~df.duplicated(keep="first").to_numpy()
    new_position = survive_mask.cumsum() - 1
    filled_salary = runtime.fill_missing_numeric(dedup_df["salary"], salary_strategy)
    for e in missing_errors:
        assert filled_salary.iloc[new_position[e.row]] == e.expected_fix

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
