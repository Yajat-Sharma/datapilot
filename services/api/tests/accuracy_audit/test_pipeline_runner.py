"""Tests for the pipeline runner and ground-truth accuracy scorer.

These exercise the REAL DataPilot cleaning engine (no mocking): run_pipeline builds a minimal
in-memory DatasetSession and calls the real build_auto_clean, and score() compares the real
after_df against ground-truth expectations.
"""

import dataclasses

import pandas as pd

from app.schemas.cleaning import CleaningOperation
from app.services.auto_clean import _usable_operations
from app.services.dataset_store import DatasetSession, DatasetSnapshot
from app.services.profiler import profile_dataframe
from tests.accuracy_audit.generators import (
    make_all_missing_column_dataset,
    make_clean_dataset,
    make_dates_dataset,
    make_duplicates_dataset,
    make_outliers_dataset,
    make_realworld_dataset,
)
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.metrics import score
from tests.accuracy_audit.pipeline_runner import run_pipeline


def test_incorrectly_modified_valid_values_survives_a_mid_frame_duplicate_removal():
    """Regression test: a dropped duplicate row that is NOT the last row must not misalign the
    positional before/after comparison for every row that follows it.

    `remove_duplicate_rows` does `drop_duplicates(keep="first").reset_index(drop=True)`, so once
    row 1 (the exact duplicate of row 0) is dropped, rows 2 and 3 shift down to positions 1 and
    2 in `after_df`. A naive `after_df.iloc[row]` lookup (keyed on the *original* row position)
    would compare `before_df`'s row 2 (``[2.0, "y"]``) against `after_df`'s row 2 (``[3.0,
    "z"]``) -- an unrelated row -- and wrongly flag both of its columns as "incorrectly
    modified valid values", even though neither row 2 nor row 3's own values were ever touched.
    """
    df = pd.DataFrame({"value": [1.0, 1.0, 2.0, 3.0], "label": ["x", "x", "y", "z"]})
    gt = GroundTruth(
        dataset_name="mid_frame_duplicate", seed=0, clean_row_count=3, clean_column_count=2,
        errors=[
            InjectedError(row=1, column=None, error_type="duplicate_exact", expected_fix=None),
        ],
    )
    result = run_pipeline(df)

    # Sanity check that this test actually exercises a dropped, non-tail duplicate row (if the
    # engine ever stops recommending duplicate removal, this assertion -- not a misleading
    # incorrectly_modified_valid_values count -- is what should fail).
    assert len(result.after_df) == len(result.before_df) - 1

    metrics = score(gt, result)
    assert metrics.incorrectly_modified_valid_values == 0
    assert metrics.true_positives == 1


def test_score_perfect_fix_yields_precision_recall_one():
    df = pd.DataFrame({"a": ["x", " y", "z"]})
    gt = GroundTruth(
        dataset_name="t", seed=0, clean_row_count=3, clean_column_count=1,
        errors=[InjectedError(row=1, column="a", error_type="whitespace", expected_fix="y")],
    )
    result = run_pipeline(df)
    metrics = score(gt, result)
    assert metrics.precision == 1.0
    assert metrics.recall == 1.0
    assert metrics.incorrectly_modified_valid_values == 0


def test_rates_are_none_not_fabricated_when_their_denominator_is_zero():
    # Nothing to fix and nothing protected: precision/recall/f1/FPR have no denominator, so
    # they must read as n/a, never as a perfect-looking 1.0 (or a 0.0).
    df, gt = make_clean_dataset()
    metrics = score(gt, run_pipeline(df))
    assert metrics.precision is None
    assert metrics.recall is None
    assert metrics.f1 is None
    assert metrics.exact_correction_accuracy is None
    assert metrics.false_positive_rate is None
    # Every cell's fate is known and none changed, so preservation IS defined here.
    assert metrics.data_preservation_rate == 1.0


