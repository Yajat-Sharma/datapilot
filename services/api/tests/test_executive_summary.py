"""Comprehensive tests for Phase 4 Executive Summary, domain detection, accuracy, and AI fallback."""

import httpx
import pandas as pd
import pytest

from app.core.config import Settings
from app.services.ai_narrator import maybe_polish_summary_with_ai
from app.services.eda import analyze_dataset_eda


def _run_eda(df: pd.DataFrame, filename: str = "test.csv"):
    return analyze_dataset_eda(
        df=df,
        dataset_id="ds-exec",
        filename=filename,
        version=0,
        version_label="Original Upload",
        available_versions=[],
    )


def test_sales_dataset_domain_detection_and_numerical_accuracy() -> None:
    df = pd.DataFrame(
        {
            "order_id": ["O-1", "O-2", "O-3", "O-4", "O-5"],
            "product": ["Pro", "Starter", "Pro", "Pro", "Starter"],
            "revenue": [200.0, 50.0, 250.0, 150.0, 50.0],
            "quantity": [2, 1, 3, 2, 1],
        }
    )

    report = _run_eda(df, filename="sales.csv")
    summary = report.executive_summary

    assert summary.domain_context.domain == "sales"
    assert summary.narrative_source == "deterministic"

    total_metric = next(m for m in summary.headline_metrics if m.id == "metric-total-revenue")
    avg_metric = next(m for m in summary.headline_metrics if m.id == "metric-avg-order")
    orders_metric = next(m for m in summary.headline_metrics if m.id == "metric-orders")

    assert total_metric.value_formatted == "700"
    assert avg_metric.value_formatted == "140"
    assert orders_metric.value_formatted == "5"
    assert len(summary.key_findings) >= 3
    assert any(f.id == "finding-sales-leader" for f in summary.key_findings)


def test_customer_dataset_detects_segments_and_repeat_activity() -> None:
    df = pd.DataFrame(
        {
            "customer_id": ["C1", "C2", "C1", "C3", "C1", "C4"],
            "segment": ["Enterprise", "SMB", "Enterprise", "SMB", "Enterprise", "Consumer"],
            "orders": [5, 1, 6, 2, 7, 1],
        }
    )

    summary = _run_eda(df, filename="customers.csv").executive_summary

    assert summary.domain_context.domain == "customer"
    cust_metric = next(m for m in summary.headline_metrics if m.id == "metric-customers")
    repeat_metric = next(m for m in summary.headline_metrics if m.id == "metric-repeat")
    assert cust_metric.value_formatted == "4"
    assert repeat_metric.value_formatted == "2"


def test_financial_dataset_computes_accurate_income_expense_and_net() -> None:
    df = pd.DataFrame(
        {
            "account": ["Ops", "Ops", "Sales", "Ops", "Sales"],
            "income": [1000.0, 500.0, 2000.0, 100.0, 400.0],
            "expense": [400.0, 200.0, 600.0, 150.0, 150.0],
        }
    )

    summary = _run_eda(df, filename="finance.csv").executive_summary

    assert summary.domain_context.domain == "financial"
    inc = next(m for m in summary.headline_metrics if m.id == "metric-income")
    exp = next(m for m in summary.headline_metrics if m.id == "metric-expense")
    net = next(m for m in summary.headline_metrics if m.id == "metric-net")
    assert inc.value_formatted == "4,000"
    assert exp.value_formatted == "1,500"
    assert net.value_formatted == "2,500"


def test_missing_columns_and_incorrect_metric_assumptions_do_not_invent_business_metrics() -> None:
    # Column named 'revenue' is text (non-numeric) and 'order_id' is alone -> must NOT invent Total Revenue!
    df = pd.DataFrame(
        {
            "order_id": ["A1", "A2", "A3", "A4", "A5"],
            "revenue": ["pending", "n/a", "pending", "paid", "n/a"],
            "age": [25.0, 30.0, 28.0, 27.0, -4.0],
        }
    )

    summary = _run_eda(df, filename="ambiguous.csv").executive_summary

    assert summary.domain_context.domain == "generic"
    assert not any(m.id == "metric-total-revenue" for m in summary.headline_metrics)
    assert any(f.id == "finding-outliers-age" for f in summary.key_findings)
    outlier_finding = next(f for f in summary.key_findings if f.id == "finding-outliers-age")
    assert outlier_finding.confidence_type == "possible_interpretation"
    assert outlier_finding.technical_explanation is not None


