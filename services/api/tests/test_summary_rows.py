"""Total / Subtotal rows in Excel and PDF tables must not be counted as data."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.summary_rows import split_summary_rows
from tests.test_excel_upload import XLSX, _workbook_bytes

client = TestClient(app)


def test_grand_total_with_blank_category_is_removed() -> None:
    body = [["North", "100"], ["South", "200"], ["Total", "300"]]
    kept, removed = split_summary_rows(body)
    assert kept == [["North", "100"], ["South", "200"]]
    assert removed == [["Total", "300"]]


def test_subtotals_between_sections_are_removed_when_they_add_up() -> None:
    body = [
        ["A", "x", "10"],
        ["A", "y", "20"],
        ["Subtotal", None, "30"],
        ["B", "x", "5"],
        ["Subtotal", None, "5"],
        ["B", "z", "1"],
        ["Grand Total", None, "36"],
    ]
    kept, removed = split_summary_rows(body)
    assert [r[0] for r in kept] == ["A", "A", "B", "B"]
    assert len(removed) == 3


def test_a_real_record_whose_name_starts_with_total_is_kept() -> None:
    body = [["Total Gym", "Fitness", "120"], ["Rower", "Fitness", "80"]]
    kept, removed = split_summary_rows(body)
    assert kept == body and removed == []


def test_mid_table_total_that_does_not_add_up_is_kept() -> None:
    body = [["a", "1"], ["Total", "999"], ["b", "2"]]
    kept, removed = split_summary_rows(body)
    assert kept == body and removed == []


def test_excel_upload_leaves_out_the_total_row_and_says_so() -> None:
    workbook = _workbook_bytes(
        {
            "Revenue": [
                ["Q3 revenue"],
                [],
                ["Region", "Rep", "Revenue"],
                ["North", "Ann", 40000],
                ["South", "Bo", 47240],
                ["Grand Total", None, 87240],
            ]
        }
    )
    response = client.post("/api/upload/excel", files={"file": ("q3.xlsx", workbook, XLSX)})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["row_count"] == 2
    assert any("total" in note.lower() for note in body["notes"])

    auto = client.get(f"/api/datasets/{body['dataset_id']}/auto-clean")
    assert auto.status_code == 200, auto.text
