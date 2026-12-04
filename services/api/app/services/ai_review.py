"""End-of-dashboard review.

Two layers:

1. Automatic checks. DataPilot re-checks its own numbers against each other (group totals add up,
   shares add up to 100%, averages sit inside each column's range, and so on). No AI, always runs.
2. An optional AI read. Only computed summaries are sent (totals, averages, top categories,
   findings and the results of the checks above), never rows from the file. The AI is told to
   point out contradictions or claims the numbers don't support, and never to invent numbers.
   If it isn't set up, is slow or replies badly, the automatic checks still stand on their own.
"""

from __future__ import annotations

import json
import math
import re
from typing import Any

import httpx

from app.core.config import Settings
from app.schemas.ai_review import AiReviewResponse, ReviewCheck, ReviewPoint
from app.schemas.eda import EdaReportResponse, GroupByResult

# Limits keep the summary small (cost, speed) and keep high-cardinality text out of it.
_MAX_NUMBER_COLUMNS = 15
_MAX_CATEGORY_COLUMNS = 15
_MAX_TOP_VALUES = 5
_MAX_GROUPS = 10
_MAX_CATEGORY_UNIQUE = 50
_MAX_POINTS = 6
_MAX_POINT_CHARS = 320
_MAX_SUMMARY_CHARS = 400
# A category is only shared when its values repeat: a column where most values are different
# (names, emails, notes) describes individual rows, not groups.
_MAX_CATEGORY_RATIO = 0.5

# Defence in depth: anything that still looks like an email address or a long number
# (phone, card, account) is masked before the summary leaves the server.
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_LONG_NUMBER = re.compile(r"(?<![\w.,])\+?\d(?: ?\d){8,}(?![\w.,])")

_SYSTEM_PROMPT = (
    "You review a data dashboard before a non-technical person relies on it. "
    "You get ONLY computed summaries of a file (counts, averages, totals, top categories, findings) "
    "and the results of automatic checks DataPilot already ran. You never see the rows. "
    "Look for: numbers that contradict each other, findings the numbers don't support, "
    "averages that could mislead (few rows, big outliers, skew), comparisons with too few rows "
    "to trust, and anything a careful analyst would flag before sharing. "
    "Rules: never invent numbers, columns or causes; only quote numbers that appear in the input; "
    "write short plain English with no jargon; if everything holds up, say so. "
    'Return strict JSON: {"verdict": "looks_right" | "worth_checking", '
    '"summary": one or two sentences, '
    '"points": [{"kind": "ok" | "check", "text": one sentence}] (at most 5)}.'
)


def _close(a: float, b: float) -> bool:
    return math.isclose(a, b, rel_tol=1e-3, abs_tol=0.01)


def _num(value: float | None, digits: int = 4) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(float(value), digits)


def _groupable_columns(report: EdaReportResponse) -> set[str]:
    return {
        c.column
        for c in report.categorical_analysis
        if c.cardinality_level not in ("empty", "constant", "identifier_like")
        and 2 <= c.unique_count <= _MAX_CATEGORY_UNIQUE
        and c.unique_count < c.count
        and c.cardinality_ratio <= _MAX_CATEGORY_RATIO
    }


def _chartable_numbers(report: EdaReportResponse) -> list:
    return [n for n in report.numeric_analysis if not n.is_identifier and n.count > 0]


def _comparisons(report: EdaReportResponse, focus: GroupByResult | None) -> list[GroupByResult]:
    seen: set[tuple[str, str]] = set()
    out: list[GroupByResult] = []
    for g in ([focus] if focus else []) + list(report.relationships.groupby_summaries):
        key = (g.group_column, g.metric_column)
        if key in seen or not g.groups:
            continue
        seen.add(key)
        out.append(g)
    return out


