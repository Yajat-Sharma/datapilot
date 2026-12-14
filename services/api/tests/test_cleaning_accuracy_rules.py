"""Profiler rules: no copying values into identifier/contact columns; formatted numbers get converted."""

import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.profiler import profile_dataframe

client = TestClient(app)


def _recs(df: pd.DataFrame) -> dict[str, list[str]]:
    report = profile_dataframe(df, dataset_id="t", filename="t.csv")
    out: dict[str, list[str]] = {}
    for rec in report.recommendations:
        out.setdefault(rec.column or "", []).append(rec.operation_type)
    return out


def test_missing_emails_ids_and_zip_codes_are_not_mode_filled() -> None:
    df = pd.DataFrame(
        {
            "customer_email": ["a@x.com", "a@x.com", None, "b@y.com"],
            "zip_code": ["00501", "00501", None, "10001"],
            "customerId": [1, 2, None, 4],
            "plan": ["Pro", "Pro", None, "Free"],
        }
    )
    recs = _recs(df)
    assert "customer_email" not in recs
    assert "zip_code" not in recs
    assert "customerId" not in recs
    assert recs["plan"] == ["fill_missing_categorical"]

    report = profile_dataframe(df, dataset_id="t", filename="t.csv")
    email = next(c for c in report.columns if c.name == "customer_email")
    assert any("left as they are" in issue for issue in email.issues)


def test_currency_percent_and_accounting_text_gets_a_convert_recommendation() -> None:
    df = pd.DataFrame(
        {
            "price": ["$1,200.00", "$2400", "--", "(450.00)"],
            "rate": ["42.5%", "10%", "7%", "1.5%"],
            "eu": ["€980,00", "€1.234,56", "€5,10", "€0,99"],
        }
    )
    recs = _recs(df)
    assert recs["price"] == ["convert_dtype"]
    assert recs["rate"] == ["convert_dtype"]
    assert recs["eu"] == ["convert_dtype"]
    report = profile_dataframe(df, dataset_id="t", filename="t.csv")
    assert report.quality_score < 100.0


def test_mostly_numeric_column_with_stray_words_is_flagged_not_converted() -> None:
    df = pd.DataFrame({"amount": ["10", "20", "30", "40", "pending", "50"]})
    report = profile_dataframe(df, dataset_id="t", filename="t.csv")
    amount = report.columns[0]
    assert any("aren't numbers" in issue for issue in amount.issues)
    assert "amount" not in _recs(df)


def test_auto_clean_turns_currency_text_into_numbers() -> None:
    body = b'item,price\nA,"$1,200.00"\nB,$35\nC,(4.50)\nD,N/A\n'
    upload = client.post("/api/upload", files={"file": ("p.csv", body, "text/csv")})
    assert upload.status_code == 200, upload.text
    dataset_id = upload.json()["dataset_id"]
    auto = client.get(f"/api/datasets/{dataset_id}/auto-clean")
    assert auto.status_code == 200, auto.text
    exported = client.get(f"/api/datasets/{dataset_id}/auto-clean/export")
    assert exported.status_code == 200, exported.text
    lines = exported.text.strip().splitlines()
    assert lines[1].endswith(",1200.0") and lines[3].endswith(",-4.5")
