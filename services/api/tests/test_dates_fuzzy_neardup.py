"""Date standardization, near-identical spelling suggestions and near-duplicate row review."""

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.exceptions import CleaningValidationError
from app.main import app
from app.schemas.cleaning import CleaningOperation
from app.services import recipe_runtime as runtime
from app.services.cleaner import run_cleaning_pipeline
from app.services.profiler import profile_dataframe

client = TestClient(app)


def _profile(df: pd.DataFrame):
    return profile_dataframe(df, dataset_id="t", filename="t.csv")


def _column(report, name: str):
    return next(c for c in report.columns if c.name == name)


def _run(df: pd.DataFrame, ops: list[CleaningOperation]) -> pd.DataFrame:
    before = _profile(df)
    cleaned, _, _ = run_cleaning_pipeline(df, ops, "t", "t.csv", before, 1)
    return cleaned


# ---------------------------------------------------------------------------------------------
# Dates: runtime
# ---------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "order", "expected"),
    [
        ("01/20/2026", "MDY", "2026-01-20"),
        ("20/01/2026", "DMY", "2026-01-20"),
        ("20.01.2026", "DMY", "2026-01-20"),
        ("Mar 19, 2026", "MDY", "2026-03-19"),
        ("March 19 2026", "DMY", "2026-03-19"),  # month names never depend on the order
        ("19 Mar 2026", "MDY", "2026-03-19"),
        ("19-Sept-2026", "MDY", "2026-09-19"),
        ("2026-1-5", "MDY", "2026-01-05"),
        ("2026/01/05", "MDY", "2026-01-05"),
        ("2024-02-29", "MDY", "2024-02-29"),  # leap day
        ("2026-02-30", "MDY", None),  # impossible
        ("2025-02-29", "MDY", None),  # not a leap year
        ("04/31/2026", "MDY", None),
        ("2026-01-20 10:30", "MDY", None),  # a time would be lost: never rewritten
        ("01/20/26", "MDY", None),  # two-digit year: century unknown
        ("Smarch 3, 2026", "MDY", None),
        ("hello", "MDY", None),
    ],
)
def test_standardize_date_text(text: str, order: str, expected: str | None) -> None:
    assert runtime.standardize_date_text(text, order) == expected


def test_standardize_dates_rewrites_real_dates_and_leaves_everything_else() -> None:
    series = pd.Series(
        ["01/20/2026", " Mar 19, 2026 ", "2026-02-30", None, "unknown", "12/25/2025"], name="d"
    )
    out = runtime.standardize_dates(series)
    assert out.tolist() == ["2026-01-20", "2026-03-19", "2026-02-30", None, "unknown", "2025-12-25"]
    assert out.name == "d"


def test_standardize_dates_reads_the_order_the_column_proves() -> None:
    # 25/03 can only be day-first, so 05/03 in the same column is 5 March.
    out = runtime.standardize_dates(pd.Series(["25/03/2026", "05/03/2026"]))
    assert out.tolist() == ["2026-03-25", "2026-03-05"]


def test_standardize_dates_refuses_to_guess_when_every_date_reads_both_ways() -> None:
    series = pd.Series(["05/03/2026", "04/02/2026"])
    with pytest.raises(ValueError, match="both ways"):
        runtime.standardize_dates(series, "auto")
    assert runtime.standardize_dates(series, "DMY").tolist() == ["2026-03-05", "2026-02-04"]
    assert runtime.standardize_dates(series, "MDY").tolist() == ["2026-05-03", "2026-04-02"]


def test_standardize_dates_refuses_a_column_that_mixes_orders() -> None:
    with pytest.raises(ValueError, match="mixes day-first"):
        runtime.standardize_dates(pd.Series(["25/03/2026", "03/25/2026"]), "auto")


# ---------------------------------------------------------------------------------------------
# Dates: profiler and auto-clean
# ---------------------------------------------------------------------------------------------


def _dates_frame(values: list[str | None]) -> pd.DataFrame:
    return pd.DataFrame({"row": list(range(len(values))), "when": values})


def test_unambiguous_mixed_formats_are_recommended_for_auto_clean() -> None:
    report = _profile(_dates_frame(["01/20/2026", "Mar 19, 2026", "2026-01-05", "12/25/2025"]))
    rec = next(r for r in report.recommendations if r.operation_type == "standardize_dates")
    assert rec.auto_apply is True
    assert rec.suggested_params == {"columns": ["when"], "date_order": "MDY"}
    assert any("not written as YYYY-MM-DD" in i for i in _column(report, "when").issues)


