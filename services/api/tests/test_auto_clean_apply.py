"""Apply all safe fixes: the one-click clean committed as a real snapshot that everything sees."""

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
    b"5,sales,70000,false\n"
)


def _upload() -> str:
    get_dataset_store().clear()
    resp = client.post("/api/upload", files={"file": ("staff.csv", CSV, "text/csv")})
    assert resp.status_code == 200
    return resp.json()["dataset_id"]


def _steps(dataset_id: str) -> list[dict]:
    body = client.get(f"/api/datasets/{dataset_id}/auto-clean").json()
    assert [s["description"] for s in body["steps"]] == body["fixes"]
    return body["steps"]


def _apply(dataset_id: str, **payload) -> dict:  # type: ignore[no-untyped-def]
    resp = client.post(f"/api/datasets/{dataset_id}/auto-clean/apply", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_auto_clean_lists_each_fix_as_a_committable_step() -> None:
    dataset_id = _upload()
    steps = _steps(dataset_id)
    assert [s["index"] for s in steps] == list(range(len(steps)))
    types = [s["operation"]["operation_type"] for s in steps]
    assert "remove_duplicates" in types and "trim_whitespace" in types
    assert next(s for s in steps if s["operation"]["operation_type"] == "remove_duplicates")["rows_removed"] == 1


def test_apply_commits_a_snapshot_with_the_operation_log() -> None:
    dataset_id = _upload()
    steps = _steps(dataset_id)

    body = _apply(dataset_id, expected_version=0)
    assert body["current_version"] == 1
    assert body["can_undo"] is True
    assert body["applied_steps"] == [s["index"] for s in steps]
    assert body["skipped_steps"] == []
    assert body["history"][-1]["label"] == f"Applied {len(steps)} safe fixes"

    # The committed version is byte-for-byte the one-click file.
    committed = client.get(f"/api/datasets/{dataset_id}/export").text
    one_click = client.get(f"/api/datasets/{dataset_id}/auto-clean/export").text
    assert committed == one_click

    # The recipe export now replays exactly those steps.
    recipe = client.get(f"/api/datasets/{dataset_id}/recipe").json()
    assert [op["operation_type"] for op in recipe["operations"]] == [
        s["operation"]["operation_type"] for s in steps
    ]
    assert "trim_whitespace" in recipe["python_script"] or "strip" in recipe["python_script"]

    # And it is an ordinary snapshot: undo goes back to the untouched upload.
    undo = client.post(f"/api/datasets/{dataset_id}/undo")
    assert undo.status_code == 200
    assert undo.json()["current_version"] == 0


def test_switched_off_fixes_are_left_out() -> None:
    dataset_id = _upload()
    steps = _steps(dataset_id)
    dedupe = next(s["index"] for s in steps if s["operation"]["operation_type"] == "remove_duplicates")

    body = _apply(dataset_id, skip_steps=[dedupe])
    assert dedupe not in body["applied_steps"]
    assert body["history"][-1]["label"] == f"Applied {len(steps) - 1} safe fixes"
    assert body["after_profile"]["row_count"] == 6  # the duplicate row is still there
    ops = client.get(f"/api/datasets/{dataset_id}/recipe").json()["operations"]
    assert "remove_duplicates" not in [op["operation_type"] for op in ops]


def test_apply_rejects_stale_version_and_empty_selection() -> None:
    dataset_id = _upload()
    steps = _steps(dataset_id)
    _apply(dataset_id)

    stale = client.post(f"/api/datasets/{dataset_id}/auto-clean/apply", json={"expected_version": 0})
    assert stale.status_code == 409

    nothing = client.post(
        f"/api/datasets/{dataset_id}/auto-clean/apply",
        json={"skip_steps": [s["index"] for s in steps]},
    )
    assert nothing.status_code == 400


def test_fixes_that_no_longer_fit_are_skipped_not_fatal() -> None:
    dataset_id = _upload()
    steps = _steps(dataset_id)
    client.post(
        f"/api/datasets/{dataset_id}/clean/apply",
        json={"operations": [{"operation_type": "remove_columns", "columns": ["department"]}]},
    )

    body = _apply(dataset_id)
    department_steps = [s["index"] for s in steps if "department" in s["operation"]["columns"]]
    assert department_steps
    assert set(department_steps) <= set(body["skipped_steps"])
    assert body["current_version"] == 2


def test_monthly_check_counts_the_applied_fixes() -> None:
    dataset_id = _upload()
    before = client.post("/api/monthly-checks", json={"dataset_id": dataset_id, "name": "Staff"})
    assert before.status_code == 200
    assert before.json()["definition"]["recipe"] == []  # the old "0 saved fixes" right after cleaning

    steps = _steps(dataset_id)
    _apply(dataset_id)
    after = client.post("/api/monthly-checks", json={"dataset_id": dataset_id, "name": "Staff"})
    assert after.status_code == 200
    recipe = after.json()["definition"]["recipe"]
    assert len(recipe) == len(steps)
    assert after.json()["baseline"]["row_count"] == 5  # baseline is the cleaned file


def test_contracts_and_insights_read_the_committed_version() -> None:
    dataset_id = _upload()
    _apply(dataset_id)

    contract = client.post(f"/api/contracts/from-dataset/{dataset_id}", json={}).json()
    allowed = next(
        r["allowed_values"]
        for r in contract["rules"]
        if r["rule_type"] == "allowed_values" and r["column"] == "department"
    )
    assert "sales" not in allowed and "Sales" in allowed
    assert contract["linked_recipe"]

    eda = client.get(f"/api/datasets/{dataset_id}/eda", params={"cleaned": "true"}).json()
    assert eda["overview"]["version"] == 1
    assert eda["overview"]["is_cleaned_file"] is True


def test_rows_report_cell_changes_against_the_original() -> None:
    dataset_id = _upload()
    page = client.get(f"/api/datasets/{dataset_id}/rows", params={"which": "auto_clean"}).json()
    assert page["diff_available"] is True
    assert page["total_rows"] == page["matched_rows"] == 5
    assert page["row_numbers"] == [1, 2, 3, 4, 5]
    assert page["rows"][0]["department"] == "Engineering"
    assert page["changes"][0] == {"department": " Engineering "}
    # Row 2 of the cleaned file is "Sales" (the duplicate row was dropped above it); its blank
    # salary is left blank, so nothing in it changed.
    assert page["rows"][1]["id"] == 2 and page["changes"][1] == {}
    assert page["rows"][1]["salary"] is None
    assert page["changed_cell_count"] == sum(len(c) for c in page["changes"])

    # Nothing is committed yet, so "current" is the original: no changes.
    current = client.get(f"/api/datasets/{dataset_id}/rows", params={"which": "current"}).json()
    assert current["changed_row_count"] == 0
    assert all(c == {} for c in current["changes"])


def test_rows_sort_search_and_changed_filter_cover_the_whole_file() -> None:
    dataset_id = _upload()
    _apply(dataset_id, skip_steps=[])

    by_salary = client.get(
        f"/api/datasets/{dataset_id}/rows",
        params={"which": "current", "sort_by": "salary", "sort_dir": "desc", "limit": 2},
    ).json()
    assert [r["salary"] for r in by_salary["rows"]] == [100000, 90000]
    assert by_salary["matched_rows"] == 5

    found = client.get(
        f"/api/datasets/{dataset_id}/rows", params={"which": "current", "search": "SALES"}
    ).json()
    assert found["matched_rows"] == 2
    assert {r["id"] for r in found["rows"]} == {2, 5}

    upload_unchanged = b"id,name\n1,Ann\n2, Bob\n3,Cy\n"
    resp = client.post("/api/upload", files={"file": ("p.csv", upload_unchanged, "text/csv")})
    other = resp.json()["dataset_id"]
    changed = client.get(
        f"/api/datasets/{other}/rows", params={"which": "auto_clean", "changed_only": "true"}
    ).json()
    assert changed["matched_rows"] == 1
    assert changed["row_numbers"] == [2]
    assert changed["changes"] == [{"name": " Bob"}]

    bad = client.get(f"/api/datasets/{dataset_id}/rows", params={"sort_by": "nope"})
    assert bad.status_code == 400
