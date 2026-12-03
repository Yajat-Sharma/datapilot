"""Monthly checks: save a cleaned file as a reusable check, and run it on next month's export."""

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool

from app.schemas.monthly import (
    CreateMonthlyCheckRequest,
    CreateMonthlyCheckResponse,
    MonthlyCheckReport,
    RunMonthlyCheckRequest,
)
from app.services.dataset_store import DatasetStore, get_dataset_store
from app.services.monthly_check import create_definition, run_check

router = APIRouter(prefix="/api/monthly-checks", tags=["monthly-checks"])


@router.post("", response_model=CreateMonthlyCheckResponse)
async def create_monthly_check(
    body: CreateMonthlyCheckRequest,
    store: DatasetStore = Depends(get_dataset_store),
) -> CreateMonthlyCheckResponse:
    """Turn the current (cleaned) version of a dataset into a check definition and baseline."""
    session = store.get_session(body.dataset_id)
    return await run_in_threadpool(create_definition, session, body.name)


@router.post("/run", response_model=MonthlyCheckReport)
async def run_monthly_check(
    body: RunMonthlyCheckRequest,
    store: DatasetStore = Depends(get_dataset_store),
) -> MonthlyCheckReport:
    """Re-apply the saved fixes to a newly uploaded dataset and report what changed."""
    return await run_in_threadpool(
        run_check, store, body.dataset_id, body.definition, body.previous, body.previous_label
    )
