""""Apply all safe fixes" must never change what the data means.

Each test reproduces a failure found by using the app with real-looking files: a bank
statement, a marketplace order export, a survey and a German supplier price list.
"""

import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store
from app.services.profiler import profile_dataframe

client = TestClient(app)


def _upload(name: str, body: bytes) -> str:
    resp = client.post("/api/upload", files={"file": (name, body, "text/csv")})
    assert resp.status_code == 200, resp.text
    return resp.json()["dataset_id"]


def _auto_clean_csv(dataset_id: str) -> pd.DataFrame:
    import io

    export = client.get(f"/api/datasets/{dataset_id}/auto-clean/export")
    assert export.status_code == 200
    return pd.read_csv(io.StringIO(export.text), dtype=str, keep_default_na=False)


BANK = (
    b"Date,Narration,Withdrawal,Deposit\n"
    b"01/11/26,ELECTRICITY BILL,1307.25,\n"
    b"02/11/26,SALARY NOV,,185000.00\n"
    b"03/11/26,RENT,32000.00,\n"
    b"04/11/26,UPI CR FRIEND,,5449.19\n"
    b"05/11/26,SWIGGY,4216.16,\n"
)


def test_one_click_never_fills_blank_money_cells() -> None:
    """A blank Deposit means 'no deposit', not 'a typical deposit'."""
    get_dataset_store().clear()
    cleaned = _auto_clean_csv(_upload("statement.csv", BANK))
    assert cleaned["Deposit"].tolist() == ["", "185000.0", "", "5449.19", ""]
    assert cleaned["Withdrawal"].tolist() == ["1307.25", "", "32000.0", "", "4216.16"]


SURVEY = (
    b"Email,Gender,Rating,Comment\n"
    b"a@u.edu,Female,4,Library hours are too short\n"
    b"b@u.edu,Male,,\n"
    b"c@u.edu,,5,Too many assignments\n"
    b"d@u.edu,Female,3,Too many assignments\n"
    b"e@u.edu,Male,4,\n"
)


def test_one_click_never_invents_answers_or_categories() -> None:
    """Blank survey answers, categories and comments stay blank instead of copying other rows."""
    get_dataset_store().clear()
    cleaned = _auto_clean_csv(_upload("survey.csv", SURVEY))
    assert cleaned.loc[1, "Rating"] == ""
    assert cleaned.loc[2, "Gender"] == ""
    assert cleaned.loc[1, "Comment"] == ""
    assert cleaned.loc[4, "Comment"] == ""


def test_fill_suggestions_are_still_offered_but_not_one_click() -> None:
    """The person can still choose to fill blanks; it just isn't done for them."""
    df = pd.DataFrame({"Rating": [4.0, None, 5.0, 3.0], "Gender": ["F", "M", None, "F"]})
    profile = profile_dataframe(df, dataset_id="d", filename="f.csv")
    fills = [r for r in profile.recommendations if r.operation_type.startswith("fill_missing")]
    assert {r.column for r in fills} == {"Rating", "Gender"}
    assert all(r.auto_apply is False for r in fills)


GERMAN = (
    "Artikelnr;Bezeichnung;Menge;Einzelpreis\n"
    "00451;Schraube M6;1.200;0,045\n"
    "00452;Mutter M6;1.200;0,030\n"
    "01007;Winkel 90°;150;2,350\n"
    "02210;Dübel 8mm;800;0,070\n"
).encode("utf-8")


def test_dot_thousands_quantities_are_not_turned_into_decimals() -> None:
    """In a German file '1.200' is one thousand two hundred: never 1.2."""
    get_dataset_store().clear()
    dataset_id = _upload("lieferant.csv", GERMAN)
    profile = client.get(f"/api/datasets/{dataset_id}/profile").json()
    assert not [
        r for r in profile["recommendations"] if r["operation_type"] == "convert_dtype" and r["column"] == "Menge"
    ]
    cleaned = _auto_clean_csv(dataset_id)
    assert cleaned["Menge"].tolist()[:2] == ["1.200", "1.200"]


def test_refunds_are_not_offered_as_spelling_variants_of_sales() -> None:
    """'(649.00)' is a refund of '649.00', not a different spelling of it."""
    df = pd.DataFrame(
        {"Amount": ["649.00"] * 5 + ["(649.00)", "Rs. 299.00", "299.00", "-299.00", "Pro Plan", "Pro plan."]}
    )
    profile = profile_dataframe(df, dataset_id="d", filename="f.csv")
    clusters = profile.columns[0].text_clusters
    grouped = [{v.value for v in c.variants} for c in clusters]
    for group in grouped:
        assert not ({"649.00", "(649.00)"} <= group)
        assert not ({"299.00", "-299.00"} <= group)
