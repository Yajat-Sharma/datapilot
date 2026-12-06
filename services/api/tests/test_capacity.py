"""Server capacity guards: memory budget for stored datasets, upload rate limit, parallel jobs."""

import pandas as pd
import pytest
from anyio import to_thread
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.exceptions import DatasetNotFoundError
from app.main import create_app
from app.services.dataset_store import DatasetStore, frame_bytes
from app.services.rate_limit import SlidingWindowLimiter, get_upload_limiter


def _frame(rows: int) -> pd.DataFrame:
    return pd.DataFrame({"name": [f"customer {i}" for i in range(rows)], "value": range(rows)})


def test_store_evicts_least_recently_used_once_over_memory_budget():
    one = frame_bytes(_frame(2000))
    store = DatasetStore(max_sessions=100, memory_budget_bytes=int(one * 2.5))
    first = store.create_session("a.csv", 1, _frame(2000))
    second = store.create_session("b.csv", 1, _frame(2000))
    store.get_session(first.dataset_id)  # first is now the most recently used
    third = store.create_session("c.csv", 1, _frame(2000))

    store.get_session(first.dataset_id)
    store.get_session(third.dataset_id)
    with pytest.raises(DatasetNotFoundError):
        store.get_session(second.dataset_id)
    assert store.memory_bytes() <= one * 2.5


def test_store_keeps_the_active_dataset_even_if_it_alone_is_over_budget():
    store = DatasetStore(max_sessions=100, memory_budget_bytes=10)
    store.create_session("old.csv", 1, _frame(50))
    big = store.create_session("big.csv", 1, _frame(5000))
    assert store.get_session(big.dataset_id).filename == "big.csv"


def test_store_counts_cleaned_snapshots_toward_the_budget():
    store = DatasetStore(max_sessions=100, memory_budget_bytes=None)
    session = store.create_session("a.csv", 1, _frame(1000))
    before = store.memory_bytes()
    store.commit_snapshot(session.dataset_id, _frame(1000), "step", diff_summary=None)  # type: ignore[arg-type]
    assert store.memory_bytes() > before


def test_default_limits_fit_a_small_server():
    settings = get_settings()
    assert settings.dataset_memory_budget_mb <= 256
    assert settings.max_parallel_jobs <= 4
    assert settings.max_dataset_sessions >= 100


def test_sliding_window_limiter_blocks_then_reports_wait():
    limiter = SlidingWindowLimiter(max_events=2, window_seconds=600)
    assert limiter.hit("a") is None
    assert limiter.hit("a") is None
    wait = limiter.hit("a")
    assert wait is not None and 0 < wait <= 600
    assert limiter.hit("b") is None  # other visitors are unaffected


def test_upload_route_returns_429_after_the_limit(monkeypatch):
    limiter = get_upload_limiter()
    monkeypatch.setattr(limiter, "_max_events", 2)
    client = TestClient(create_app())
    csv = b"a,b\n1,2\n3,4\n"
    headers = {"X-Forwarded-For": "203.0.113.7, 10.0.0.1"}
    for _ in range(2):
        ok = client.post("/api/upload", files={"file": ("t.csv", csv, "text/csv")}, headers=headers)
        assert ok.status_code == 200, ok.text
    blocked = client.post("/api/upload", files={"file": ("t.csv", csv, "text/csv")}, headers=headers)
    assert blocked.status_code == 429
    assert "Try again in" in blocked.json()["detail"]
    assert int(blocked.headers["Retry-After"]) > 0
    other = client.post(
        "/api/upload",
        files={"file": ("t.csv", csv, "text/csv")},
        headers={"X-Forwarded-For": "198.51.100.2"},
    )
    assert other.status_code == 200


def test_startup_limits_parallel_heavy_jobs():
    with TestClient(create_app()) as client:
        tokens = client.portal.call(lambda: to_thread.current_default_thread_limiter().total_tokens)
    assert tokens == get_settings().max_parallel_jobs