def test_named_and_iso_dates_need_no_order() -> None:
    report = _profile(_dates_frame(["Mar 19, 2026", "2026-01-05", "19 April 2026"]))
    rec = next(r for r in report.recommendations if r.operation_type == "standardize_dates")
    assert rec.suggested_params["date_order"] == "auto"


def test_column_already_in_iso_gets_no_recommendation() -> None:
    report = _profile(_dates_frame(["2026-01-20", "2026-03-19", "2025-12-25"]))
    assert not any(r.operation_type == "standardize_dates" for r in report.recommendations)


def test_impossible_dates_are_flagged_and_left_alone() -> None:
    report = _profile(_dates_frame(["2026-01-20", "2026-02-30", "01/05/2026", "Mar 3, 2026"]))
    issues = " ".join(_column(report, "when").issues)
    assert "impossible date" in issues and "2026-02-30" in issues
    assert any(f.column == "when" and f.value == "2026-02-30" for f in report.flagged_rows)


def test_all_ambiguous_dates_are_warned_about_without_a_guess() -> None:
    report = _profile(_dates_frame(["05/03/2026", "04/02/2026", "01/02/2026", "03/04/2026"]))
    assert not any(r.operation_type == "standardize_dates" for r in report.recommendations)
    assert any("read both ways" in i and "won't guess" in i for i in _column(report, "when").issues)


def test_partly_ambiguous_dates_are_offered_but_never_auto_applied() -> None:
    report = _profile(_dates_frame(["25/03/2026", "05/03/2026", "14/02/2026"]))
    rec = next(r for r in report.recommendations if r.operation_type == "standardize_dates")
    assert rec.auto_apply is False
    assert rec.suggested_params["date_order"] == "DMY"


def test_text_that_is_mostly_not_dates_is_not_a_date_column() -> None:
    report = _profile(_dates_frame(["2026-01-20", "call back", "n/a later", "pending", "done"]))
    assert not any(r.operation_type == "standardize_dates" for r in report.recommendations)


def test_cleaner_applies_standardize_dates_and_validates_input() -> None:
    df = _dates_frame(["01/20/2026", "Mar 19, 2026", None])
    cleaned = _run(df, [CleaningOperation(operation_type="standardize_dates", columns=["when"])])
    assert cleaned["when"].tolist() == ["2026-01-20", "2026-03-19", None]
    assert df["when"].tolist() == ["01/20/2026", "Mar 19, 2026", None]  # source untouched

    with pytest.raises(CleaningValidationError, match="not a text column"):
        _run(df, [CleaningOperation(operation_type="standardize_dates", columns=["row"])])
    ambiguous = _dates_frame(["05/03/2026", "04/02/2026"])
    with pytest.raises(CleaningValidationError, match="both ways"):
        _run(ambiguous, [CleaningOperation(operation_type="standardize_dates", columns=["when"])])


# ---------------------------------------------------------------------------------------------
# Near-identical spellings
# ---------------------------------------------------------------------------------------------


def _regions(values: list[str]) -> pd.DataFrame:
    return pd.DataFrame({"region": values, "n": list(range(len(values)))})


def test_near_identical_spellings_are_suggested_not_applied() -> None:
    values = ["North America"] * 5 + ["N. America", "North Amercia", "Europe", "Europe", "Asia"]
    report = _profile(_regions(values))
    clusters = _column(report, "region").text_clusters
    assert len(clusters) == 1
    assert {v.value for v in clusters[0].variants} == {"North America", "N. America", "North Amercia"}
    assert clusters[0].variants[0].value == "North America"  # most common first
    assert clusters[0].suggested_value == "North America"
    assert clusters[0].variants[0].count == 5
    # Suggestion only: no recommendation, so auto-clean can never merge them.
    assert not any(r.column == "region" for r in report.recommendations)


@pytest.mark.parametrize(
    "pair",
    [
        ["Group A", "Group B"],
        ["Plan 1", "Plan 2"],
        ["Iran", "Iraq"],
        ["Austria", "Australia"],
        ["Male", "Female"],
        ["Q1 2026", "Q2 2026"],
    ],
)
def test_distinct_categories_are_not_clustered(pair: list[str]) -> None:
    report = _profile(_regions(pair * 4))
    assert _column(report, "region").text_clusters == []


def test_case_only_variants_are_left_to_the_casing_fix() -> None:
    report = _profile(_regions(["USA", "usa", "USA", "UK"] * 2))
    assert _column(report, "region").text_clusters == []


def test_person_names_are_never_clustered() -> None:
    df = pd.DataFrame({"customer_name": ["Jon Smith", "John Smith", "Jon Smith", "Ann Lee"]})
    assert _column(_profile(df), "customer_name").text_clusters == []


