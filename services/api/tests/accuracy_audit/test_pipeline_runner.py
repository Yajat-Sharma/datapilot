"""Tests for the pipeline runner and ground-truth accuracy scorer.

These exercise the REAL DataPilot cleaning engine (no mocking): run_pipeline builds a minimal
in-memory DatasetSession and calls the real build_auto_clean, and score() compares the real
after_df against ground-truth expectations.
"""

import pandas as pd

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
    df = pd.DataFrame({"a": [1.0, None, 3.0]})
    gt = GroundTruth(
        dataset_name="t", seed=0, clean_row_count=3, clean_column_count=1,
        errors=[InjectedError(row=1, column="a", error_type="missing", expected_fix=2.0)],
    )
    result = run_pipeline(df)
    metrics = score(gt, result)
    assert metrics.precision == 1.0
    assert metrics.recall == 1.0
    assert metrics.incorrectly_modified_valid_values == 0


def test_run_benchmark_produces_valid_json(tmp_path, monkeypatch):
    import json
    from tests.accuracy_audit import run_benchmark
    out_path = tmp_path / "results.json"
    monkeypatch.setattr(run_benchmark, "OUTPUT_PATH", out_path)
    run_benchmark.main(include_500k=False)
    data = json.loads(out_path.read_text())
    assert isinstance(data, list) and len(data) > 0
    assert "precision" in data[0] and "recall" in data[0]
