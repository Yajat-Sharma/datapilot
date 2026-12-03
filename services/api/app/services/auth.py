"""Verify Supabase access tokens sent by the web app as `Authorization: Bearer <token>`.

Tokens are checked against the project's public signing keys (JWKS). Projects that still sign
with the legacy shared secret can set SUPABASE_JWT_SECRET to verify HS256 tokens instead.
"""

from dataclasses import dataclass

import jwt
from fastapi import HTTPException, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings

AUDIENCE = "authenticated"
ASYMMETRIC_ALGORITHMS = ["ES256", "RS256"]
SESSION_EXPIRED_MESSAGE = "Your sign-in has expired. Sign in again."

_jwks_clients: dict[str, jwt.PyJWKClient] = {}


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str | None


def _issuer(settings: Settings) -> str:
    return f"{(settings.supabase_url or '').rstrip('/')}/auth/v1"


def _jwks_client(settings: Settings) -> jwt.PyJWKClient:
    url = f"{_issuer(settings)}/.well-known/jwks.json"
    client = _jwks_clients.get(url)
    if client is None:
        # Keys are cached in memory, so JWKS is fetched once, not on every request.
        client = jwt.PyJWKClient(url, cache_keys=True, lifespan=3600, timeout=10)
        _jwks_clients[url] = client
    return client


def _decode(token: str, settings: Settings) -> dict:
    header = jwt.get_unverified_header(token)
    common = {"audience": AUDIENCE, "issuer": _issuer(settings), "options": {"require": ["exp", "sub"]}}
    if header.get("alg") == "HS256":
        if not settings.supabase_jwt_secret:
            raise jwt.InvalidTokenError("HS256 tokens need SUPABASE_JWT_SECRET")
        return jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], **common)
    signing_key = _jwks_client(settings).get_signing_key_from_jwt(token)
    return jwt.decode(token, signing_key.key, algorithms=ASYMMETRIC_ALGORITHMS, **common)


async def verify_access_token(token: str, settings: Settings) -> CurrentUser:
    """Return the signed-in user for a valid token, or raise 401."""
    try:
        # JWKS lookups may hit the network on first use, so keep them off the event loop.
        claims = await run_in_threadpool(_decode, token, settings)
    except (jwt.PyJWTError, jwt.PyJWKClientError) as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, SESSION_EXPIRED_MESSAGE) from exc
    return CurrentUser(id=str(claims["sub"]), email=claims.get("email"))
