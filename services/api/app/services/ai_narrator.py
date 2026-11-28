"""Optional AI explanation layer that rewrites verified summaries with strict deterministic fallback."""

import json

import httpx

from app.core.config import Settings
from app.schemas.executive_summary import ExecutiveSummary


async def maybe_polish_summary_with_ai(
    summary: ExecutiveSummary, settings: Settings
) -> ExecutiveSummary:
    """
    Optionally translate verified Python findings into clearer prose via an LLM API.

    The AI layer never calculates metrics and never invents numbers; if disabled, unconfigured,
    slow, unreachable, or returning invalid structure, it returns the deterministic summary.
    """
    if not settings.ai_summary_enabled:
        return summary

    if not settings.ai_api_key:
        return summary.model_copy(
            update={
                "narrative_source": "deterministic",
                "ai_fallback_reason": "AI summary is enabled but AI_API_KEY is not configured; using deterministic summary.",
            }
        )

    payload_facts = {
        "dataset_overview": summary.dataset_overview,
        "domain": summary.domain_context.domain_label,
        "findings": [
            {
                "id": f.id,
                "headline": f.headline,
                "plain_explanation": f.plain_explanation,
                "supporting_values": f.supporting_values,
            }
            for f in summary.key_findings
        ],
    }

    system_prompt = (
        "You translate verified data analysis facts into clear, non-technical English. "
        "NEVER invent numbers, columns, or causation. Preserve every number in supporting_values. "
        "Return strict JSON with keys: dataset_overview (string) and findings (array of {id, plain_explanation})."
    )

    try:
        async with httpx.AsyncClient(timeout=settings.ai_timeout_seconds) as client:
            response = await client.post(
                f"{settings.ai_api_base_url.rstrip('/')}/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.ai_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": settings.ai_model,
                    "temperature": 0.2,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": json.dumps(payload_facts)},
                    ],
                },
            )
            response.raise_for_status()
            raw = response.json()
            content_text = raw["choices"][0]["message"]["content"]
            parsed = json.loads(content_text)
    except Exception as exc:
        return summary.model_copy(
            update={
                "narrative_source": "deterministic",
                "ai_fallback_reason": f"AI service unavailable ({type(exc).__name__}); using deterministic summary.",
            }
        )

    if not isinstance(parsed, dict):
        return summary.model_copy(
            update={
                "narrative_source": "deterministic",
                "ai_fallback_reason": "AI response format invalid; using deterministic summary.",
            }
        )

    new_overview = parsed.get("dataset_overview")
    rewritten_map: dict[str, str] = {}
    for item in parsed.get("findings", []) if isinstance(parsed.get("findings"), list) else []:
        if (
            isinstance(item, dict)
            and isinstance(item.get("id"), str)
            and isinstance(item.get("plain_explanation"), str)
            and item["plain_explanation"].strip()
        ):
            rewritten_map[item["id"]] = item["plain_explanation"].strip()

    updated_findings = [
        f.model_copy(update={"plain_explanation": rewritten_map.get(f.id, f.plain_explanation)})
        for f in summary.key_findings
    ]

    return summary.model_copy(
        update={
            "dataset_overview": (
                new_overview.strip()
                if isinstance(new_overview, str) and new_overview.strip()
                else summary.dataset_overview
            ),
            "key_findings": updated_findings,
            "narrative_source": "ai_assisted",
            "ai_fallback_reason": None,
        }
    )
