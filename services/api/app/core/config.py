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

    # Maximum upload size in megabytes, for CSV, Excel, PDF and Google Sheets imports.
    max_upload_size_mb: int = Field(default=25, ge=1, le=500)

    # Number of rows returned in the upload preview.
    preview_row_limit: int = Field(default=10, ge=1, le=100)

    # Uploaded datasets live in memory only. They are dropped after this many idle minutes, and the
    # oldest are evicted once more than max_dataset_sessions are open.
    dataset_session_ttl_minutes: int = Field(default=240, ge=5, le=10080)
    max_dataset_sessions: int = Field(default=20, ge=1, le=500)

    # Comma-separated list of allowed frontend origins for CORS.
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Optional AI explanation layer (never calculates metrics; deterministic fallback if unset/failing).
    ai_summary_enabled: bool = False
    ai_api_key: str | None = None
    ai_api_base_url: str = "https://api.openai.com/v1"
    ai_model: str = "gpt-4o-mini"
    ai_timeout_seconds: float = Field(default=8.0, ge=1.0, le=30.0)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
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
