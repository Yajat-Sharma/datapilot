"""One-click cleaning: every suggested fix applied to the original, separate from custom cleaning."""

import io

import pdfplumber
from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store

client = TestClient(app)

CSV = (
    b"id,department,salary,active\n"
    b"1, Engineering ,100000,true\n"
    b"1, Engineering ,100000,true\n"
    b"2,Sales,,false\n"
    b"3, Marketing,85000,true\n"
    b"4,,90000,true\n"
)


def _upload(name: str = "employees.csv") -> str:
    resp = client.post("/api/upload", files={"file": (name, CSV, "text/csv")})
    assert resp.status_code == 200
    return resp.json()["dataset_id"]


def test_auto_clean_fixes_everything_without_touching_versions() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()

    resp = client.get(f"/api/datasets/{dataset_id}/auto-clean")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_format"] == "csv"
    assert body["quality_score_after"] > body["quality_score_before"]
    assert body["diff"]["rows_removed"] == 1
    # Blank salary and department are left blank: one click never invents a value.
    assert body["diff"]["missing_cells_after"] == 2
    assert body["fixes"]
    assert not any("Fill" in fix or "Filled" in fix for fix in body["fixes"])

    # The one-click file is not a snapshot: custom cleaning still starts from the untouched original.
    state = client.get(f"/api/datasets/{dataset_id}").json()
    assert state["current_version"] == 0

    export = client.get(f"/api/datasets/{dataset_id}/auto-clean/export")
    assert export.status_code == 200
    assert "employees_cleaned.csv" in export.headers["content-disposition"]
    lines = export.text.strip().splitlines()
    assert len(lines) == 5  # header + 4 rows after dedupe
    assert " Engineering " not in export.text


def test_custom_cleaning_changes_only_the_chosen_operation() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()
    client.get(f"/api/datasets/{dataset_id}/auto-clean")

    apply = client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "remove_duplicates"}]},
    )
    assert apply.status_code == 200
    custom = client.get(f"/api/datasets/{dataset_id}/export").text
    # Duplicates gone, but whitespace and blanks are left exactly as uploaded.
    assert len(custom.strip().splitlines()) == 5
    assert " Engineering " in custom
    assert "2,Sales,,False" in custom or "2,Sales,,false" in custom


def test_auto_clean_exports_pdf() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()
    resp = client.get(f"/api/datasets/{dataset_id}/auto-clean/export?format=pdf")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert "employees_cleaned.pdf" in resp.headers["content-disposition"]
    with pdfplumber.open(io.BytesIO(resp.content)) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
    assert "department" in text
    assert "Engineering" in text
    assert "Marketing" in text


def test_insights_can_run_on_the_cleaned_file() -> None:
    get_dataset_store().clear()
    dataset_id = _upload()

    original = client.get(f"/api/datasets/{dataset_id}/eda").json()
    cleaned = client.get(f"/api/datasets/{dataset_id}/eda?cleaned=true").json()
    assert original["overview"]["is_cleaned_file"] is False
    assert cleaned["overview"]["is_cleaned_file"] is True
    assert cleaned["overview"]["version_label"] == "Cleaned file"
    assert original["overview"]["row_count"] == 5
    assert cleaned["overview"]["row_count"] == 4  # duplicate removed
    assert cleaned["overview"]["missing_cell_count"] == 2  # blanks are never filled in for you

    groupby = client.get(
        f"/api/datasets/{dataset_id}/eda/groupby",
        params={"group_by": "department", "metric": "salary", "cleaned": "true"},
    )
    assert groupby.status_code == 200
    assert "Engineering" in [g["group_value"] for g in groupby.json()["groups"]]


def test_insights_leave_id_columns_out_of_numbers_and_charts() -> None:
    get_dataset_store().clear()
    csv = (
        b"Order ID,Region,Units Sold,Revenue\n"
        b"1001,North,12,1440\n1002,South,5,250\n1003,West,15,1800\n"
        b"1004,North,7,350\n1005,South,9,1080\n1006,West,3,150\n"
    )
    dataset_id = client.post("/api/upload", files={"file": ("orders.csv", csv, "text/csv")}).json()["dataset_id"]
    report = client.get(f"/api/datasets/{dataset_id}/eda?cleaned=true").json()

    ids = {n["column"]: n["is_identifier"] for n in report["numeric_analysis"]}
    assert ids == {"Order ID": True, "Units Sold": False, "Revenue": False}
    assert all(g["metric_column"] != "Order ID" for g in report["relationships"]["groupby_summaries"])
    summary = report["executive_summary"]
    assert not any("(Order ID)" in m["label"] for m in summary["headline_metrics"])
    assert not any("'Order ID'" in f["headline"] for f in summary["key_findings"])


def test_insights_download_as_word_document() -> None:
    import zipfile
    from xml.dom import minidom

    get_dataset_store().clear()
    dataset_id = _upload()
    resp = client.get(f"/api/datasets/{dataset_id}/eda/report.docx?cleaned=true")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert 'filename="employees_insights.docx"' in resp.headers["content-disposition"]

    with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
        names = set(zf.namelist())
        assert {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"} <= names
        for name in names:
            if name.endswith((".xml", ".rels")):
                minidom.parseString(zf.read(name))  # every part is well-formed XML
        # The DataPilot logo is embedded as a real PNG and linked from the document.
        assert zf.read("word/media/logo.png").startswith(b"\x89PNG")
        assert 'Target="media/logo.png"' in zf.read("word/_rels/document.xml.rels").decode("utf-8")
        assert "DataPilot" in zf.read("word/footer1.xml").decode("utf-8")
        text = zf.read("word/document.xml").decode("utf-8")
    assert "Insights: employees.csv" in text
    assert "Cleaned file" in text
    assert "What we found" in text
    assert "Number columns in detail" in text
    assert "salary" in text
    assert text.count('r:embed="rIdLogo"') == 2  # brand header at the top, hallmark at the end
    assert "Made with DataPilot" in text
