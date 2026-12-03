"""FastAPI application entry point for DataPilot."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.account import router as account_router
from app.api.routes.contracts import router as contracts_router
from app.api.routes.datasets import router as datasets_router
from app.api.routes.eda import router as eda_router
from app.api.routes.health import router as health_router
from app.api.routes.monthly import router as monthly_router
from app.api.routes.upload import router as upload_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers


def create_app() -> FastAPI:
    """Application factory that wires middleware, routes, and exception handlers."""
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Automated CSV cleaning and exploratory data analysis API (Phase 1).",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(upload_router)
    app.include_router(datasets_router)
    app.include_router(eda_router)
    app.include_router(contracts_router)
    app.include_router(account_router)
    app.include_router(monthly_router)

    return app


app = create_app()
