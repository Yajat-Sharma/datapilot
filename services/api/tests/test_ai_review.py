"""End-of-dashboard review: automatic checks, and an AI read that only ever sees summaries."""

import json

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app
from app.services import ai_review
from app.services.dataset_store import get_dataset_store
from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation

client = TestClient(app)

CSV = (
    b"order_id,region,plan,revenue,units,contact\n"
    b"1001,North,Pro,120,3,ana.secret@example.com\n"
    b"1002,North,Starter,80,2,ben.secret@example.com\n"
    b"1003,South,Pro,200,5,cara.secret@example.com\n"
    b"1004,South,Pro,180,4,dev.secret@example.com\n"
    b"1005,West,Starter,60,1,eli.secret@example.com\n"
    b"1006,West,Pro,240,6,fay.secret@example.com\n"
    b"1007,North,Starter,90,2,gus.secret@example.com\n"
    b"1008,South,Starter,70,2,hal.secret@example.com\n"
)


def _upload() -> str:
    get_dataset_store().clear()
    resp = client.post("/api/upload", files={"file": ("sales.csv", CSV, "text/csv")})
    assert resp.status_code == 200
    return resp.json()["dataset_id"]


class _FakeAI:
    """Stands in for httpx.AsyncClient and records what would have been sent."""

    sent: list[dict] = []
    reply: object = None
    fail = False

    def __init__(self, *args, **kwargs) -> None:
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc) -> None:
        return None

    async def post(self, url, headers=None, json=None):  # noqa: A002 - mirrors httpx
        _FakeAI.sent.append(json)
        if _FakeAI.fail:
            raise httpx.ConnectError("down")
        content = _FakeAI.reply if isinstance(_FakeAI.reply, str) else __import__("json").dumps(_FakeAI.reply)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": content}}]},
            request=httpx.Request("POST", url),
        )


@pytest.fixture
def fake_ai(monkeypatch):
    _FakeAI.sent = []
    _FakeAI.reply = None
    _FakeAI.fail = False
    monkeypatch.setattr(ai_review.httpx, "AsyncClient", _FakeAI)
    app.dependency_overrides[get_settings] = lambda: Settings(ai_api_key="test-key", ai_model="review-model")
    yield _FakeAI
    app.dependency_overrides.clear()


def test_review_without_ai_runs_the_automatic_checks() -> None:
    dataset_id = _upload()
    app.dependency_overrides[get_settings] = lambda: Settings(ai_api_key=None)
    try:
        resp = client.post(
            f"/api/datasets/{dataset_id}/eda/review?cleaned=true",
            json={"metric": "revenue", "group_by": "region"},
        )
    finally:
        app.dependency_overrides.clear()

    assert resp.status_code == 200
    body = resp.json()
    assert body["ai_status"] == "not_configured"
    assert body["verdict"] == "looks_right"
    ids = {c["id"] for c in body["checks"]}
    assert {"row_counts", "group_totals", "shares", "ranges", "spread_counts", "no_ids", "no_duplicates"} <= ids
    assert all(c["passed"] for c in body["checks"])
    assert body["summary"].startswith("All ")
    assert resp.headers["cache-control"] == "private, no-store"


def test_ai_gets_summaries_only_and_its_verdict_comes_back(fake_ai) -> None:
    dataset_id = _upload()
    fake_ai.reply = {
        "verdict": "worth_checking",
        "summary": "Mostly consistent, but West has only 2 rows.",
        "points": [
            {"kind": "ok", "text": "Group totals match the overall total."},
            {"kind": "check", "text": "West's average rests on 2 rows."},
            {"kind": "nonsense", "text": "dropped"},
        ],
    }
    resp = client.post(
        f"/api/datasets/{dataset_id}/eda/review?cleaned=true",
        json={"metric": "units", "group_by": "plan"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["ai_status"] == "done"
    assert body["verdict"] == "worth_checking"
    assert body["model"] == "review-model"
    assert [p["kind"] for p in body["points"]] == ["ok", "check"]

    sent = fake_ai.sent[0]
    assert sent["model"] == "review-model"
    user_text = sent["messages"][1]["content"]
    shared = json.loads(user_text)
    # What the response says was shared is exactly what was sent.
    assert shared == body["shared_summary"]
    # Never rows: no personal text, no ID column, no row-level records.
    assert "secret" not in user_text and "@" not in user_text
    assert "order_id" not in {n["column"] for n in shared["number_columns"]}
    assert "contact" not in {c["column"] for c in shared["category_columns"]}
    assert set(shared) == {
        "file", "headline_numbers", "findings", "number_columns", "category_columns",
        "comparisons", "linked_numbers", "automatic_checks",
    }
    # The comparison the person was looking at is included, computed on the server.
    focus = next(c for c in shared["comparisons"] if c["split_by"] == "plan" and c["number"] == "units")
    assert sum(g["rows"] for g in focus["groups"]) == shared["file"]["rows"]


def test_unreachable_or_garbled_ai_falls_back_to_the_checks(fake_ai) -> None:
    dataset_id = _upload()
    fake_ai.fail = True
    down = client.post(f"/api/datasets/{dataset_id}/eda/review?cleaned=true").json()
    assert down["ai_status"] == "failed"
    assert down["checks"] and down["points"] == []
    assert "couldn't be reached" in down["note"]

    fake_ai.fail = False
    fake_ai.reply = "not json at all"
    garbled = client.post(f"/api/datasets/{dataset_id}/eda/review?cleaned=true").json()
    assert garbled["ai_status"] == "failed"
    assert "couldn't be read" in garbled["note"]


def test_review_of_unknown_dataset_is_404() -> None:
    get_dataset_store().clear()
    assert client.post("/api/datasets/nope/eda/review").status_code == 404


@pytest.mark.anyio
async def test_a_failed_check_overrides_an_ai_that_says_all_is_well(monkeypatch) -> None:
    df = pd.read_csv(__import__("io").BytesIO(CSV))
    report = analyze_dataset_eda(df, "ds", "sales.csv", 0, "Original upload", [])
    focus = compute_groupby_aggregation(df, "region", "revenue")
    # Tamper with one group's average so the groups no longer add up to the column total.
    broken = focus.model_copy(
        update={"groups": [focus.groups[0].model_copy(update={"mean": 999.0}), *focus.groups[1:]]}
    )

    checks = {c.id: c for c in ai_review.run_consistency_checks(report, broken)}
    assert checks["group_totals"].passed is False
    assert "revenue by region" in checks["group_totals"].detail

    _FakeAI.sent = []
    _FakeAI.fail = False
    _FakeAI.reply = {"verdict": "looks_right", "summary": "All good.", "points": []}
    monkeypatch.setattr(ai_review.httpx, "AsyncClient", _FakeAI)
    result = await ai_review.review_report(report, Settings(ai_api_key="k"), broken)
    assert result.ai_status == "done"
    assert result.verdict == "worth_checking"


def test_emails_and_long_numbers_are_masked_but_dates_and_totals_are_not() -> None:
    scrubbed = ai_review._scrub(
        {
            "a": "Top contact ana@example.co.uk, phone +44 7700 900123",
            "b": ["Card 4111111111111111", "Total 49,180 on 2024-01-15", 3.5],
        }
    )
    assert scrubbed["a"] == "Top contact [hidden], phone [hidden]"
    assert scrubbed["b"] == ["Card [hidden]", "Total 49,180 on 2024-01-15", 3.5]
