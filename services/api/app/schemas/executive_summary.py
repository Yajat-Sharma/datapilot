"""Pydantic schemas for Phase 4 Executive Summary, smart domain insights, and AI fallback."""

from typing import Literal
from pydantic import BaseModel, Field

DatasetDomainType = Literal["sales", "customer", "financial", "operational", "generic"]


class DomainDetectionResult(BaseModel):
    """Detected structural domain of the dataset based strictly on present columns."""

    domain: DatasetDomainType
    domain_label: str
    confidence: Literal["high", "medium", "low"]
    matched_columns: dict[str, str] = Field(default_factory=dict)
    rationale: str


class KeyMetricHighlight(BaseModel):
    """Important numerical metric computed directly from real dataset columns."""

    id: str
    label: str
    value_formatted: str
    source_column: str | None = None
    context: str


class PlainFinding(BaseModel):
    """Plain-English insight backed by exact numbers and optional technical explanation."""

    id: str
    category: Literal[
        "overview",
        "metric",
        "relationship",
        "distribution",
        "outlier",
        "quality",
        "trend",
    ]
    confidence_type: Literal["confirmed_fact", "possible_interpretation"]
    headline: str
    plain_explanation: str
    supporting_values: list[str] = Field(default_factory=list)
    technical_explanation: str | None = None


class ExecutiveSummary(BaseModel):
    """Executive-summary-first plain-English layer built on top of verified EDA calculations."""

    dataset_overview: str
    domain_context: DomainDetectionResult
    headline_metrics: list[KeyMetricHighlight] = Field(default_factory=list)
    key_findings: list[PlainFinding] = Field(default_factory=list)
    quality_observations: list[str] = Field(default_factory=list)
    trends_and_patterns: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)
    narrative_source: Literal["deterministic", "ai_assisted"] = "deterministic"
    ai_fallback_reason: str | None = None
