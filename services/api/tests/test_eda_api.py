"""API integration tests for Phase 3 EDA endpoints across snapshot versions."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store

client = TestClient(app)


def _upload_eda_csv() -> str:
    csv_bytes = (
        b"team,hours,output,region\n"
        b"Alpha,10,100,North\n"
        b"Alpha,10,100,North\n"
        b"Alpha,12,120,North\n"
        b"Beta,15,150,South\n"
        b"Beta,18,180,South\n"
        b"Gamma,20,,East\n"
    )
    resp = client.post(
        "/api/upload",
        files={"file": ("productivity.csv", csv_bytes, "text/csv")},
    )
    assert resp.status_code == 200
    return resp.json()["dataset_id"]


def test_eda_analyzes_active_and_requested_snapshot_versions() -> None:
    get_dataset_store().clear()
    dataset_id = _upload_eda_csv()

    # Initial v0 EDA
    v0_resp = client.get(f"/api/datasets/{dataset_id}/eda")
    assert v0_resp.status_code == 200
    v0_eda = v0_resp.json()
    assert v0_eda["overview"]["version"] == 0
    assert v0_eda["overview"]["row_count"] == 6
    assert v0_eda["overview"]["duplicate_row_count"] == 1
    assert v0_eda["correlations"]["numeric_columns"] == ["hours", "output"]

    # Apply deduplication -> creates v1
    apply_resp = client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "remove_duplicates"}]},
    )
    assert apply_resp.status_code == 200

    # Default EDA now analyzes active v1 (5 rows)
    v1_resp = client.get(f"/api/datasets/{dataset_id}/eda")
    assert v1_resp.status_code == 200
    v1_eda = v1_resp.json()
    assert v1_eda["overview"]["version"] == 1
    assert v1_eda["overview"]["row_count"] == 5
    assert v1_eda["overview"]["duplicate_row_count"] == 0
    assert len(v1_eda["overview"]["available_versions"]) == 2

    # Explicitly requesting ?version=0 still analyzes immutable v0
    v0_explicit = client.get(f"/api/datasets/{dataset_id}/eda?version=0")
    assert v0_explicit.status_code == 200
    assert v0_explicit.json()["overview"]["row_count"] == 6


def test_eda_custom_groupby_and_error_handling() -> None:
    get_dataset_store().clear()
    dataset_id = _upload_eda_csv()

    gb_resp = client.get(
        f"/api/datasets/{dataset_id}/eda/groupby",
        params={"group_by": "region", "metric": "hours"},
    )
    assert gb_resp.status_code == 200
    gb_data = gb_resp.json()
    assert gb_data["group_column"] == "region"
    assert gb_data["metric_column"] == "hours"
    assert gb_data["total_groups"] == 3

    # Non-numeric metric rejected cleanly
    bad_metric = client.get(
        f"/api/datasets/{dataset_id}/eda/groupby",
        params={"group_by": "region", "metric": "team"},
    )
    assert bad_metric.status_code == 400

    # Unknown version rejected cleanly
    bad_version = client.get(f"/api/datasets/{dataset_id}/eda?version=99")
    assert bad_version.status_code == 404