def test_precision_is_none_when_engine_fixes_nothing_but_recall_is_still_zero():
    # The outliers fixture: auto-clean has no step that acts on outliers, so nothing is fixed.
    df, gt = make_outliers_dataset()
    metrics = score(gt, run_pipeline(df))
    assert metrics.true_positives == 0 and metrics.false_positives == 0
    assert metrics.precision is None
    assert metrics.recall == 0.0


def test_auto_clean_rewrites_only_dates_that_read_one_way():
    """last_review_date (every value month-first) is rewritten as ISO text; hire_date, where
    some values read both ways, is left for the user, so its ambiguous rows are never touched."""
    df, gt = make_dates_dataset()
    metrics = score(gt, run_pipeline(df))
    assert metrics.false_positives == 0
    assert metrics.precision == 1.0
    assert metrics.true_positives == 24  # signup_date (already ISO) + last_review_date
    assert metrics.false_negatives == 6  # hire_date's day-first rows: offered, not auto-applied


def test_near_duplicate_removed_by_a_later_auto_clean_pass_is_scored_not_fabricated():
    """Regression test for the old fallback that mapped every row to None whenever the real
    engine dropped more rows than a single drop_duplicates on the input predicts.

    In this fixture the engine runs remove_duplicates -> trim_whitespace -> remove_duplicates:
    the trim makes the protected near-duplicate byte-identical to its source row, and the
    second pass drops it. That removal is a genuine false positive and must be reported; but
    every OTHER row's fate is known, so preservation must not collapse to 0.0 and no error may
    be counted as "detected" just because a cell lookup failed.
    """
    df, gt = make_duplicates_dataset()
    result = run_pipeline(df)
    assert [op.operation_type for op in result.operations].count("remove_duplicates") == 2
    assert len(result.after_df) == len(df) - 2

    metrics = score(gt, result)
    assert metrics.unscored_errors == 0
    assert metrics.true_positives == 1  # the exact duplicate was removed
    assert metrics.false_positives == 1  # the protected near-duplicate was removed too
    assert metrics.unexpected_rows_removed == 1
    assert metrics.valid_cells_removed == len(df.columns) - 1
    assert metrics.issues_detected == 1
    assert 0.9 < metrics.data_preservation_rate < 1.0


def test_realworld_fixture_errors_are_scored_on_the_correct_surviving_rows():
    df, gt = make_realworld_dataset("students")
    metrics = score(gt, run_pipeline(df))
    assert metrics.unscored_errors == 0
    assert metrics.recall == 1.0  # whitespace fixed; injected blanks are protected and left blank
    assert metrics.false_positives == 1  # near-duplicate removed after trimming
    assert metrics.issues_detected == metrics.true_positives  # no detection without a real change


def _with_after_df(result, after_df):
    return dataclasses.replace(result, after_df=after_df.reset_index(drop=True))


def test_alignment_handles_a_dropped_row_and_a_modified_surviving_row_together():
    df = pd.DataFrame({"id": [1, 2, 3, 4, 5], "label": ["a", "b", "c", "d", "e"]})
    gt = GroundTruth(dataset_name="synthetic", seed=0, clean_row_count=5, clean_column_count=2, errors=[
        InjectedError(row=4, column="label", error_type="whitespace", expected_fix="E"),
    ])
    result = run_pipeline(df)
    # Simulated engine output: row 1 dropped, row 3's valid label wrongly changed, row 4 fixed.
    after = pd.DataFrame({"id": [1, 3, 4, 5], "label": ["a", "c", "X", "E"]})
    metrics = score(gt, _with_after_df(result, after))
    assert metrics.unscored_errors == 0
    assert metrics.true_positives == 1
    assert metrics.incorrectly_modified_valid_values == 1
    assert metrics.unexpected_rows_removed == 1
    assert metrics.valid_cells_removed == 2


