from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError

def test_errors_of_type_filters_by_type():
    gt = GroundTruth(
        dataset_name="x", seed=1, clean_row_count=2, clean_column_count=1,
        errors=[
            InjectedError(row=0, column="a", error_type="missing", expected_fix=1.0),
            InjectedError(row=1, column="a", error_type="whitespace", expected_fix="b"),
        ],
    )
    assert [e.row for e in gt.errors_of_type("missing")] == [0]
