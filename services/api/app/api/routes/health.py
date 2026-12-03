"""Health check endpoint."""

from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.schemas.upload import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return service health metadata so the frontend and monitors can verify availability."""
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        max_upload_mb=settings.free_max_upload_mb,
        pro_max_upload_mb=settings.pro_max_upload_mb,
        auth_enabled=settings.auth_enabled,
        billing_enabled=settings.billing_enabled,
    )
