"""Free vs Pro: token checks, plan-based upload limits, Lemon Squeezy checkout and webhooks."""

import datetime as dt
import hashlib
import hmac
import json
import time
import uuid
from urllib.parse import parse_qs

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app
from app.services import billing, subscriptions
from app.services.subscriptions import Subscription, plan_for

SUPABASE_URL = "https://proj.supabase.co"
JWT_SECRET = "test-jwt-secret-that-is-long-enough-for-hs256"
WEBHOOK_SECRET = "whsec-test"
STORE_ID = "1234"
USER_ID = str(uuid.uuid4())

client = TestClient(app)


def make_settings(**overrides) -> Settings:
    values = dict(
        free_max_upload_mb=1,
        pro_max_upload_mb=2,
        supabase_url=SUPABASE_URL,
        supabase_service_role_key="service-key",
        supabase_jwt_secret=JWT_SECRET,
        lemonsqueezy_api_key="ls-key",
        lemonsqueezy_store_id=STORE_ID,
        lemonsqueezy_variant_id="5678",
        lemonsqueezy_webhook_secret=WEBHOOK_SECRET,
        app_public_url="https://datapilot.example",
    )
    values.update(overrides)
    return Settings(**values)


def token_for(user_id: str = USER_ID, *, expires_in: int = 3600, secret: str = JWT_SECRET, **claims) -> str:
    payload = {
        "sub": user_id,
        "email": "analyst@example.com",
        "aud": "authenticated",
        "iss": f"{SUPABASE_URL}/auth/v1",
        "exp": int(time.time()) + expires_in,
        **claims,
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def auth(token: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {token or token_for()}"}


class FakeSupabase:
    """In-memory stand-in for the `subscriptions` table behind PostgREST."""

    def __init__(self) -> None:
        self.rows: dict[str, dict] = {}
        self.fail = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        assert request.headers["apikey"] == "service-key"
        if self.fail:
            return httpx.Response(500, json={"message": "down"})
        if request.method == "GET":
            user_id = parse_qs(request.url.query.decode())["user_id"][0].removeprefix("eq.")
            row = self.rows.get(user_id)
            return httpx.Response(200, json=[row] if row else [])
        if request.method == "POST":
            row = json.loads(request.content)
            self.rows[row["user_id"]] = {**self.rows.get(row["user_id"], {}), **row}
            return httpx.Response(201)
        return httpx.Response(405)


@pytest.fixture
def accounts(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setattr(subscriptions, "_transport", httpx.MockTransport(fake.handler))
    app.dependency_overrides[get_settings] = lambda: make_settings()
    yield fake
    app.dependency_overrides.clear()


def csv_of_size(megabytes: float) -> bytes:
    line = b"1,abcdefghijklmnopqrstuvwxyz0123456789\n"
    return b"id,text\n" + line * int(megabytes * 1024 * 1024 / len(line))


def upload(body: bytes, headers: dict[str, str] | None = None):
    return client.post("/api/upload", files={"file": ("data.csv", body, "text/csv")}, headers=headers or {})


# --- plan rule -------------------------------------------------------------------------------

def test_plan_rule() -> None:
    now = dt.datetime(2026, 12, 1, tzinfo=dt.UTC)
    assert plan_for(None, now) == "free"
    for status in ("active", "on_trial", "past_due"):
        assert plan_for(Subscription(USER_ID, status), now) == "pro"
    for status in ("expired", "unpaid", "paused"):
        assert plan_for(Subscription(USER_ID, status), now) == "free"
    assert plan_for(Subscription(USER_ID, "cancelled", ends_at="2026-12-20T00:00:00.000000Z"), now) == "pro"
    assert plan_for(Subscription(USER_ID, "cancelled", ends_at="2026-11-20T00:00:00Z"), now) == "free"


# --- tokens ----------------------------------------------------------------------------------

def test_me_requires_a_valid_token(accounts) -> None:
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/me", headers=auth("not-a-jwt")).status_code == 401
    assert client.get("/api/me", headers=auth(token_for(expires_in=-60))).status_code == 401
    assert client.get("/api/me", headers=auth(token_for(secret="some-other-secret-value-xxxxxxxx"))).status_code == 401
    assert client.get("/api/me", headers=auth(token_for(aud="anon"))).status_code == 401

    response = client.get("/api/me", headers=auth())
    assert response.status_code == 200, response.text
    assert response.json()["plan"] == "free"
    assert response.json()["max_upload_mb"] == 1
    assert response.json()["email"] == "analyst@example.com"


def test_accounts_off_means_everyone_is_free() -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(free_max_upload_mb=1)
    try:
        assert client.get("/api/me", headers=auth()).status_code == 503
        health = client.get("/health").json()
        assert health["auth_enabled"] is False and health["billing_enabled"] is False
        # A token is simply ignored, and uploads still work under the free limit.
        assert upload(csv_of_size(0.2), auth("whatever")).status_code == 200
    finally:
        app.dependency_overrides.clear()


# --- upload limits ---------------------------------------------------------------------------

def test_free_and_anonymous_users_get_the_free_limit_with_an_upgrade_hint(accounts) -> None:
    body = csv_of_size(1.5)
    for headers in (None, auth()):
        response = upload(body, headers)
        assert response.status_code == 413
        assert "1 MB" in response.json()["detail"]
        assert "Pro allows files up to 2 MB" in response.json()["detail"]
    assert upload(csv_of_size(0.5)).status_code == 200


def test_pro_users_get_the_pro_limit(accounts) -> None:
    accounts.rows[USER_ID] = {"user_id": USER_ID, "status": "active"}
    response = upload(csv_of_size(1.5), auth())
    assert response.status_code == 200, response.text

    too_big = upload(csv_of_size(2.5), auth())
    assert too_big.status_code == 413
    assert "Pro allows" not in too_big.json()["detail"]


def test_plan_lookup_outage_falls_back_to_free(accounts) -> None:
    accounts.rows[USER_ID] = {"user_id": USER_ID, "status": "active"}
    accounts.fail = True
    assert upload(csv_of_size(1.5), auth()).status_code == 413
    assert upload(csv_of_size(0.5), auth()).status_code == 200
    assert client.get("/api/me", headers=auth()).status_code == 502


def test_health_reports_both_limits(accounts) -> None:
    health = client.get("/health").json()
    assert health["max_upload_mb"] == 1
    assert health["pro_max_upload_mb"] == 2
    assert health["auth_enabled"] is True and health["billing_enabled"] is True


# --- checkout --------------------------------------------------------------------------------

def test_checkout_carries_the_user_id(accounts, monkeypatch) -> None:
    sent: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url == "https://api.lemonsqueezy.com/v1/checkouts"
        assert request.headers["authorization"] == "Bearer ls-key"
        sent.append(json.loads(request.content))
        return httpx.Response(201, json={"data": {"attributes": {"url": "https://pay.example/c/abc"}}})

    monkeypatch.setattr(billing, "_transport", httpx.MockTransport(handler))
    response = client.post("/api/billing/checkout", headers=auth())
    assert response.status_code == 200, response.text
    assert response.json() == {"url": "https://pay.example/c/abc"}

    data = sent[0]["data"]
    assert data["attributes"]["checkout_data"]["custom"] == {"user_id": USER_ID}
    assert data["attributes"]["checkout_data"]["email"] == "analyst@example.com"
    assert data["attributes"]["product_options"]["redirect_url"] == "https://datapilot.example/account?upgraded=1"
    assert data["relationships"]["variant"]["data"]["id"] == "5678"
    assert data["relationships"]["store"]["data"]["id"] == STORE_ID


def test_checkout_needs_sign_in_and_refuses_existing_pro(accounts) -> None:
    assert client.post("/api/billing/checkout").status_code == 401
    accounts.rows[USER_ID] = {"user_id": USER_ID, "status": "active"}
    assert client.post("/api/billing/checkout", headers=auth()).status_code == 409


# --- webhooks --------------------------------------------------------------------------------

def subscription_event(event: str, status: str, *, user_id: str = USER_ID, updated_at: str = "2026-12-01T10:00:00.000000Z", ends_at=None, store_id=STORE_ID) -> dict:
    return {
        "meta": {"event_name": event, "custom_data": {"user_id": user_id}},
        "data": {
            "type": "subscriptions",
            "id": "sub_1",
            "attributes": {
                "store_id": int(store_id),
                "customer_id": 99,
                "variant_id": 5678,
                "status": status,
                "renews_at": "2027-01-01T10:00:00.000000Z",
                "ends_at": ends_at,
                "updated_at": updated_at,
                "urls": {"customer_portal": "https://pay.example/portal"},
            },
        },
    }


def send_webhook(payload: dict, secret: str = WEBHOOK_SECRET):
    body = json.dumps(payload).encode()
    signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post(
        "/api/billing/webhook",
        content=body,
        headers={"X-Signature": signature, "Content-Type": "application/json"},
    )


def test_webhook_turns_pro_on_and_off(accounts) -> None:
    response = send_webhook(subscription_event("subscription_created", "active"))
    assert response.status_code == 200 and response.json() == {"result": "saved"}
    me = client.get("/api/me", headers=auth()).json()
    assert me["plan"] == "pro" and me["max_upload_mb"] == 2
    assert me["portal_url"] == "https://pay.example/portal"

    send_webhook(subscription_event("subscription_expired", "expired", updated_at="2026-12-05T10:00:00Z"))
    assert client.get("/api/me", headers=auth()).json()["plan"] == "free"


def test_webhook_ignores_older_updates(accounts) -> None:
    send_webhook(subscription_event("subscription_expired", "expired", updated_at="2026-12-05T10:00:00Z"))
    late = send_webhook(subscription_event("subscription_created", "active", updated_at="2026-12-01T10:00:00Z"))
    assert late.json() == {"result": "stale"}
    assert accounts.rows[USER_ID]["status"] == "expired"


def test_webhook_rejects_bad_signatures_and_ignores_foreign_events(accounts) -> None:
    assert send_webhook(subscription_event("subscription_created", "active"), secret="wrong").status_code == 401
    assert client.post("/api/billing/webhook", content=b"{}").status_code == 401
    assert accounts.rows == {}

    assert send_webhook(subscription_event("subscription_created", "active", store_id="999")).json() == {"result": "ignored"}
    assert send_webhook(subscription_event("subscription_created", "active", user_id="not-a-uuid")).json() == {"result": "ignored"}
    assert send_webhook({"meta": {"event_name": "order_created"}, "data": {"type": "orders"}}).json() == {"result": "ignored"}
    assert accounts.rows == {}


def test_asymmetric_tokens_are_checked_against_jwks(accounts, monkeypatch) -> None:
    from cryptography.hazmat.primitives.asymmetric import ec

    from app.services import auth as auth_module

    private_key = ec.generate_private_key(ec.SECP256R1())

    class FakeJwks:
        def get_signing_key_from_jwt(self, _token: str):
            return type("Key", (), {"key": private_key.public_key()})()

    monkeypatch.setattr(auth_module, "_jwks_client", lambda _settings: FakeJwks())
    claims = {
        "sub": USER_ID,
        "aud": "authenticated",
        "iss": f"{SUPABASE_URL}/auth/v1",
        "exp": int(time.time()) + 600,
    }
    good = jwt.encode(claims, private_key, algorithm="ES256", headers={"kid": "k1"})
    assert client.get("/api/me", headers=auth(good)).status_code == 200

    other_key = ec.generate_private_key(ec.SECP256R1())
    forged = jwt.encode(claims, other_key, algorithm="ES256", headers={"kid": "k1"})
    assert client.get("/api/me", headers=auth(forged)).status_code == 401