def test_merge_text_values_replaces_only_the_chosen_spellings() -> None:
    df = _regions(["North America", "N. America", "North Amercia", "Europe", None])
    op = CleaningOperation(
        operation_type="merge_text_values",
        columns=["region"],
        value_map={"N. America": "North America", "North Amercia": "North America"},
    )
    cleaned = _run(df, [op])
    assert cleaned["region"].tolist() == ["North America"] * 3 + ["Europe", None]


def test_merge_text_values_requires_a_mapping() -> None:
    with pytest.raises(ValidationError):
        CleaningOperation(operation_type="merge_text_values", columns=["region"])
    with pytest.raises(ValidationError):
        CleaningOperation(operation_type="merge_text_values", columns=["region"], value_map={"a": "a"})


# ---------------------------------------------------------------------------------------------
# Near-duplicate rows
# ---------------------------------------------------------------------------------------------


def test_rows_sharing_a_key_but_differing_elsewhere_are_listed_for_review() -> None:
    df = pd.DataFrame(
        {
            "order_id": [f"A{i}" for i in range(1, 11)] + ["A3"],
            "email": [f"u{i}@x.com" for i in range(11)],
            "amount": list(range(11)),
        }
    )
    report = _profile(df)
    assert report.near_duplicate_group_count == 1
    group = report.near_duplicate_groups[0]
    assert group.key_column == "order_id" and group.key_value == "A3"
    assert group.row_numbers == [3, 11]
    assert group.differing_columns == ["email", "amount"]
    # Review only: never a removal suggestion, and auto-clean keeps every row.
    assert not any(r.operation_type == "remove_duplicates" for r in report.recommendations)


def test_email_keys_match_ignoring_case_and_spaces() -> None:
    df = pd.DataFrame(
        {"email": [f"u{i}@x.com" for i in range(10)] + [" U4@X.com"], "plan": ["a"] * 10 + ["b"]}
    )
    report = _profile(df)
    assert report.near_duplicate_group_count == 1
    assert report.near_duplicate_groups[0].row_numbers == [5, 11]


def test_exact_duplicates_and_repeating_foreign_keys_are_not_near_duplicates() -> None:
    exact = pd.DataFrame({"order_id": ["A1", "A2", "A2", "A3"], "amount": [1, 2, 2, 3]})
    assert _profile(exact).near_duplicate_group_count == 0
    orders = pd.DataFrame({"customer_id": [1, 1, 2, 2, 3, 3, 4, 5], "amount": range(8)})
    assert _profile(orders).near_duplicate_group_count == 0


# ---------------------------------------------------------------------------------------------
# End to end through the API
# ---------------------------------------------------------------------------------------------

API_CSV = (
    "order_id,region,ordered\n"
    "A1,North America,01/20/2026\n"
    "A2,North America,Mar 19 2026\n"
    "A3,N. America,2026-02-30\n"
    "A3,North Amercia,12/25/2025\n"
    "A5,Europe,02/14/2026\n"
    "A6,Europe,03/15/2026\n"
    "A7,Asia,04/16/2026\n"
    "A8,Asia,05/17/2026\n"
    "A9,Asia,06/18/2026\n"
    "A10,Europe,07/19/2026\n"
    "A11,Asia,08/20/2026\n"
).encode("utf-8")


def test_api_profile_exposes_suggestions_and_auto_clean_stays_conservative() -> None:
    upload = client.post("/api/upload", files={"file": ("orders.csv", API_CSV, "text/csv")})
    assert upload.status_code == 200, upload.text
    dataset_id = upload.json()["dataset_id"]

    state = client.get(f"/api/datasets/{dataset_id}").json()
    profile = state["profile"]
    region = next(c for c in profile["columns"] if c["name"] == "region")
    assert region["text_clusters"][0]["suggested_value"] == "North America"
    assert profile["near_duplicate_group_count"] == 1
    assert any(r["operation_type"] == "standardize_dates" for r in profile["recommendations"])

    applied = client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={
            "operations": [
                {"operation_type": "standardize_dates", "columns": ["ordered"], "date_order": "MDY"},
                {
                    "operation_type": "merge_text_values",
                    "columns": ["region"],
                    "value_map": {"N. America": "North America", "North Amercia": "North America"},
                },
            ]
        },
    )
    assert applied.status_code == 200, applied.text
    rows = client.get(f"/api/datasets/{dataset_id}/export").text.splitlines()
    assert rows[1] == "A1,North America,2026-01-20"
    assert rows[3] == "A3,North America,2026-02-30"  # impossible date left as written
    assert len(rows) == 12  # the near-duplicate A3 rows are both kept
