"""Regression tests: semicolon, tab and pipe CSVs (often with decimal commas) must upload and profile."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.type_inference import detect_delimiter

client = TestClient(app)

SEMICOLON_EU = (
    "date;region;amount;qty\n"
    "2026-01-01;North;1.234,56;3\n"
    "2026-01-02;South;980,00;5\n"
    "2026-01-03;East;12,5;1\n"
).encode()


def test_detect_delimiter_picks_the_consistent_candidate() -> None:
    assert detect_delimiter("a,b,c\n1,2,3\n") == ","
    assert detect_delimiter("a;b;c\n1,5;2;3\n") == ";"
    assert detect_delimiter("a\tb\n1\t2\n") == "\t"
    assert detect_delimiter("a|b\n1|2\n") == "|"
    # A single-column file has no delimiter to find; the comma is the safe default.
    assert detect_delimiter("name\nalice\n") == ","
    # Quoted commas inside a comma CSV must not make the semicolon win.
    assert detect_delimiter('name,note\nA,"x; y"\nB,"z; w"\n') == ","


def test_semicolon_csv_with_decimal_commas_uploads_and_profiles() -> None:
    response = client.post("/api/upload", files={"file": ("eu.csv", SEMICOLON_EU, "text/csv")})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["columns"] == ["date", "region", "amount", "qty"]
    assert body["preview_rows"][0]["amount"] == 1234.56
    assert body["preview_rows"][1]["amount"] == 980.0
    assert body["preview_rows"][0]["region"] == "North"

    profile = client.get(f"/api/datasets/{body['dataset_id']}/profile")
    assert profile.status_code == 200, profile.text
    amount = next(c for c in profile.json()["columns"] if c["name"] == "amount")
    assert amount["inferred_type"] == "numeric"


def test_tab_and_pipe_files_upload() -> None:
    for name, payload in (("t.csv", b"id\tname\n1\tA\n2\tB\n"), ("p.csv", b"id|name\n1|A\n2|B\n")):
        response = client.post("/api/upload", files={"file": (name, payload, "text/csv")})
        assert response.status_code == 200, response.text
        assert response.json()["columns"] == ["id", "name"]


def test_ambiguous_dot_thousands_stay_text_in_semicolon_files() -> None:
    response = client.post(
        "/api/upload", files={"file": ("eu.csv", b"item;units\nA;1.500\nB;2.250\n", "text/csv")}
    )
    assert response.status_code == 200, response.text
    assert response.json()["preview_rows"][0]["units"] == "1.500"


def test_comma_csv_numbers_are_unchanged() -> None:
    response = client.post("/api/upload", files={"file": ("us.csv", b"a,b\n1.5,2\n3.25,4\n", "text/csv")})
    assert response.status_code == 200, response.text
    assert response.json()["preview_rows"][0]["a"] == 1.5
