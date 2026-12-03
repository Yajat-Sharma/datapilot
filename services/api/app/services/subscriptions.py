"""Who has Pro: the `subscriptions` table in Supabase, read and written through its REST API.

The backend uses the project's service-role key. Row-level security is on with no policies
(see supabase/schema.sql), so browsers can never read or change this table themselves.
"""

import datetime as dt
import logging
import uuid
from dataclasses import dataclass
from typing import Literal

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)

Plan = Literal["free", "pro"]
# Statuses that keep Pro on. "past_due" keeps it while Lemon Squeezy retries the card.
PRO_STATUSES = {"active", "on_trial", "past_due"}
TIMEOUT_SECONDS = 10.0

# Tests replace this with an httpx.MockTransport.
_transport: httpx.AsyncBaseTransport | None = None


class SubscriptionStoreError(Exception):
    """Supabase could not be reached or refused the request."""


@dataclass(frozen=True)
class Subscription:
    user_id: str
    status: str
    renews_at: str | None = None
    ends_at: str | None = None
    portal_url: str | None = None
    ls_subscription_id: str | None = None
    ls_updated_at: str | None = None


def parse_timestamp(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.UTC)


def plan_for(subscription: Subscription | None, now: dt.datetime | None = None) -> Plan:
    """Pro while the subscription is live, or cancelled but paid up until `ends_at`."""
    if subscription is None:
        return "free"
    if subscription.status in PRO_STATUSES:
        return "pro"
    if subscription.status == "cancelled":
        ends_at = parse_timestamp(subscription.ends_at)
        if ends_at and ends_at > (now or dt.datetime.now(dt.UTC)):
            return "pro"
    return "free"


def is_valid_user_id(value: object) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


def _rest_url(settings: Settings) -> str:
    return f"{(settings.supabase_url or '').rstrip('/')}/rest/v1/subscriptions"


def _headers(settings: Settings) -> dict[str, str]:
    key = settings.supabase_service_role_key or ""
    return {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"}


async def get_subscription(user_id: str, settings: Settings) -> Subscription | None:
    if not is_valid_user_id(user_id):
        return None
    try:
        async with httpx.AsyncClient(transport=_transport, timeout=TIMEOUT_SECONDS) as client:
            response = await client.get(
                _rest_url(settings),
                params={"user_id": f"eq.{user_id}", "select": "*"},
                headers=_headers(settings),
            )
    except httpx.HTTPError as exc:
        raise SubscriptionStoreError("Couldn't reach the accounts database.") from exc
    if response.status_code != 200:
        logger.error("Supabase subscriptions read failed: %s %s", response.status_code, response.text[:300])
        raise SubscriptionStoreError("The accounts database refused the request.")
    rows = response.json()
    if not rows:
        return None
    row = rows[0]
    return Subscription(
        user_id=row["user_id"],
        status=row.get("status") or "",
        renews_at=row.get("renews_at"),
        ends_at=row.get("ends_at"),
        portal_url=row.get("portal_url"),
        ls_subscription_id=row.get("ls_subscription_id"),
        ls_updated_at=row.get("ls_updated_at"),
    )


async def save_subscription(row: dict, settings: Settings) -> None:
    """Insert or update the user's subscription row (one row per user)."""
    try:
        async with httpx.AsyncClient(transport=_transport, timeout=TIMEOUT_SECONDS) as client:
            response = await client.post(
                _rest_url(settings),
                params={"on_conflict": "user_id"},
                json=row,
                headers={
                    **_headers(settings),
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates,return=minimal",
                },
            )
    except httpx.HTTPError as exc:
        raise SubscriptionStoreError("Couldn't reach the accounts database.") from exc
    if response.status_code not in (200, 201, 204):
        logger.error("Supabase subscriptions write failed: %s %s", response.status_code, response.text[:300])
        raise SubscriptionStoreError("The accounts database refused the update.")
