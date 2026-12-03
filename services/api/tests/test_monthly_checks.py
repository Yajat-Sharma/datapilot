"""Monthly checks: save January's cleaning, run it on February's export, explain what changed."""

from fastapi.testclient import TestClient

from app.main import app
from app.schemas.cleaning import CleaningOperation
from app.services.monthly_check import adapt_recipe

client = TestClient(app)

JAN = (
    "order_id,City,Email,Revenue,Units\n"
    "1, Paris ,A@X.COM,100,2\n"
    "2,Tokyo,b@x.com,250,5\n"
    "3,Lisbon ,c@x.com,150,3\n"
    "3,Lisbon ,c@x.com,150,3\n"
    "4,Paris,d@x.com,300,6\n"
)
# February: Email column gone, a new Channel column, blanks in City, lower revenue,
# a negative unit count, one more order and a duplicate again.
FEB = (
    "order_id,City,Revenue,Units,Channel\n"
    "10, Paris ,80,2,web\n"
    "11,,120,-1,store\n"
    "12,Tokyo ,90,2,web\n"
    "12,Tokyo ,90,2,web\n"
    "13,,60,1,web\n"
    "14,Lisbon,50,1,store\n"
)
JAN_OPS = [
    {"operation_type": "trim_whitespace", "columns": ["City"]},
    {"operation_type": "standardize_text_case", "columns": ["Email"], "case_style": "lower"},
    {"operation_type": "remove_duplicates", "columns": []},
]


def upload(name: str, body: str) -> str:
    response = client.post("/api/upload", files={"file": (name, body.encode(), "text/csv")})
    assert response.status_code == 200, response.text
    return response.json()["dataset_id"]


def create_check(name: str = "Sales export") -> dict:
    jan_id = upload("sales-jan.csv", JAN)
    applied = client.post(f"/api/datasets/{jan_id}/clean/apply", json={"operations": JAN_OPS})
    assert applied.status_code == 200, applied.text
    response = client.post("/api/monthly-checks", json={"dataset_id": jan_id, "name": name})
    assert response.status_code == 200, response.text
    return response.json()


def run(dataset_id: str, created: dict, previous: dict | None = None, label: str | None = None):
    return client.post(
        "/api/monthly-checks/run",
        json={
            "dataset_id": dataset_id,
            "definition": created["definition"],
            "previous": previous if previous is not None else created["baseline"],
            "previous_label": label or created["baseline_label"],
        },
    )


def texts(report: dict) -> list[str]:
    return [h["text"] for h in report["highlights"]]


def test_check_remembers_fixes_columns_and_baseline() -> None:
    created = create_check()
    definition = created["definition"]
    assert definition["name"] == "Sales export"
    assert [op["operation_type"] for op in definition["recipe"]] == [
        "trim_whitespace",
        "standardize_text_case",
        "remove_duplicates",
    ]
    assert {c["name"] for c in definition["expected_schema"]} == {"order_id", "City", "Email", "Revenue", "Units"}
    assert "Revenue" in definition["monitored_kpi_columns"]
    assert "order_id" not in definition["monitored_kpi_columns"]
    # Blank/duplicate rules are softened to warnings for month-to-month use.
    severities = {r["rule_type"]: r["severity"] for r in definition["rules"]}
    assert severities.get("required_column") == "warning"
    assert created["baseline"]["row_count"] == 4  # duplicate removed before saving
    assert created["baseline_label"] == "sales-jan.csv"


def test_next_month_reapplies_fixes_and_explains_changes() -> None:
    created = create_check()
    feb_id = upload("sales-feb.csv", FEB)
    response = run(feb_id, created)
    assert response.status_code == 200, response.text
    report = response.json()

    steps = report["recipe_steps"]
    assert [s["applied"] for s in steps] == [True, False, True]
    assert "Email" in steps[1]["note"] and steps[1]["note"].startswith("Skipped")
    assert "Removed 1 duplicate" in steps[2]["description"]

    assert report["status"] == "broken"
    assert report["headline"] == "Something broke: Column Email is missing."
    highlights = texts(report)
    assert highlights[0] == "Column Email is missing."
    assert "New column: Channel." in highlights
    assert any(t.startswith("City blanks rose from 0% to 40%") for t in highlights)
    assert any(t.startswith("Revenue total fell 50%") and "(800 → 400)" in t for t in highlights)
    assert "Rows: 4 → 5 (+25%)." in highlights
    assert "Units now has negative values; last time it had none." in highlights
    assert not any("must be non-negative" in t or "order_id" in t for t in highlights)
    # Levels are ordered: broken first, info last.
    order = {"broken": 0, "warning": 1, "info": 2}
    levels = [order[h["level"]] for h in report["highlights"]]
    assert levels == sorted(levels)

    # The fixes became a real dataset version that can be exported.
    assert report["dataset_version"] == 1
    exported = client.get(f"/api/datasets/{feb_id}/export")
    assert exported.status_code == 200
    assert "Paris," in exported.text and " Paris " not in exported.text
    assert report["snapshot"]["row_count"] == 5
    assert report["snapshot_label"] == "sales-feb.csv"


def test_same_shape_next_month_is_all_good() -> None:
    created = create_check()
    march = (
        "order_id,City,Email,Revenue,Units\n"
        "20,Paris,e@x.com,110,2\n"
        "21,Tokyo,f@x.com,240,5\n"
        "22,Lisbon,g@x.com,160,3\n"
        "23,Paris,h@x.com,290,6\n"
    )
    report = run(upload("sales-mar.csv", march), created).json()
    assert report["status"] == "all_good", report["highlights"]
    assert report["headline"] == "All good: nothing unusual since sales-jan.csv."
    assert "Revenue total is unchanged at 800." in texts(report)


def test_first_run_without_previous_stats() -> None:
    created = create_check()
    feb_id = upload("sales-feb.csv", FEB)
    response = client.post(
        "/api/monthly-checks/run",
        json={"dataset_id": feb_id, "definition": created["definition"]},
    )
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["regression"]["has_previous_run"] is False
    assert any("first run" in t for t in texts(report))
    # Structure is still compared with the file the check was made from.
    assert "Email" in report["schema_drift"]["removed_columns"]


def test_unknown_dataset_is_reported() -> None:
    created = create_check()
    assert run("does-not-exist", created).status_code == 404


def test_adapt_recipe_keeps_what_still_applies() -> None:
    ops = [
        CleaningOperation(operation_type="trim_whitespace", columns=["A", "Gone"]),
        CleaningOperation(operation_type="remove_duplicates", columns=["A", "Gone"]),
        CleaningOperation(operation_type="convert_dtype", columns=["Gone"], target_dtype="integer"),
        CleaningOperation(operation_type="remove_duplicates", columns=[]),
    ]
    runnable, slots = adapt_recipe(ops, ["A", "B"])
    assert [op.operation_type for op in runnable] == ["trim_whitespace", "remove_duplicates"]
    assert runnable[0].columns == ["A"]
    assert runnable[1].columns == []
    assert slots[0] is None and slots[3] is None
    assert slots[1] is not None and slots[1].note == "Skipped: Gone is not in this file."
    assert slots[2] is not None and not slots[2].applied
