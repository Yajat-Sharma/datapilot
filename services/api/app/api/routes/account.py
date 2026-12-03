"""Account and billing endpoints: who am I, start a Pro checkout, Lemon Squeezy webhooks."""

import json
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel

from app.api.deps import require_user
from app.core.config import Settings, get_settings
from app.services.auth import CurrentUser
from app.services.billing import apply_webhook, create_checkout_url, signature_is_valid
from app.services.subscriptions import (
    Plan,
    SubscriptionStoreError,
    get_subscription,
    plan_for,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["account"])


class MeResponse(BaseModel):
    id: str
    email: str | None
    plan: Plan
    max_upload_mb: int
    subscription_status: str | None = None
    renews_at: str | None = None
    ends_at: str | None = None
    portal_url: str | None = None
    billing_enabled: bool = False


class CheckoutResponse(BaseModel):
    url: str


def _store_unavailable(exc: SubscriptionStoreError) -> HTTPException:
    logger.exception("Subscription store error")
    return HTTPException(
        status.HTTP_502_BAD_GATEWAY, "Couldn't load your plan right now. Try again in a moment."
    )


@router.get("/me", response_model=MeResponse)
async def read_me(
    user: CurrentUser = Depends(require_user),
    settings: Settings = Depends(get_settings),
) -> MeResponse:
    try:
        subscription = await get_subscription(user.id, settings)
    except SubscriptionStoreError as exc:
        raise _store_unavailable(exc) from exc
    plan = plan_for(subscription)
    return MeResponse(
        id=user.id,
        email=user.email,
        plan=plan,
        max_upload_mb=settings.pro_max_upload_mb if plan == "pro" else settings.free_max_upload_mb,
        subscription_status=subscription.status if subscription else None,
        renews_at=subscription.renews_at if subscription else None,
        ends_at=subscription.ends_at if subscription else None,
        portal_url=subscription.portal_url if subscription else None,
        billing_enabled=settings.billing_enabled,
    )


@router.post("/billing/checkout", response_model=CheckoutResponse)
async def start_checkout(
    user: CurrentUser = Depends(require_user),
    settings: Settings = Depends(get_settings),
) -> CheckoutResponse:
    if not settings.billing_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Upgrades aren't available yet.")
    try:
        subscription = await get_subscription(user.id, settings)
    except SubscriptionStoreError as exc:
        raise _store_unavailable(exc) from exc
    if plan_for(subscription) == "pro":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "You already have Pro. Manage your subscription from your account page.",
        )
    return CheckoutResponse(url=await create_checkout_url(user, settings))


@router.post("/billing/webhook")
async def lemonsqueezy_webhook(
    request: Request,
    x_signature: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not settings.billing_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Billing isn't set up.")
    raw_body = await request.body()
    if not signature_is_valid(raw_body, x_signature, settings.lemonsqueezy_webhook_secret or ""):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature.")
    try:
        payload = json.loads(raw_body)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid JSON.") from exc
    try:
        result = await apply_webhook(payload, settings)
    except SubscriptionStoreError as exc:
        # A 5xx makes Lemon Squeezy retry the webhook later.
        logger.exception("Couldn't store subscription webhook")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Try again later.") from exc
    return {"result": result}
