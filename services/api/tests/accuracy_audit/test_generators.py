import pandas as pd

from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.generators import make_missing_values_dataset, make_duplicates_dataset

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
