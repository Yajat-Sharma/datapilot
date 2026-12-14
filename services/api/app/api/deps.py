"""Shared request dependencies: the signed-in user and the upload limit their plan allows."""

import logging
from collections.abc import AsyncIterator

from math import ceil

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings
from app.core.exceptions import FileTooLargeError
from app.services.auth import CurrentUser, verify_access_token
from app.services.rate_limit import client_key, get_sheet_listing_limiter, get_upload_limiter
from app.services.subscriptions import (
    Plan,
    SubscriptionStoreError,
    get_subscription,
    plan_for,
)

logger = logging.getLogger(__name__)
_bearer = HTTPBearer(auto_error=False)


async def optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    settings: Settings = Depends(get_settings),
) -> CurrentUser | None:
    """The signed-in user, or None for anonymous requests (or when accounts are off)."""
    if credentials is None or not settings.auth_enabled:
        return None
    return await verify_access_token(credentials.credentials, settings)


async def require_user(
    user: CurrentUser | None = Depends(optional_user),
    settings: Settings = Depends(get_settings),
) -> CurrentUser:
    if not settings.auth_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Accounts aren't set up on this server.")
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign in to continue.")
    return user


async def current_plan(user: CurrentUser | None, settings: Settings) -> Plan:
    if user is None:
        return "free"
    try:
        return plan_for(await get_subscription(user.id, settings))
    except SubscriptionStoreError:
        # Fail closed to Free: an outage must never hand out Pro, and Free uploads still work.
        logger.exception("Plan lookup failed for user %s; using the free limit", user.id)
        return "free"


async def upload_settings(
    user: CurrentUser | None = Depends(optional_user),
    settings: Settings = Depends(get_settings),
) -> AsyncIterator[Settings]:
    """Settings carrying this caller's upload limit; adds an upgrade hint to size errors."""
    plan = await current_plan(user, settings)
    limit = settings.pro_max_upload_mb if plan == "pro" else settings.free_max_upload_mb
    try:
        yield settings.model_copy(update={"request_upload_limit_mb": limit})
    except FileTooLargeError as exc:
        if plan == "free" and settings.billing_enabled and settings.pro_max_upload_mb > limit:
            raise FileTooLargeError(
                f"{exc.message} Pro allows files up to {settings.pro_max_upload_mb} MB."
            ) from exc
        raise


def upload_rate_limit(request: Request) -> None:
    """Refuse an upload or import when this visitor has sent too many recently."""
    _raise_if_limited(get_upload_limiter().hit(client_key(request)))


def sheet_listing_rate_limit(request: Request) -> None:
    """Refuse listing workbook sheets when this visitor has listed too many recently."""
    _raise_if_limited(get_sheet_listing_limiter().hit(client_key(request)))


def _raise_if_limited(wait_seconds: float | None) -> None:
    if wait_seconds is not None:
        minutes = max(1, ceil(wait_seconds / 60))
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"You've uploaded a lot of files in the last few minutes. Try again in {minutes} "
            f"minute{'s' if minutes != 1 else ''}.",
            headers={"Retry-After": str(ceil(wait_seconds))},
        )