def run_consistency_checks(
    report: EdaReportResponse, focus: GroupByResult | None = None
) -> list[ReviewCheck]:
    """Cross-check the report's own numbers. Only checks that apply to this file are returned."""
    checks: list[ReviewCheck] = []
    overview = report.overview
    numbers = {n.column: n for n in report.numeric_analysis}

    # 1. Every column accounts for every row (filled + missing = rows).
    miscounted = [
        col.column
        for col in [*report.numeric_analysis, *report.categorical_analysis]
        if col.count + col.missing_count != overview.row_count
    ]
    checks.append(
        ReviewCheck(
            id="row_counts",
            label="Every column accounts for every row",
            passed=not miscounted,
            detail=(f"Counts don't match the {overview.row_count} rows in: {', '.join(miscounted)}" if miscounted else None),
        )
    )

    # 2. Group totals add up to the column total (only when every group is listed).
    group_problems: list[str] = []
    group_checked = 0
    for g in _comparisons(report, focus):
        metric = numbers.get(g.metric_column)
        if metric is None or metric.mean is None or len(g.groups) != g.total_groups:
            continue
        group_checked += 1
        rows = sum(row.count for row in g.groups)
        total = sum(row.count * (row.mean or 0.0) for row in g.groups)
        if rows != metric.count or not _close(total, metric.mean * metric.count):
            group_problems.append(f"{g.metric_column} by {g.group_column}")
    if group_checked:
        checks.append(
            ReviewCheck(
                id="group_totals",
                label="Group totals add up to the column total",
                passed=not group_problems,
                detail=(f"Doesn't add up: {', '.join(group_problems)}" if group_problems else None),
            )
        )

    # 3. Shares of each category add up to 100% (when every value is listed).
    share_problems: list[str] = []
    share_checked = 0
    for c in report.categorical_analysis:
        if not c.frequencies or c.unique_count > len(c.frequencies):
            continue
        share_checked += 1
        total_pct = sum(f.percentage for f in c.frequencies)
        if abs(total_pct - 100.0) > 0.05 * len(c.frequencies) + 0.01:
            share_problems.append(f"{c.column} ({total_pct:.1f}%)")
    if share_checked:
        checks.append(
            ReviewCheck(
                id="shares",
                label="Shares add up to 100%",
                passed=not share_problems,
                detail=(f"Off in: {', '.join(share_problems)}" if share_problems else None),
            )
        )

    # 4. Averages and middle values sit inside each column's range.
    range_problems: list[str] = []
    for n in _chartable_numbers(report):
        if n.min is None or n.max is None:
            continue
        lo, hi = n.min - 1e-9, n.max + 1e-9
        inside = all(v is None or lo <= v <= hi for v in (n.mean, n.median, n.q1, n.q3))
        ordered = n.q1 is None or n.median is None or n.q3 is None or n.q1 <= n.median <= n.q3
        if not (inside and ordered):
            range_problems.append(n.column)
    if _chartable_numbers(report):
        checks.append(
            ReviewCheck(
                id="ranges",
                label="Averages sit inside each column's lowest and highest value",
                passed=not range_problems,
                detail=(f"Out of range in: {', '.join(range_problems)}" if range_problems else None),
            )
        )

    # 5. The spread charts count every value once.
    spread_problems = [
        n.column
        for n in _chartable_numbers(report)
        if n.distribution.bins and sum(b.count for b in n.distribution.bins) != n.count
    ]
    if any(n.distribution.bins for n in _chartable_numbers(report)):
        checks.append(
            ReviewCheck(
                id="spread_counts",
                label="The spread charts count every value once",
                passed=not spread_problems,
                detail=(f"Miscounted in: {', '.join(spread_problems)}" if spread_problems else None),
            )
        )

    # 6. Headline totals and averages never add up an ID column (counting IDs is fine).
    id_columns = {n.column for n in report.numeric_analysis if n.is_identifier}
    id_headlines = [
        m.label
        for m in report.executive_summary.headline_metrics
        if m.source_column in id_columns and ("total" in m.id or "avg" in m.id or "average" in m.id)
    ]
    checks.append(
        ReviewCheck(
            id="no_ids",
            label="ID columns aren't added up as numbers",
            passed=not id_headlines,
            detail=(f"Headline built from an ID column: {', '.join(id_headlines)}" if id_headlines else None),
        )
    )

    # 7. The cleaned file has no repeated rows left.
    if overview.is_cleaned_file:
        checks.append(
            ReviewCheck(
                id="no_duplicates",
                label="The cleaned file has no repeated rows",
                passed=overview.duplicate_row_count == 0,
                detail=(
                    f"{overview.duplicate_row_count} repeated rows remain"
                    if overview.duplicate_row_count
                    else None
                ),
            )
        )
    return checks


def build_shared_summary(
    report: EdaReportResponse, checks: list[ReviewCheck], focus: GroupByResult | None = None
) -> dict[str, Any]:
    """The only thing the AI ever sees: computed summaries, never rows from the file."""
    overview = report.overview
    summary = report.executive_summary
    groupable = _groupable_columns(report)

    comparisons = []
    for g in _comparisons(report, focus):
        if g.group_column not in groupable:
            continue
        comparisons.append(
            {
                "split_by": g.group_column,
                "number": g.metric_column,
                "groups_in_file": g.total_groups,
                "groups": [
                    {
                        "group": row.group_value,
                        "rows": row.count,
                        "average": _num(row.mean),
                        "total": _num((row.mean or 0.0) * row.count, 2),
                        "lowest": _num(row.min),
                        "highest": _num(row.max),
                    }
                    for row in g.groups[:_MAX_GROUPS]
                ],
            }
        )

    return _scrub({
        "file": {
            "rows": overview.row_count,
            "columns": overview.column_count,
            "is_cleaned_file": overview.is_cleaned_file,
            "missing_cells": overview.missing_cell_count,
            "repeated_rows": overview.duplicate_row_count,
        },
        "headline_numbers": [
            {"label": m.label, "value": m.value_formatted, "context": m.context}
            for m in summary.headline_metrics
        ],
        "findings": [
            {"headline": f.headline, "explanation": f.plain_explanation, "numbers": f.supporting_values}
            for f in summary.key_findings
        ],
        "number_columns": [
            {
                "column": n.column,
                "filled": n.count,
                "missing": n.missing_count,
                "average": _num(n.mean),
                "middle_value": _num(n.median),
                "lowest": _num(n.min),
                "highest": _num(n.max),
                "unusual_values": n.outliers.iqr_outlier_count,
            }
            for n in _chartable_numbers(report)[:_MAX_NUMBER_COLUMNS]
        ],
        "category_columns": [
            {
                "column": c.column,
                "distinct_values": c.unique_count,
                "top_values": [
                    {"value": f.value, "rows": f.count, "share_pct": f.percentage}
                    for f in c.frequencies[:_MAX_TOP_VALUES]
                    if f.count >= 2
                ],
            }
            for c in report.categorical_analysis
            if c.column in groupable
        ][:_MAX_CATEGORY_COLUMNS],
        "comparisons": comparisons,
        "linked_numbers": [
            {
                "a": p.column_a,
                "b": p.column_b,
                "strength": p.strength,
                "direction": p.direction,
                "r": _num(p.pearson_r, 3),
                "pairs": p.pair_count,
            }
            for p in report.correlations.top_relationships[:5]
            if p.strength in ("strong", "moderate")
        ],
        "automatic_checks": [
            {"check": c.label, "passed": c.passed, **({"detail": c.detail} if c.detail else {})}
            for c in checks
        ],
    })


