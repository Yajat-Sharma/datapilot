"""Comprehensive unit and API tests for Phase 5 Data Contracts, Schema Drift, and Regression Monitoring."""

import pandas as pd
from fastapi.testclient import TestClient

from app.main import create_app
from app.schemas.contracts import ContractRule
from app.services.contract_validator import evaluate_contract_rules


def test_all_eight_validation_rules_and_exact_flagged_rows() -> None:
    df = pd.DataFrame(
        {
            "order_id": ["A1", "A2", "A2", "A4", "A4"],  # duplicates on rows 2,3 and 4,5; exact row dup on 5
            "customer": ["Alice", None, "Bob", "Carol", "Carol"],  # missing on row 2
            "amount": [100.0, 200.0, -5.0, 5000.0, 5000.0],  # -5 and 5000 out of [0, 1000] on rows 3,4,5
            "status": ["paid", "paid", "unknown", "paid", "paid"],  # disallowed on row 3
            "created_at": ["2026-01-01", "not-a-date", "2026-01-03", "2026-01-04", "2026-01-04"],  # invalid on row 2
            "qty": ["1", "2", "2.5", "4", "4"],  # row 3 is float, not integer
        }
    )

    rules = [
        ContractRule(id="r1", name="customer required", rule_type="required_column", column="customer"),
        ContractRule(id="r2", name="order_id unique", rule_type="unique_column", column="order_id"),
        ContractRule(
            id="r3",
            name="amount range",
            rule_type="numeric_range",
            column="amount",
            min_value=0.0,
            max_value=1000.0,
        ),
        ContractRule(
            id="r4",
            name="status allowed",
            rule_type="allowed_values",
            column="status",
            allowed_values=["paid", "pending"],
        ),
        ContractRule(
            id="r5",
            name="qty integer",
            rule_type="expected_type",
            column="qty",
            expected_type="integer",
        ),
        ContractRule(id="r6", name="created_at valid", rule_type="valid_datetime", column="created_at"),
        ContractRule(id="r7", name="min rows 10", rule_type="row_count_bounds", min_rows=10),
        ContractRule(id="r8", name="no duplicate rows", rule_type="no_duplicate_rows"),
    ]

    results = {r.rule_id: r for r in evaluate_contract_rules(df, rules)}

    assert not results["r1"].passed
    assert results["r1"].flagged_row_numbers == [2]

    assert not results["r2"].passed
    assert results["r2"].flagged_row_numbers == [2, 3, 4, 5]

    assert not results["r3"].passed
    assert results["r3"].flagged_row_numbers == [3, 4, 5]

    assert not results["r4"].passed
    assert results["r4"].flagged_row_numbers == [3]

    assert not results["r5"].passed
    assert results["r5"].flagged_row_numbers == [3]

    assert not results["r6"].passed
    assert results["r6"].flagged_row_numbers == [2]

    assert not results["r7"].passed
    assert results["r7"].affected_row_count == 5

    # Exact duplicate row: row 4 is ("A4", "Carol", 5000.0, "paid", "2026-01-04", "4") and row 5 matches it identically
    assert not results["r8"].passed
    assert results["r8"].flagged_row_numbers == [5]


def test_empty_dataset_and_missing_columns_fail_safely() -> None:
    empty_df = pd.DataFrame({"id": pd.Series(dtype="object"), "revenue": pd.Series(dtype="float64")})
    rules = [
        ContractRule(id="r-min", name="require rows", rule_type="row_count_bounds", min_rows=1),
        ContractRule(id="r-miss-col", name="require region", rule_type="required_column", column="region"),
        ContractRule(id="r-dup", name="no duplicates", rule_type="no_duplicate_rows"),
        ContractRule(id="r-range", name="non-neg rev", rule_type="numeric_range", column="revenue", min_value=0.0),
    ]
    results = {r.rule_id: r for r in evaluate_contract_rules(empty_df, rules)}

    assert not results["r-min"].passed
    assert "0 row(s)" in results["r-min"].actual_result

    assert not results["r-miss-col"].passed
    assert "missing" in results["r-miss-col"].actual_result.lower()

    assert results["r-dup"].passed
    assert results["r-range"].passed


def test_invalid_contracts_rejected_with_422() -> None:
    client = TestClient(create_app())

    # Empty rules and empty expected_schema
    r1 = client.post("/api/contracts", json={"name": "Bad Empty Contract", "rules": []})
    assert r1.status_code == 422

    # min_value > max_value
    r2 = client.post(
        "/api/contracts",
        json={
            "name": "Bad Bounds",
            "rules": [
                {
                    "id": "r1",
                    "name": "Broken range",
                    "rule_type": "numeric_range",
                    "column": "price",
                    "min_value": 100,
                    "max_value": 10,
                }
            ],
        },
    )
    assert r2.status_code == 422

    # Missing column on column-scoped rule
    r3 = client.post(
        "/api/contracts",
        json={
            "name": "Missing Column Name",
            "rules": [{"id": "r1", "name": "Uniq", "rule_type": "unique_column"}],
        },
    )
    assert r3.status_code == 422


