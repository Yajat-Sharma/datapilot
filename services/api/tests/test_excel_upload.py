"""Excel (.xlsx) uploads: sheet listing, header detection and lossless values."""

import datetime as dt
import io

from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.main import app
from app.services.excel_processor import cell_to_text, find_header_row

client = TestClient(app)
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _workbook_bytes(sheets: dict[str, list[list[object]]], hidden: tuple[str, ...] = ()) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for row in rows:
            ws.append(row)
        if name in hidden:
            ws.sheet_state = "hidden"
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _upload(body: bytes, sheet: str | None = None, name: str = "report.xlsx"):
    data = {"sheet": sheet} if sheet is not None else {}
    return client.post("/api/upload/excel", files={"file": (name, body, XLSX)}, data=data)


def test_title_rows_above_the_table_are_skipped() -> None:
    body = _workbook_bytes(
        {
            "Sales": [
                ["Q3 sales report"],
                ["Exported 2026-10-01"],
                [],
                ["Region", "Plan", "Revenue"],
                ["North", "Pro", 1440],
                ["South", "Starter", 250.5],
            ]
        }
    )
    response = _upload(body)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["columns"] == ["Region", "Plan", "Revenue"]
    assert data["row_count"] == 2
    assert data["sheet_name"] == "Sales"
    assert data["preview_rows"][0] == {"Region": "North", "Plan": "Pro", "Revenue": 1440.0}
    assert data["preview_rows"][1]["Revenue"] == 250.5


def test_values_are_kept_losslessly() -> None:
    body = _workbook_bytes(
        {
            "Data": [
                ["zip", "qty", "ordered", "active", "note"],
                ["00501", 3, dt.datetime(2026, 10, 1), True, "  spaced  "],
                ["02134", 12, dt.datetime(2026, 10, 2, 14, 30), False, None],
            ]
        }
    )
    response = _upload(body)
    assert response.status_code == 200, response.text
    rows = response.json()["preview_rows"]
    assert rows[0]["zip"] == "00501"  # leading zero kept as text
    assert rows[0]["qty"] == 3 and isinstance(rows[0]["qty"], int)
    assert rows[0]["ordered"] == "2026-10-01"
    assert rows[1]["ordered"] == "2026-10-02 14:30:00"
    assert rows[0]["active"] is True
    assert rows[0]["note"] == "  spaced  "
    assert rows[1]["note"] is None


def test_blank_and_duplicate_headers_get_unique_names() -> None:
    body = _workbook_bytes({"S": [["id", None, "id"], [1, "a", 2]]})
    response = _upload(body)
    assert response.status_code == 200, response.text
    assert response.json()["columns"] == ["id", "Column 2", "id (2)"]


def test_sheet_list_skips_hidden_sheets_and_defaults_to_largest() -> None:
    body = _workbook_bytes(
        {
            "Cover": [["Monthly pack"]],
            "Orders": [["id", "amount"], *[[i, i * 10] for i in range(50)]],
            "Secret": [["x"], [1]],
        },
        hidden=("Secret",),
    )
    response = client.post("/api/upload/excel/sheets", files={"file": ("pack.xlsx", body, XLSX)})
    assert response.status_code == 200, response.text
    data = response.json()
    assert [s["name"] for s in data["sheets"]] == ["Cover", "Orders"]
    assert data["default_sheet"] == "Orders"


def test_chosen_sheet_is_used() -> None:
    body = _workbook_bytes({"A": [["x"], [1]], "B": [["y", "z"], [2, 3]]})
    response = _upload(body, sheet="B")
    assert response.status_code == 200, response.text
    assert response.json()["columns"] == ["y", "z"]


def test_unknown_or_empty_sheet_is_rejected() -> None:
    body = _workbook_bytes({"A": [["x"], [1]], "Empty": []})
    assert _upload(body, sheet="Nope").status_code == 400
    response = _upload(body, sheet="Empty")
    assert response.status_code == 400
    assert "empty" in response.json()["detail"].lower()


def test_non_xlsx_files_are_rejected_with_clear_messages() -> None:
    legacy = client.post(
        "/api/upload/excel", files={"file": ("old.xls", b"\xd0\xcf\x11\xe0", "application/vnd.ms-excel")}
    )
    assert legacy.status_code == 400
    assert ".xlsx" in legacy.json()["detail"]

    fake = client.post("/api/upload/excel", files={"file": ("fake.xlsx", b"id,name\n1,a\n", XLSX)})
    assert fake.status_code == 400

    broken = client.post("/api/upload/excel", files={"file": ("broken.xlsx", b"PK\x03\x04garbage", XLSX)})
    assert broken.status_code == 400


def test_cell_to_text_matches_csv_text() -> None:
    assert cell_to_text(None) == ""
    assert cell_to_text(5.0) == "5"
    assert cell_to_text(0.1) == "0.1"
    assert cell_to_text(dt.date(2026, 1, 2)) == "2026-01-02"


def test_header_detection_falls_back_to_first_row_for_numeric_tables() -> None:
    rows = [["1", "2", "3"], ["4", "5", "6"]]
    assert find_header_row(rows) == 0
