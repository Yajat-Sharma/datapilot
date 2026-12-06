"""Application settings loaded from environment variables with safe defaults."""

from functools import lru_cache
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized configuration for the DataPilot backend."""

    app_name: str = "DataPilot API"
    app_version: str = "0.1.0"
    api_host: str = "127.0.0.1"
    api_port: int = 8000

    # Upload size limits in megabytes (CSV, Excel, PDF and Google Sheets imports), per plan.
    # Anyone without Pro, signed in or not, gets the free limit.
    free_max_upload_mb: int = Field(default=10, ge=1, le=500)
    pro_max_upload_mb: int = Field(default=25, ge=1, le=500)
    # Set per request from the caller's plan (see app/api/deps.py); never configure this directly.
    request_upload_limit_mb: int | None = Field(default=None, ge=1, le=500)

    # Number of rows returned in the upload preview.
    preview_row_limit: int = Field(default=10, ge=1, le=100)

    # Uploaded datasets live in memory only. They are dropped after this many idle minutes. The
    # least recently used are evicted once their tables together pass dataset_memory_budget_mb, or
    # once more than max_dataset_sessions are open. The budget keeps a small server (Render's free
    # tier has 512 MB) from running out of memory; raise it on a bigger instance.
    dataset_session_ttl_minutes: int = Field(default=240, ge=5, le=10080)
    max_dataset_sessions: int = Field(default=200, ge=1, le=5000)
    dataset_memory_budget_mb: int = Field(default=200, ge=10, le=64000)

    # How many heavy jobs (parsing, cleaning, insights, reports) run at the same time. Others wait
    # their turn instead of all loading data at once, which is what runs a small server out of memory.
    max_parallel_jobs: int = Field(default=2, ge=1, le=64)

    # Uploads and imports allowed per visitor (by IP address) in a 10-minute window. 0 turns it off.
    upload_rate_limit_per_10_min: int = Field(default=60, ge=0, le=10000)

    # Comma-separated list of allowed frontend origins for CORS.
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Optional AI explanation layer (never calculates metrics; deterministic fallback if unset/failing).
    ai_summary_enabled: bool = False
    ai_api_key: str | None = None
    ai_api_base_url: str = "https://api.openai.com/v1"
    ai_model: str = "gpt-4o-mini"
    ai_timeout_seconds: float = Field(default=8.0, ge=1.0, le=30.0)
    # End-of-dashboard AI review. Needs ai_api_key; sends computed summaries only, never rows.
    ai_review_enabled: bool = True
    ai_review_timeout_seconds: float = Field(default=20.0, ge=1.0, le=60.0)

    # Accounts (Supabase Auth + Postgres). Leave unset to run without accounts: everyone is Free.
    supabase_url: str | None = None
    supabase_service_role_key: str | None = None
    # Only for projects still signing tokens with the legacy shared secret (HS256).
    # Without it, tokens are checked against the project's public JWKS keys.
    supabase_jwt_secret: str | None = None

    # Pro subscriptions (Lemon Squeezy). Leave unset to hide upgrades.
    lemonsqueezy_api_key: str | None = None
    lemonsqueezy_store_id: str | None = None
    lemonsqueezy_variant_id: str | None = None
    lemonsqueezy_webhook_secret: str | None = None
    # Public URL of the web app, used for the post-checkout redirect.
    app_public_url: str = "http://localhost:3000"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def max_upload_size_mb(self) -> int:
        """Upload limit in force for this request (the free limit unless a plan raised it)."""
        return self.request_upload_limit_mb or self.free_max_upload_mb

    @property
    def auth_enabled(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_role_key)

    @property
    def billing_enabled(self) -> bool:
        return self.auth_enabled and bool(
            self.lemonsqueezy_api_key
            and self.lemonsqueezy_store_id
            and self.lemonsqueezy_variant_id
            and self.lemonsqueezy_webhook_secret
        )

    @property
    def max_upload_size_bytes(self) -> int:
        """Convert megabyte limit into exact bytes for streaming validation."""
        return self.max_upload_size_mb * 1024 * 1024

    @property
    def cors_origin_list(self) -> list[str]:
        """Parse comma-separated CORS origins into a clean list."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance so env files are parsed only once."""
    return Settings()