def test_contracts_api_crud_import_export_schema_drift_and_regression_monitoring() -> None:
    client = TestClient(create_app())

    # 1. Upload January clean baseline CSV
    jan_csv = (
        "order_id,product,revenue,created_at\n"
        "101,Pro,100.0,2026-01-01\n"
        "102,Starter,50.0,2026-01-02\n"
        "103,Pro,120.0,2026-01-03\n"
        "104,Starter,50.0,2026-01-04\n"
    ).encode("utf-8")
    up_jan = client.post("/api/upload", files={"file": ("jan_sales.csv", jan_csv, "text/csv")})
    assert up_jan.status_code == 200
    jan_id = up_jan.json()["dataset_id"]

    # 2. Generate starter contract from January dataset with monitored KPI
    gen = client.post(
        f"/api/contracts/from-dataset/{jan_id}",
        json={
            "name": "Monthly Sales Contract",
            "monitored_kpi_columns": ["revenue"],
            "include_recipe": False,
        },
    )
    assert gen.status_code == 201
    contract = gen.json()
    contract_id = contract["id"]
    assert contract["name"] == "Monthly Sales Contract"
    assert contract["monitored_kpi_columns"] == ["revenue"]

    # 3. Validate January against contract -> PASS (Run 1, no previous run)
    run1 = client.post(f"/api/contracts/{contract_id}/validate/{jan_id}").json()
    assert run1["overall_status"] == "passed"
    assert run1["passed_rules_count"] == run1["total_rules_count"]
    assert run1["schema_drift"]["has_drift"] is False
    assert run1["regression"]["has_previous_run"] is False

    # 4. Export & re-import round trip
    exported = client.get(f"/api/contracts/{contract_id}/export")
    assert exported.status_code == 200
    bundle = exported.json()
    imported = client.post("/api/contracts/import", json=bundle)
    assert imported.status_code == 201
    imported_contract = imported.json()
    assert imported_contract["name"] == "Monthly Sales Contract"
    assert len(imported_contract["rules"]) == len(contract["rules"])

    # Edit imported contract & delete it cleanly
    upd = client.put(
        f"/api/contracts/{imported_contract['id']}",
        json={**bundle["contract"], "name": "Monthly Sales v2"},
    )
    assert upd.status_code == 200
    assert upd.json()["version"] == 2
    assert upd.json()["name"] == "Monthly Sales v2"
    assert client.delete(f"/api/contracts/{imported_contract['id']}").status_code == 200

    # 5. Upload February CSV with schema drift (product -> item_name potential rename, added region, removed created_at) + negative revenue error
    feb_csv = (
        "order_id,item_name,revenue,region\n"
        "101,Pro,100.0,North\n"
        "202,Starter,-25.0,South\n"
        "203,Pro,500.0,North\n"
        "204,Starter,50.0,East\n"
    ).encode("utf-8")
    up_feb = client.post("/api/upload", files={"file": ("feb_sales.csv", feb_csv, "text/csv")})
    assert up_feb.status_code == 200
    feb_id = up_feb.json()["dataset_id"]

    run2 = client.post(f"/api/contracts/{contract_id}/validate/{feb_id}").json()
    assert run2["overall_status"] == "failed"
    assert run2["failed_rules_count"] >= 1

    drift = run2["schema_drift"]
    assert drift["has_drift"] is True
    assert "region" in drift["added_columns"]
    assert "item_name" in drift["added_columns"]
    assert "product" in drift["removed_columns"]
    assert "created_at" in drift["removed_columns"]
    # Conservative potential rename detected because product & item_name share categorical values ("Pro", "Starter")
    assert any(
        c["old_column"] == "product" and c["new_column"] == "item_name"
        for c in drift["potential_renames"]
    )

    reg = run2["regression"]
    assert reg["has_previous_run"] is True
    assert reg["row_count_before"] == 4
    assert reg["row_count_after"] == 4
    rev_dist = next(d for d in reg["numeric_distribution_changes"] if d["column"] == "revenue")
    # Negative value introduced where prior run had 0 negatives -> flagged as potential_data_error, NOT plain statistical shift
    assert rev_dist["change_kind"] == "potential_data_error"
    rev_kpi = next(k for k in reg["kpi_changes"] if k["column"] == "revenue")
    assert rev_kpi["sum_before"] == 320.0
    assert rev_kpi["sum_after"] == 625.0

    # 6. Verify actual stored runs list returns both runs (newest first)
    runs_resp = client.get(f"/api/contracts/{contract_id}/runs")
    assert runs_resp.status_code == 200
    assert len(runs_resp.json()["runs"]) == 2