def test_unalignable_output_leaves_errors_unscored_instead_of_guessing():
    df = pd.DataFrame({"id": [1, 2, 3], "label": ["a", "b", "c"]})
    gt = GroundTruth(dataset_name="synthetic", seed=0, clean_row_count=3, clean_column_count=2, errors=[
        InjectedError(row=0, column="label", error_type="whitespace", expected_fix="a"),
        InjectedError(row=2, column="label", error_type="duplicate_near", expected_fix=None,
                      must_not_autofix=True),
    ])
    result = run_pipeline(df)
    # Two rows that match nothing in the input: no trustworthy before/after mapping exists.
    after = pd.DataFrame({"id": [98, 99], "label": ["zz", "yy"]})
    metrics = score(gt, _with_after_df(result, after))
    assert metrics.unscored_errors == 2
    assert metrics.true_positives == metrics.false_negatives == metrics.false_positives == 0
    assert metrics.issues_detected == 0
    assert metrics.recall is None
    assert metrics.data_preservation_rate is None  # unknown, not "0% preserved"


def test_outlier_detection_is_scored_separately_from_correction():
    df, gt = make_outliers_dataset()
    metrics = score(gt, run_pipeline(df))
    # Correction: no operation acts on outliers, so the implausible one is a false negative.
    assert metrics.recall == 0.0
    # Detection: the profiler's IQR fences flag both the implausible and the legitimate extreme.
    assert metrics.outlier_true_injected == 1 and metrics.outlier_true_flagged == 1
    assert metrics.outlier_legitimate_injected == 1 and metrics.outlier_legitimate_flagged == 1
    assert metrics.outlier_detection_recall == 1.0


def test_all_missing_columns_do_not_crash_the_pipeline_or_get_invented_values():
    """Review Focus #1: an entirely empty column has no mean/median/mode to fill with."""
    df, gt = make_all_missing_column_dataset()
    result = run_pipeline(df)  # must not raise
    touched = {c for op in result.operations for c in op.columns}
    assert "bonus" not in touched and "manager" not in touched
    assert result.after_df["bonus"].isna().all()
    assert result.after_df["manager"].isna().all()

    metrics = score(gt, result)
    assert metrics.false_positives == 0  # no fabricated values in the empty columns
    # The ordinary missing salary cells are protected too: nothing is left to "fix", so recall
    # has no denominator (n/a), and not one of the 26 protected cells was filled in.
    assert metrics.recall is None


def test_usable_operations_skips_a_fill_on_an_all_missing_column_and_keeps_the_rest():
    """If a fill on an all-missing column ever reaches auto-clean (the profiler currently never
    recommends one -- it requires non_null_count > 0), _usable_operations must drop just that
    operation, not abort the whole one-click clean."""
    df, _gt = make_all_missing_column_dataset()
    session_df = df.copy()
    profile = profile_dataframe(session_df, dataset_id="t", filename="t.csv")
    session = DatasetSession(
        dataset_id="t", filename="t.csv", file_size_bytes=0, original_df=session_df,
        snapshots=[DatasetSnapshot(version=0, label="Original Upload", created_at="", df=session_df,
                                   profile=profile, nbytes=0)],
    )
    bad = CleaningOperation(operation_type="fill_missing_numeric", columns=["bonus"], strategy="mean")
    good = CleaningOperation(operation_type="fill_missing_numeric", columns=["salary"], strategy="mean")
    kept = _usable_operations(session, session_df, profile, [bad, good])
    assert kept == [good]


def test_run_benchmark_produces_valid_json(tmp_path, monkeypatch):
    import json
    from tests.accuracy_audit import run_benchmark
    out_path = tmp_path / "results.json"
    monkeypatch.setattr(run_benchmark, "OUTPUT_PATH", out_path)
    run_benchmark.main(include_500k=False)
    data = json.loads(out_path.read_text())
    assert isinstance(data, list) and len(data) > 0
    assert "precision" in data[0] and "recall" in data[0]
    assert out_path.read_text().endswith("\n")
