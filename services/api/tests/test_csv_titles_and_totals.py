"""CSV exports with a report title above the header, or a total row at the bottom.

Marketplace, bank and ERP exports often start with a title line and end with "Grand Total". Read
naively, the title becomes the only column (dropping every other column) and the total is counted
as one more record, doubling every sum.
"""

import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.summary_rows import split_summary_rows

client = TestClient(app)


def _upload(name: str, body: bytes, **form: str) -> dict:
    resp = client.post("/api/upload", files={"file": (name, body, "text/csv")}, data=form)
    assert resp.status_code == 200, resp.text
    return resp.json()


ORDERS = (
    "\ufeffMarketplace Seller Report - Orders 01-Nov-2026 to 30-Nov-2026\n"
    "\n"
    "Order ID,Order Date,Customer,Amount (INR),Status\n"
    'OD1,2026-11-02,Rohan Iyer,"1,098.00",Delivered\n'
    'OD2,3 Nov 2026,Neha Kapoor,"(1,947.00)",RTO\n'
    "OD3,2026-11-04,Asha Mehta,649.00,Delivered\n"
    "\n"
    ',,Grand Total,"1,02,345.00",\n'
).encode("utf-8")


def test_title_line_above_the_header_is_skipped() -> None:
    body = _upload("orders.csv", ORDERS)
    assert body["columns"] == ["Order ID", "Order Date", "Customer", "Amount (INR)", "Status"]
    # One title line and one blank line were skipped; only the title is worth mentioning.
    assert "Skipped 1 title line above the column names." in body["notes"]


def test_grand_total_row_is_left_out_of_a_csv() -> None:
    body = _upload("orders.csv", ORDERS)
    assert body["row_count"] == 3
    assert [row["Order ID"] for row in body["preview_rows"]] == ["OD1", "OD2", "OD3"]
    assert any("total" in note.lower() for note in body["notes"])


def test_total_rows_stay_when_the_user_chose_to_keep_them() -> None:
    """The import review lets people keep a row that looks like a total; the reader must not overrule it."""
    body = _upload("orders.csv", ORDERS, keep_total_rows="true")
    assert body["row_count"] == 4
    assert body["preview_rows"][3]["Customer"] == "Grand Total"
    # Titles are still skipped, and nothing claims a total was left out.
    assert body["notes"] == ["Skipped 1 title line above the column names."]


GERMAN = (
    "Lieferantenpreisliste Dezember 2026\n"
    "Artikelnr;Bezeichnung;Menge;Einzelpreis\n"
    "00451;Schraube M6;1.200;0,045\n"
    "00452;Mutter M6;1.200;0,030\n"
    "01007;Winkel 90°;150;2,350\n"
    ";Summe;;6.106,05\n"
).encode("utf-8")


def test_semicolon_file_with_a_title_and_a_german_total() -> None:
    body = _upload("preise.csv", GERMAN)
    assert body["columns"] == ["Artikelnr", "Bezeichnung", "Menge", "Einzelpreis"]
    assert body["row_count"] == 3
    assert body["preview_rows"][2]["Einzelpreis"] == 2.35


@pytest.mark.parametrize("title", ["", "Preisliste Dezember 2026\n"])
def test_two_column_german_file_is_not_split_at_the_decimal_commas(title: str) -> None:
    """Every "12,50" also splits into two parts at the comma, which must not hide the real header."""
    body = _upload("preise.csv", f"{title}Artikel;Preis\nStuhl;12,50\nTisch;99,00\n".encode())
    assert body["columns"] == ["Artikel", "Preis"]
    assert [row["Preis"] for row in body["preview_rows"]] == [12.5, 99.0]


def test_an_ordinary_csv_is_read_exactly_as_before() -> None:
    plain = b"name,score\nTotal Gym,5\nAda,7\n2024,3\n"
    body = _upload("plain.csv", plain)
    assert body["columns"] == ["name", "score"]
    assert body["row_count"] == 3  # a product called "Total Gym" with real data stays
    assert body["notes"] == []


def test_statement_summary_row_counts_as_a_total() -> None:
    body = [
        ["01/11/26", "ELECTRICITY", "1,307.25", None],
        ["02/11/26", "SALARY", None, "1,85,000.00"],
        ["03/11/26", "RENT", "32,000.00", None],
        [None, "STATEMENT SUMMARY", "33,307.25", "1,85,000.00"],
    ]
    kept, removed = split_summary_rows(body)
    assert len(kept) == 3
    assert removed == [body[3]]


@pytest.mark.parametrize("keep_total_rows", ["false", "true"])
def test_exported_script_reads_titles_and_totals_like_the_app(tmp_path: Path, keep_total_rows: str) -> None:
    dataset_id = _upload("orders.csv", ORDERS, keep_total_rows=keep_total_rows)["dataset_id"]
    applied = client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "trim_whitespace", "columns": []}]},
    )
    assert applied.status_code == 200, applied.text
    app_output = client.get(f"/api/datasets/{dataset_id}/export").content
    script = client.get(f"/api/datasets/{dataset_id}/recipe").json()["python_script"]
    # The script runs on the person's own machine, where DataPilot's code is not installed.
    assert "from app." not in script and "import app" not in script

    source = tmp_path / "orders.csv"
    source.write_bytes(ORDERS)
    script_path = tmp_path / "recipe.py"
    script_path.write_text(script, encoding="utf-8")
    output = tmp_path / "out.csv"
    result = subprocess.run(
        [sys.executable, "-I", str(script_path), str(source), str(output)],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert output.read_bytes() == app_output
    assert (b"Grand Total" in app_output) == (keep_total_rows == "true")


def test_notes_stay_with_the_dataset_for_the_workspace_page() -> None:
    """The workspace reads the dataset's state, so the notes must be kept there, not only in the upload reply."""
    dataset_id = _upload("orders.csv", ORDERS)["dataset_id"]
    state = client.get(f"/api/datasets/{dataset_id}").json()
    assert "Skipped 1 title line above the column names." in state["notes"]
    assert any("total" in note.lower() for note in state["notes"])
