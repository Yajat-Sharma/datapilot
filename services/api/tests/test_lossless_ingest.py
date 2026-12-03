"""Regression tests: uploading and exporting a CSV must never silently change client data."""

import io

import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.type_inference import infer_column

client = TestClient(app)


def _upload(body: bytes, name: str = "data.csv") -> str:
    response = client.post("/api/upload", files={"file": (name, body, "text/csv")})
    assert response.status_code == 200, response.text
    return response.json()["dataset_id"]


def _export(dataset_id: str) -> pd.DataFrame:
    text = client.get(f"/api/datasets/{dataset_id}/export").text
    return pd.read_csv(io.StringIO(text), dtype=str, keep_default_na=False)


def test_utf8_character_split_at_64kb_boundary_is_not_garbled() -> None:
    # 'é' is two bytes; place it so the first sniffing window would cut it in half.
    body = b"name\n" + b"a" * 65530 + "é".encode() + "\ncafé\n".encode()
    dataset_id = _upload(body)
    exported = _export(dataset_id)
    assert exported["name"].iloc[1] == "café"
    assert exported["name"].iloc[0].endswith("aé")


def test_leading_zero_codes_survive_round_trip() -> None:
    dataset_id = _upload(b"zip,sku,qty\n00501,007,1\n02134,010,2\n")
    preview = client.get(f"/api/datasets/{dataset_id}").json()["preview_rows"]
    assert preview[0]["zip"] == "00501"
    assert preview[1]["sku"] == "010"
    assert preview[0]["qty"] == 1
    exported = _export(dataset_id)
    assert exported["zip"].tolist() == ["00501", "02134"]
    assert exported["sku"].tolist() == ["007", "010"]


def test_literal_na_text_is_kept_in_text_columns_but_missing_in_numeric_columns() -> None:
    dataset_id = _upload(b"country,score\nNA,10\nUS,NA\nNone,30\n")
    preview = client.get(f"/api/datasets/{dataset_id}").json()["preview_rows"]
    assert [row["country"] for row in preview] == ["NA", "US", "None"]
    assert [row["score"] for row in preview] == [10, None, 30]


def test_integers_beyond_int64_stay_exact_text() -> None:
    dataset_id = _upload(b"id\n12345678901234567890\n2\n")
    exported = _export(dataset_id)
    assert exported["id"].tolist() == ["12345678901234567890", "2"]


def test_zip_codes_do_not_get_a_convert_to_integer_recommendation() -> None:
    dataset_id = _upload(b"zip\n00501\n02134\n10001\n")
    profile = client.get(f"/api/datasets/{dataset_id}/profile").json()
    assert not any(r["operation_type"] == "convert_dtype" for r in profile["recommendations"])


def test_partially_numeric_column_gets_no_failing_conversion_recommendation() -> None:
    rows = "\n".join([str(i) for i in range(1, 40)] + ["oops"])
    dataset_id = _upload(("v\n" + rows + "\n").encode())
    profile = client.get(f"/api/datasets/{dataset_id}/profile").json()
    assert not any(r["operation_type"] == "convert_dtype" for r in profile["recommendations"])


def test_infer_column_types() -> None:
    assert str(infer_column(pd.Series(["1", "2", None], dtype=object)).dtype) == "Int64"
    assert str(infer_column(pd.Series(["1", "2"], dtype=object)).dtype) == "int64"
    assert str(infer_column(pd.Series(["1.5", " 2 "], dtype=object)).dtype) == "float64"
    assert str(infer_column(pd.Series(["true", "FALSE"], dtype=object)).dtype) == "bool"
    assert str(infer_column(pd.Series(["true", "n/a"], dtype=object)).dtype) == "boolean"
    assert infer_column(pd.Series(["1", "x"], dtype=object)).tolist() == ["1", "x"]
    assert infer_column(pd.Series(["007", "8"], dtype=object)).tolist() == ["007", "8"]