def test_empty_and_small_datasets_handled_gracefully() -> None:
    empty_df = pd.DataFrame({"col_a": pd.Series(dtype="float64"), "col_b": pd.Series(dtype="object")})
    empty_summary = _run_eda(empty_df, filename="empty.csv").executive_summary
    assert "0 rows" in empty_summary.dataset_overview
    assert empty_summary.key_findings[0].id == "finding-empty"

    small_df = pd.DataFrame({"x": [10.0, 20.0], "y": [30.0, 40.0]})
    small_summary = _run_eda(small_df, filename="tiny.csv").executive_summary
    assert any(f.id == "finding-small-sample" for f in small_summary.key_findings)
    assert any("too few rows" in t.lower() for t in small_summary.trends_and_patterns)


def test_correlation_insight_never_claims_causation_and_includes_technical_detail() -> None:
    df = pd.DataFrame(
        {
            "study_hours": [1, 2, 3, 4, 5, 6, 7, 8],
            "test_score": [40, 45, 52, 60, 68, 74, 82, 90],
        }
    )
    summary = _run_eda(df).executive_summary
    rel = next(f for f in summary.key_findings if f.id == "finding-relationship")

    assert rel.confidence_type == "possible_interpretation"
    assert "does not prove" in rel.plain_explanation.lower()
    assert rel.technical_explanation is not None
    assert "not causation" in rel.technical_explanation.lower()


@pytest.mark.anyio
async def test_ai_fallback_on_missing_key_and_service_failure(monkeypatch) -> None:
    df = pd.DataFrame({"x": [1, 2, 3, 4, 5], "y": [2, 4, 6, 8, 10]})
    base_summary = _run_eda(df).executive_summary

    # 1. Enabled without API key -> deterministic fallback with reason
    no_key_settings = Settings(ai_summary_enabled=True, ai_api_key=None)
    res_no_key = await maybe_polish_summary_with_ai(base_summary, no_key_settings)
    assert res_no_key.narrative_source == "deterministic"
    assert res_no_key.ai_fallback_reason is not None

    # 2. Enabled with API key, but HTTP client raises ConnectError -> deterministic fallback
    class FailingClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(httpx, "AsyncClient", FailingClient)
    enabled_settings = Settings(ai_summary_enabled=True, ai_api_key="test-key")
    res_failed = await maybe_polish_summary_with_ai(base_summary, enabled_settings)
    assert res_failed.narrative_source == "deterministic"
    assert "ConnectError" in (res_failed.ai_fallback_reason or "")
    assert res_failed.headline_metrics == base_summary.headline_metrics


def test_operational_dataset_detection_kpis_and_bottleneck_finding() -> None:
    df = pd.DataFrame(
        {
            "ticket_id": ["T-1", "T-2", "T-3", "T-4", "T-5", "T-6"],
            "status": ["Open", "Resolved", "Resolved", "Open", "Open", "Escalated"],
            "team": ["Tier 1", "Tier 1", "Tier 2", "Tier 2", "Tier 2", "Tier 2"],
            "resolution_hours": [4.0, 2.0, 6.0, 10.0, 12.0, 8.0],
        }
    )

    summary = _run_eda(df, filename="support_ops.csv").executive_summary

    assert summary.domain_context.domain == "operational"
    timing_metric = next(m for m in summary.headline_metrics if m.id == "metric-op-timing")
    items_metric = next(m for m in summary.headline_metrics if m.id == "metric-op-items")
    status_metric = next(m for m in summary.headline_metrics if m.id == "metric-op-status")

    assert timing_metric.value_formatted == "7"
    assert items_metric.value_formatted == "6"
    assert status_metric.value_formatted == "Open"
    assert any(f.id == "finding-operational-bottleneck" for f in summary.key_findings)


def test_weak_operational_single_column_does_not_overclassify() -> None:
    df = pd.DataFrame(
        {
            "status": ["Active", "Paused", "Active", "Active"],
            "score": [10.0, 20.0, 15.0, 25.0],
        }
    )

    summary = _run_eda(df, filename="misc.csv").executive_summary
    assert summary.domain_context.domain == "generic"
    assert not any(m.id == "metric-op-timing" for m in summary.headline_metrics)
