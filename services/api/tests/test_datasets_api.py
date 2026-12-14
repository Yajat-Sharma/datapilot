"""API integration tests for Phase 2 profiling, preview, apply, undo, and reset workflows."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store

client = TestClient(app)


def _upload_sample_csv() -> str:
    csv_bytes = (
        b"id,department,salary,active\n"
        b"1, Engineering ,100000,true\n"
        b"1, Engineering ,100000,true\n"
        b"2,Sales,,false\n"
        b"3, Marketing,85000,true\n"
        b"4,,90000,true\n"
    )
    resp = client.post(
        "/api/upload",
        files={"file": ("employees.csv", csv_bytes, "text/csv")},
    )
    assert resp.status_code == 200
    dataset_id = resp.json()["dataset_id"]
    assert dataset_id
    return dataset_id


def test_end_to_end_profile_preview_apply_undo_and_reset() -> None:
    get_dataset_store().clear()
    dataset_id = _upload_sample_csv()

    # 1. Profile endpoint
    profile_resp = client.get(f"/api/datasets/{dataset_id}/profile")
    assert profile_resp.status_code == 200
    profile = profile_resp.json()
    assert profile["row_count"] == 5
    assert profile["duplicate_row_count"] == 1
    assert profile["missing_cell_count"] == 2
    assert 0.0 <= profile["quality_score"] <= 100.0
    assert len(profile["recommendations"]) >= 2

    # 2. Preview does NOT mutate session version
    ops = {
        "operations": [
            {"operation_type": "remove_duplicates"},
            {"operation_type": "trim_whitespace", "columns": ["department"]},
            {"operation_type": "fill_missing_numeric", "columns": ["salary"], "strategy": "median"},
        ]
    }
    preview_resp = client.post(f"/api/datasets/{dataset_id}/clean/preview", json=ops)
    assert preview_resp.status_code == 200
    preview = preview_resp.json()
    assert preview["is_preview"] is True
    assert preview["current_version"] == 0
    assert preview["can_undo"] is False
    assert preview["diff"]["rows_removed"] == 1
    assert preview["diff"]["cells_changed"] >= 2
    assert preview["diff"]["quality_score_after"] > preview["diff"]["quality_score_before"]

    # Confirm original session is still v0 after preview
    state_after_preview = client.get(f"/api/datasets/{dataset_id}").json()
    assert state_after_preview["current_version"] == 0
    assert state_after_preview["row_count"] == 5

    # 3. Apply creates v1 snapshot
    apply_resp = client.post(f"/api/datasets/{dataset_id}/clean/apply", json=ops)
    assert apply_resp.status_code == 200
    applied = apply_resp.json()
    assert applied["is_preview"] is False
    assert applied["current_version"] == 1
    assert applied["can_undo"] is True
    assert applied["after_profile"]["row_count"] == 4
    assert len(applied["history"]) == 2

    # 4. Undo reverts back to v0
    undo_resp = client.post(f"/api/datasets/{dataset_id}/undo")
    assert undo_resp.status_code == 200
    undone = undo_resp.json()
    assert undone["current_version"] == 0
    assert undone["can_undo"] is False
    assert undone["after_profile"]["row_count"] == 5

    # 5. Apply twice and Reset restores v0 in one call
    client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "remove_duplicates"}]},
    )
    client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "trim_whitespace", "columns": ["department"]}]},
    )
    reset_resp = client.post(f"/api/datasets/{dataset_id}/reset")
    assert reset_resp.status_code == 200
    reset_data = reset_resp.json()
    assert reset_data["current_version"] == 0
    assert reset_data["can_undo"] is False
    assert reset_data["after_profile"]["row_count"] == 5
    assert len(reset_data["history"]) == 1


def test_export_cleaned_csv_downloads_requested_version() -> None:
    get_dataset_store().clear()
    dataset_id = _upload_sample_csv()

    client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "remove_duplicates"}]},
    )

    export_v1 = client.get(f"/api/datasets/{dataset_id}/export")
    assert export_v1.status_code == 200
    assert "text/csv" in export_v1.headers["content-type"]
    assert "employees_v1_cleaned.csv" in export_v1.headers["content-disposition"]
    assert len(export_v1.text.strip().splitlines()) == 5  # 1 header + 4 deduplicated rows

    export_v0 = client.get(f"/api/datasets/{dataset_id}/export?version=0")
    assert export_v0.status_code == 200
    assert len(export_v0.text.strip().splitlines()) == 6  # 1 header + 5 original rows


def test_unknown_dataset_returns_404() -> None:
    resp = client.get("/api/datasets/does-not-exist/profile")
    assert resp.status_code == 404
    assert "not found" in resp.json()["detail"].lower()


def test_rows_endpoint_pages_through_the_cleaned_file() -> None:
    get_dataset_store().clear()
    dataset_id = _upload_sample_csv()

    first = client.get(f"/api/datasets/{dataset_id}/rows", params={"limit": 2})
    assert first.status_code == 200
    body = first.json()
    # The one-click clean removes the repeated row: 5 rows become 4.
    assert body["total_rows"] == 4
    assert body["offset"] == 0
    assert len(body["rows"]) == 2
    assert body["columns"] == ["id", "department", "salary", "active"]
    assert body["rows"][0]["department"] == "Engineering"

    rest = client.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 2, "limit": 50}).json()
    assert rest["offset"] == 2
    assert len(rest["rows"]) == 2

    current = client.get(f"/api/datasets/{dataset_id}/rows", params={"which": "current"}).json()
    assert current["total_rows"] == 5

    assert client.get(f"/api/datasets/{dataset_id}/rows", params={"limit": 500}).status_code == 422
    assert client.get("/api/datasets/does-not-exist/rows").status_code == 404