def _scrub(value: Any) -> Any:
    """Mask email addresses and long digit runs in every string of the summary."""
    if isinstance(value, str):
        return _LONG_NUMBER.sub("[hidden]", _EMAIL.sub("[hidden]", value))
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    if isinstance(value, dict):
        return {k: _scrub(v) for k, v in value.items()}
    return value


def _checks_only(
    checks: list[ReviewCheck], shared: dict[str, Any], ai_status: str, note: str | None, model: str | None
) -> AiReviewResponse:
    failed = [c for c in checks if not c.passed]
    return AiReviewResponse(
        ai_status=ai_status,  # type: ignore[arg-type]
        verdict="worth_checking" if failed else "looks_right",
        summary=(
            f"{len(failed)} of {len(checks)} automatic checks need a look."
            if failed
            else f"All {len(checks)} automatic checks passed."
        ),
        points=[],
        checks=checks,
        model=model,
        note=note,
        shared_summary=shared,
    )


def _parse_ai_reply(parsed: Any) -> tuple[str, str, list[ReviewPoint]] | None:
    if not isinstance(parsed, dict):
        return None
    verdict = parsed.get("verdict")
    summary = parsed.get("summary")
    if verdict not in ("looks_right", "worth_checking") or not isinstance(summary, str) or not summary.strip():
        return None
    points: list[ReviewPoint] = []
    for item in parsed.get("points") if isinstance(parsed.get("points"), list) else []:
        if (
            isinstance(item, dict)
            and item.get("kind") in ("ok", "check")
            and isinstance(item.get("text"), str)
            and item["text"].strip()
        ):
            points.append(ReviewPoint(kind=item["kind"], text=item["text"].strip()[:_MAX_POINT_CHARS]))
        if len(points) >= _MAX_POINTS:
            break
    return verdict, summary.strip()[:_MAX_SUMMARY_CHARS], points


async def review_report(
    report: EdaReportResponse, settings: Settings, focus: GroupByResult | None = None
) -> AiReviewResponse:
    """Run the automatic checks, then (if set up) ask the AI to read the summaries."""
    checks = run_consistency_checks(report, focus)
    shared = build_shared_summary(report, checks, focus)

    if not settings.ai_review_enabled or not settings.ai_api_key:
        return _checks_only(
            checks, shared, "not_configured", "AI review isn't switched on for this DataPilot server.", None
        )

    try:
        async with httpx.AsyncClient(timeout=settings.ai_review_timeout_seconds) as client:
            response = await client.post(
                f"{settings.ai_api_base_url.rstrip('/')}/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.ai_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": settings.ai_model,
                    "temperature": 0.1,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": _SYSTEM_PROMPT},
                        {"role": "user", "content": json.dumps(shared, ensure_ascii=False)},
                    ],
                },
            )
            response.raise_for_status()
            raw = response.json()
    except Exception:
        return _checks_only(
            checks,
            shared,
            "failed",
            "The AI reviewer couldn't be reached, so only the automatic checks ran.",
            settings.ai_model,
        )

    try:
        parsed = _parse_ai_reply(json.loads(raw["choices"][0]["message"]["content"]))
    except Exception:
        parsed = None
    if parsed is None:
        return _checks_only(
            checks,
            shared,
            "failed",
            "The AI reviewer's reply couldn't be read, so only the automatic checks ran.",
            settings.ai_model,
        )

    verdict, summary, points = parsed
    # A failed automatic check always wins over an AI that says everything looks right.
    if any(not c.passed for c in checks):
        verdict = "worth_checking"
    return AiReviewResponse(
        ai_status="done",
        verdict=verdict,  # type: ignore[arg-type]
        summary=summary,
        points=points,
        checks=checks,
        model=settings.ai_model,
        note=None,
        shared_summary=shared,
    )
