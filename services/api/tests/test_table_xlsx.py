"""Excel (.xlsx) downloads of cleaned data: typed values, no live formulas, and the DataPilot logo."""

import io
import zipfile

import numpy as np
import openpyxl
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.brand_logo import datapilot_logo_png
from app.services.dataset_store import get_dataset_store
from app.services.table_xlsx import ABOUT_SHEET, DATA_SHEET, dataframe_to_xlsx

client = TestClient(app)

CSV = (
    b"id,department,salary,note\n"
    b"1, Engineering ,100000,=SUM(A1:A9)\n"
    b"1, Engineering ,100000,=SUM(A1:A9)\n"
    b"2,Sales,,\xe2\x82\xb9 500 \xd0\x9c\xd0\xbe\xd1\x81\xd0\xba\xd0\xb2\xd0\xb0\n"
    b"3, Marketing,85000,ok\n"
)
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _logo_images(xlsx: bytes) -> list[bytes]:
    with zipfile.ZipFile(io.BytesIO(xlsx)) as archive:
        return [archive.read(name) for name in archive.namelist() if name.startswith("xl/media/")]


def test_logo_is_on_the_data_sheet_and_the_about_sheet() -> None:
    xlsx = dataframe_to_xlsx(pd.DataFrame({"a": [1, 2]}), "sales.csv - cleaned")

    images = _logo_images(xlsx)
    assert len(images) == 2
    assert all(image == datapilot_logo_png(128) for image in images)

    wb = openpyxl.load_workbook(io.BytesIO(xlsx))
    assert wb.sheetnames == [DATA_SHEET, ABOUT_SHEET]
    assert len(wb[DATA_SHEET]._images) == 1
    assert len(wb[ABOUT_SHEET]._images) == 1
    about_text = [c for row in wb[ABOUT_SHEET].iter_rows(values_only=True) for c in row if c]
    assert "Made with DataPilot" in about_text
    assert "sales.csv - cleaned" in about_text


def test_data_starts_at_a1_with_typed_values_and_no_formulas() -> None:
    df = pd.DataFrame(
        {
            "name": ['=HYPERLINK("http://x")', "Москва ₹", None],
            "amount": [1.5, np.nan, 3.0],
            "count": pd.array([1, None, 12345678901234567], dtype="Int64"),
            "when": pd.to_datetime(["2024-01-02", None, "2024-03-04"]),
            "code": ["007", "bad\x01char", "x"],
        }
    )
    wb = openpyxl.load_workbook(io.BytesIO(dataframe_to_xlsx(df, "t")))
    ws = wb[DATA_SHEET]
    rows = list(ws.iter_rows(values_only=True))

    assert rows[0] == ("name", "amount", "count", "when", "code")
    assert ws.freeze_panes == "A2"
    assert rows[1][0] == '=HYPERLINK("http://x")'
    assert ws["A2"].data_type == "s"  # stored as text, never as a live formula
    assert rows[2][0] == "Москва ₹"
    assert rows[1][1] == 1.5 and rows[2][1] is None
    assert rows[1][2] == 1
    assert rows[3][2] == "12345678901234567"  # too long for Excel's 15 digits: kept exact as text
    assert rows[1][3].year == 2024 and rows[2][3] is None
    assert rows[1][4] == "007"  # leading zeros kept
    assert rows[2][4] == "badchar"  # control characters are not allowed in .xlsx

    # Re-imports as a plain table: the logo is not in any cell.
    back = pd.read_excel(io.BytesIO(dataframe_to_xlsx(df, "t")), sheet_name=DATA_SHEET)
    assert list(back.columns) == list(df.columns)
    assert len(back) == 3


def test_empty_frame_makes_a_valid_workbook() -> None:
    wb = openpyxl.load_workbook(io.BytesIO(dataframe_to_xlsx(pd.DataFrame(), "t")))
    assert wb.sheetnames == [DATA_SHEET, ABOUT_SHEET]


def _upload(name: str = "staff.csv") -> str:
    resp = client.post("/api/upload", files={"file": (name, CSV, "text/csv")})
    assert resp.status_code == 200
    return resp.json()["dataset_id"]


def test_auto_clean_downloads_as_xlsx_with_logo() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()

    resp = client.get(f"/api/datasets/{dataset_id}/auto-clean/export?format=xlsx")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == XLSX_MEDIA_TYPE
    assert 'filename="staff_cleaned.xlsx"' in resp.headers["content-disposition"]
    assert _logo_images(resp.content)

    df = pd.read_excel(io.BytesIO(resp.content), sheet_name=DATA_SHEET)
    assert len(df) == 3  # the repeated row is gone
    assert "=SUM(A1:A9)" in df["note"].tolist()  # text kept as typed, not escaped with "'"
    assert any("₹ 500 Москва" == v for v in df["note"].tolist())


def test_dataset_version_downloads_as_xlsx() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()

    resp = client.get(f"/api/datasets/{dataset_id}/export?version=0&format=xlsx")
    assert resp.status_code == 200
    assert 'filename="staff_v0_cleaned.xlsx"' in resp.headers["content-disposition"]
    assert len(pd.read_excel(io.BytesIO(resp.content), sheet_name=DATA_SHEET)) == 4


def test_csv_download_never_carries_branding() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()

    text = client.get(f"/api/datasets/{dataset_id}/auto-clean/export").text
    assert "DataPilot" not in text
    assert text.splitlines()[0] == "id,department,salary,note"


def test_excel_uploads_report_xlsx_as_their_source_format() -> None:
    get_dataset_store().clear()
    buffer = io.BytesIO()
    pd.DataFrame({"a": [1, 2], "b": ["x", "y"]}).to_excel(buffer, index=False)
    upload = client.post(
        "/api/upload/excel",
        files={"file": ("book.xlsx", buffer.getvalue(), XLSX_MEDIA_TYPE)},
    )
    assert upload.status_code == 200
    body = client.get(f"/api/datasets/{upload.json()['dataset_id']}/auto-clean").json()
    assert body["source_format"] == "xlsx"
