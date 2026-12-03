"""Pro subscriptions through Lemon Squeezy: start a checkout and apply its webhooks."""

import hashlib
import hmac
import logging

import httpx
from fastapi import HTTPException, status

from app.core.config import Settings
from app.services.auth import CurrentUser
from app.services.subscriptions import (
    is_valid_user_id,
    get_subscription,
    parse_timestamp,
    save_subscription,
)

logger = logging.getLogger(__name__)

LEMONSQUEEZY_API = "https://api.lemonsqueezy.com/v1"
TIMEOUT_SECONDS = 15.0
JSON_API = "application/vnd.api+json"

# Tests replace this with an httpx.MockTransport.
_transport: httpx.AsyncBaseTransport | None = None


async def create_checkout_url(user: CurrentUser, settings: Settings) -> str:
    """Create a one-off Lemon Squeezy checkout for this user and return its URL."""
    payload = {
        "data": {
            "type": "checkouts",
            "attributes": {
                "checkout_data": {
                    **({"email": user.email} if user.email else {}),
                    # Comes back in every subscription webhook, so we know whose plan it is.
                    "custom": {"user_id": user.id},
                },
                "product_options": {
                    "redirect_url": f"{settings.app_public_url.rstrip('/')}/account?upgraded=1",
                },
            },
            "relationships": {
                "store": {"data": {"type": "stores", "id": str(settings.lemonsqueezy_store_id)}},
                "variant": {"data": {"type": "variants", "id": str(settings.lemonsqueezy_variant_id)}},
            },
        }
    }
    try:
        async with httpx.AsyncClient(transport=_transport, timeout=TIMEOUT_SECONDS) as client:
            response = await client.post(
                f"{LEMONSQUEEZY_API}/checkouts",
                json=payload,
                headers={
                    "Accept": JSON_API,
                    "Content-Type": JSON_API,
                    "Authorization": f"Bearer {settings.lemonsqueezy_api_key}",
                },
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "Couldn't reach the payment provider. Try again in a moment."
        ) from exc
    if response.status_code != 201:
        logger.error("Lemon Squeezy checkout failed: %s %s", response.status_code, response.text[:500])
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "Couldn't start the checkout. Try again in a moment."
        )
    return response.json()["data"]["attributes"]["url"]


def signature_is_valid(raw_body: bytes, signature: str | None, secret: str) -> bool:
    if not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


async def apply_webhook(payload: dict, settings: Settings) -> str:
    """Store the subscription state carried by a Lemon Squeezy webhook. Returns what happened."""
    meta = payload.get("meta") or {}
    event = str(meta.get("event_name") or "")
    data = payload.get("data") or {}
    if not event.startswith("subscription_") or data.get("type") != "subscriptions":
        return "ignored"  # e.g. order_created, subscription_payment_success (an invoice)

    attrs = data.get("attributes") or {}
    if str(attrs.get("store_id")) != str(settings.lemonsqueezy_store_id):
        return "ignored"
    user_id = (meta.get("custom_data") or {}).get("user_id")
    if not is_valid_user_id(user_id):
        logger.warning("Subscription %s has no DataPilot user id; ignoring", data.get("id"))
        return "ignored"

    # Webhooks can arrive out of order: never let an older update overwrite a newer one.
    updated_at = attrs.get("updated_at")
    current = await get_subscription(str(user_id), settings)
    if current and current.ls_updated_at:
        newer, existing = parse_timestamp(updated_at), parse_timestamp(current.ls_updated_at)
        if newer and existing and newer < existing:
            return "stale"

    await save_subscription(
        {
            "user_id": str(user_id),
            "ls_subscription_id": str(data.get("id")),
            "ls_customer_id": str(attrs.get("customer_id") or ""),
            "variant_id": str(attrs.get("variant_id") or ""),
            "status": str(attrs.get("status") or ""),
            "renews_at": attrs.get("renews_at"),
            "ends_at": attrs.get("ends_at"),
            "portal_url": (attrs.get("urls") or {}).get("customer_portal"),
            "ls_updated_at": updated_at,
        },
        settings,
    )
    return "saved"
