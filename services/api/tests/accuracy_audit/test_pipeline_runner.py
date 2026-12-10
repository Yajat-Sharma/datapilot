"""Tests for the pipeline runner and ground-truth accuracy scorer.

These exercise the REAL DataPilot cleaning engine (no mocking): run_pipeline builds a minimal
in-memory DatasetSession and calls the real build_auto_clean, and score() compares the real
after_df against ground-truth expectations.
"""

import pandas as pd

from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.metrics import score
from tests.accuracy_audit.pipeline_runner import run_pipeline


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
