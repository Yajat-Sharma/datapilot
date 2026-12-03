"""Tests for unique DataPilot capabilities: case collisions, flagged rows, drift guard, and reproducible recipes."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store

client = TestClient(app)


def test_case_collisions_flagged_rows_drift_guard_and_reproducible_recipe() -> None:
    get_dataset_store().clear()
    csv_bytes = (
        b"order_id,product,amount\n"
        b"1,Pro Plan,100\n"
        b"2,pro plan,110\n"
        b"3,PRO PLAN,120\n"
        b"4,Starter,90\n"
        b"5,Starter,\n"
        b"6,Enterprise,2500\n"
    )
    up = client.post("/api/upload", files={"file": ("jan_sales.csv", csv_bytes, "text/csv")})
    assert up.status_code == 200
    ds_id = up.json()["dataset_id"]

    # 1. Profiler detects case collisions + exact flagged outlier row
    prof = client.get(f"/api/datasets/{ds_id}/profile").json()
    product_col = next(c for c in prof["columns"] if c["name"] == "product")
    assert product_col["case_collision_count"] == 1
    assert any(r["operation_type"] == "standardize_text_case" for r in prof["recommendations"])
    assert any(row["column"] == "amount" and row["value"] == "2500" for row in prof["flagged_rows"])

    # 2. Preview shows statistical distortion guard when filling missing numeric with mean (skewed by 2500!)
    preview = client.post(
        f"/api/datasets/{ds_id}/clean/preview",
        json={
            "operations": [
                {"operation_type": "standardize_text_case", "columns": ["product"], "case_style": "title"},
                {"operation_type": "fill_missing_numeric", "columns": ["amount"], "strategy": "mean"},
            ]
        },
    ).json()
    assert preview["diff"]["cells_changed"] == 3  # 'pro plan', 'PRO PLAN', plus missing amount
    assert len(preview["diff"]["column_drift"]) == 1
    assert preview["diff"]["column_drift"][0]["column"] == "amount"

    # 3. Apply and fetch reproducible recipe + executable Python script
    apply_res = client.post(
        f"/api/datasets/{ds_id}/clean/apply",
        json={
            "operations": [
                {"operation_type": "standardize_text_case", "columns": ["product"], "case_style": "title"},
                {"operation_type": "fill_missing_numeric", "columns": ["amount"], "strategy": "median"},
            ]
        },
    )
    assert apply_res.status_code == 200

    recipe = client.get(f"/api/datasets/{ds_id}/recipe").json()
    assert recipe["current_version"] == 1
    assert len(recipe["operations"]) == 2
    assert "def clean_dataset(df: pd.DataFrame)" in recipe["python_script"]
    assert "standardize_text_case(cleaned['product'], 'title')" in recipe["python_script"]

    # 4. Replay the exact recipe on a brand-new February CSV!
    feb_csv = b"order_id,product,amount\n10,pro plan,\n11,Starter,80\n"
    up_feb = client.post("/api/upload", files={"file": ("feb_sales.csv", feb_csv, "text/csv")}).json()
    feb_id = up_feb["dataset_id"]

    replay_res = client.post(
        f"/api/datasets/{feb_id}/clean/apply",
        json={"operations": recipe["operations"]},
    )
    assert replay_res.status_code == 200
    assert replay_res.json()["after_profile"]["missing_cell_count"] == 0
    assert replay_res.json()["after_preview_rows"][0]["product"] == "Pro Plan"
