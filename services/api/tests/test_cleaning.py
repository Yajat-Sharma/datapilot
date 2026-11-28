"""Unit tests for the reversible cleaning engine and edge-case validations."""

import pandas as pd
import pytest

from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import CleaningOperation
from app.services.cleaner import run_cleaning_pipeline
from app.services.profiler import profile_dataframe


def test_cleaning_operations_preserve_source_df_and_report_exact_changes() -> None:
    raw_df = pd.DataFrame(
        {
            "id": ["1", "2", "2", "3"],
            "score": [10.0, 20.0, 20.0, None],
            "city": [" Paris ", None, None, "Berlin "],
            "notes": ["keep", "dropme", "dropme", "ok"],
        }
    )
    snapshot = raw_df.copy(deep=True)
    before_profile = profile_dataframe(raw_df, dataset_id="ds-1", filename="sample.csv")

    ops = [
        CleaningOperation(operation_type="remove_duplicates"),
        CleaningOperation(operation_type="trim_whitespace", columns=["city"]),
        CleaningOperation(operation_type="fill_missing_numeric", columns=["score"], strategy="mean"),
        CleaningOperation(
            operation_type="fill_missing_categorical",
            columns=["city"],
            strategy="custom",
            custom_value="Unknown",
        ),
        CleaningOperation(operation_type="convert_dtype", columns=["id"], target_dtype="integer"),
        CleaningOperation(operation_type="remove_columns", columns=["notes"]),
    ]

    cleaned_df, after_profile, diff = run_cleaning_pipeline(
        source_df=raw_df,
        operations=ops,
        dataset_id="ds-1",
        filename="sample.csv",
        before_profile=before_profile,
        next_version=1,
    )

    # Original DataFrame must remain completely untouched.
    pd.testing.assert_frame_equal(raw_df, snapshot)

    assert diff.rows_before == 4
    assert diff.rows_after == 3
    assert diff.rows_removed == 1
    assert diff.columns_before == 4
    assert diff.columns_after == 3
    assert diff.columns_removed == 1
    # 2 trimmed cells (" Paris ", "Berlin ") + 1 filled score + 1 filled city + 3 int casts
    assert diff.cells_changed == 7
    assert diff.missing_cells_after == 0
    assert diff.duplicate_rows_after == 0
    assert after_profile.quality_score >= before_profile.quality_score
    assert list(cleaned_df.columns) == ["id", "score", "city"]


def test_trim_whitespace_preserves_missing_values() -> None:
    df = pd.DataFrame({"city": [" NYC ", None, "LA"]})
    before = profile_dataframe(df, dataset_id="ds-trim", filename="trim.csv")
    cleaned, _, diff = run_cleaning_pipeline(
        source_df=df,
        operations=[CleaningOperation(operation_type="trim_whitespace", columns=["city"])],
        dataset_id="ds-trim",
        filename="trim.csv",
        before_profile=before,
        next_version=1,
    )

    assert cleaned["city"].iloc[0] == "NYC"
    assert pd.isna(cleaned["city"].iloc[1])
    assert diff.cells_changed == 1


def test_convert_dtype_rejects_silent_data_loss() -> None:
    df = pd.DataFrame({"price": ["10", "25", "not-a-number"]})
    before = profile_dataframe(df, dataset_id="ds-err", filename="err.csv")

    with pytest.raises(CleaningValidationError) as exc_info:
        run_cleaning_pipeline(
            source_df=df,
            operations=[
                CleaningOperation(
                    operation_type="convert_dtype", columns=["price"], target_dtype="float"
                )
            ],
            dataset_id="ds-err",
            filename="err.csv",
            before_profile=before,
            next_version=1,
        )

    assert "without dropping data" in exc_info.value.message
    assert "not-a-number" in exc_info.value.message


def test_remove_columns_refuses_dropping_all_columns() -> None:
    df = pd.DataFrame({"only_col": [1, 2]})
    before = profile_dataframe(df, dataset_id="ds-cols", filename="cols.csv")

    with pytest.raises(CleaningValidationError) as exc_info:
        run_cleaning_pipeline(
            source_df=df,
            operations=[CleaningOperation(operation_type="remove_columns", columns=["only_col"])],
            dataset_id="ds-cols",
            filename="cols.csv",
            before_profile=before,
            next_version=1,
        )

    assert "at least one column must remain" in exc_info.value.message
