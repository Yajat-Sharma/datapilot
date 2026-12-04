"""Schemas for the end-of-dashboard review: automatic consistency checks plus an optional AI read."""

from typing import Any, Literal

from pydantic import BaseModel, Field


class AiReviewRequest(BaseModel):
    """What the person is looking at, so the review also covers that comparison."""

    metric: str | None = Field(default=None, max_length=200)
    group_by: str | None = Field(default=None, max_length=200)


class ReviewCheck(BaseModel):
    """One automatic check DataPilot runs on its own numbers (no AI involved)."""

    id: str
    label: str
    passed: bool
    detail: str | None = None


class ReviewPoint(BaseModel):
    """One remark from the AI reviewer."""

    kind: Literal["ok", "check"]
    text: str


class AiReviewResponse(BaseModel):
    """Result of a review. The automatic checks always run; the AI part only when it is set up."""

    ai_status: Literal["done", "not_configured", "failed"]
    verdict: Literal["looks_right", "worth_checking"]
    summary: str
    points: list[ReviewPoint] = Field(default_factory=list)
    checks: list[ReviewCheck] = Field(default_factory=list)
    model: str | None = None
    note: str | None = None
    # Exactly what was (or would be) sent to the AI: computed summaries only, never rows.
    shared_summary: dict[str, Any] = Field(default_factory=dict)
