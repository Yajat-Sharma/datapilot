"""The exported recipe script must reproduce the app's cleaned output exactly, for every step type."""

import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

MESSY_CSV = (
    "id,name,region,score,active,joined,code,notes\n"
    "1, Alice ,usa,10,yes,2024-01-05,007,a\n"
    "2,Bob,USA,,no,2024-02-10,008,\n"
    "2,Bob,USA,,no,2024-02-10,008,\n"
    "3,carol,Usa,7.5,y,2024-03-15,009,x\n"
    "4,Dan,uk,3,n,2024-04-20,010,=1+1\n"
    "5,Émile,UK,4,t,2024-05-25,011,\n"
).encode("utf-8")

SCENARIOS = {
    "dedupe_trim_merge_fill_convert": [
        {"operation_type": "remove_duplicates"},
        {"operation_type": "trim_whitespace", "columns": []},
        {"operation_type": "standardize_text_case", "columns": ["region"], "case_style": "most_frequent"},
        {"operation_type": "fill_missing_numeric", "columns": ["score"], "strategy": "mean"},
        {"operation_type": "fill_missing_categorical", "columns": ["notes"], "strategy": "custom", "custom_value": "none"},
        {"operation_type": "convert_dtype", "columns": ["active"], "target_dtype": "boolean"},
        {"operation_type": "convert_dtype", "columns": ["joined"], "target_dtype": "datetime"},
    ],
    "title_median_mode_drop_float": [
        {"operation_type": "standardize_text_case", "columns": ["name"], "case_style": "title"},
        {"operation_type": "fill_missing_numeric", "columns": ["score"], "strategy": "median"},
        {"operation_type": "fill_missing_categorical", "columns": ["notes"], "strategy": "mode"},
        {"operation_type": "remove_columns", "columns": ["code"]},
        {"operation_type": "convert_dtype", "columns": ["id"], "target_dtype": "float"},
    ],
    "string_roundtrip_and_casing": [
        {"operation_type": "convert_dtype", "columns": ["id"], "target_dtype": "string"},
        {"operation_type": "convert_dtype", "columns": ["id"], "target_dtype": "integer"},
        {"operation_type": "standardize_text_case", "columns": ["region"], "case_style": "lower"},
        {"operation_type": "standardize_text_case", "columns": ["name"], "case_style": "upper"},
        {"operation_type": "trim_whitespace", "columns": ["name"]},
    ],
}


@pytest.mark.parametrize("operations", SCENARIOS.values(), ids=SCENARIOS.keys())
def test_exported_script_reproduces_app_output(operations: list[dict], tmp_path: Path) -> None:
    upload = client.post("/api/upload", files={"file": ("client.csv", MESSY_CSV, "text/csv")})
    assert upload.status_code == 200
    dataset_id = upload.json()["dataset_id"]

    applied = client.post(f"/api/datasets/{dataset_id}/clean/apply", json={"operations": operations})
    assert applied.status_code == 200, applied.text

    app_output = client.get(f"/api/datasets/{dataset_id}/export").content
    script = client.get(f"/api/datasets/{dataset_id}/recipe").json()["python_script"]

    source = tmp_path / "client.csv"
    source.write_bytes(MESSY_CSV)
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


DATES_AND_SPELLINGS_CSV = (
    "id,region,ordered\n"
    "1,North America,01/20/2026\n"
    "2,N. America,Mar 19 2026\n"
    "3,North Amercia,2026-02-30\n"
    "4,Europe,12/25/2025\n"
    "5,Europe,\n"
).encode("utf-8")


def test_exported_script_reproduces_dates_and_spelling_merges(tmp_path: Path) -> None:
    operations = [
        {"operation_type": "standardize_dates", "columns": ["ordered"], "date_order": "MDY"},
        {
            "operation_type": "merge_text_values",
            "columns": ["region"],
            "value_map": {"N. America": "North America", "North Amercia": "North America"},
        },
    ]
    upload = client.post(
        "/api/upload", files={"file": ("orders.csv", DATES_AND_SPELLINGS_CSV, "text/csv")}
    )
    assert upload.status_code == 200
    dataset_id = upload.json()["dataset_id"]
    applied = client.post(f"/api/datasets/{dataset_id}/clean/apply", json={"operations": operations})
    assert applied.status_code == 200, applied.text

    app_output = client.get(f"/api/datasets/{dataset_id}/export").content
    assert b"2026-01-20" in app_output and b"N. America" not in app_output
    script = client.get(f"/api/datasets/{dataset_id}/recipe").json()["python_script"]

    source = tmp_path / "orders.csv"
    source.write_bytes(DATES_AND_SPELLINGS_CSV)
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
