"""Phase 3 Exploratory Data Analysis (EDA) endpoints."""

from collections import OrderedDict
from threading import Lock

from fastapi import APIRouter, Depends, Query, Response
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings, get_settings
from app.schemas.eda import EdaReportResponse, GroupByResult
from app.services.ai_narrator import maybe_polish_summary_with_ai
from app.services.dataset_store import DatasetSession, DatasetSnapshot, DatasetStore, get_dataset_store
from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation

router = APIRouter(prefix="/api/datasets", tags=["eda"])

# In-process LRU cache of computed reports. Version numbers are reused after an undo, so the key
# also includes the snapshot's creation timestamp, which is unique per snapshot. That avoids
# hashing the whole DataFrame on every request.
_EDA_CACHE_MAX = 32
_eda_cache: "OrderedDict[tuple[str, int, str], EdaReportResponse]" = OrderedDict()
_eda_cache_lock = Lock()


def purge_eda_cache(dataset_id: str) -> None:
    """Drop every cached report for a dataset (used when the dataset is deleted)."""
    with _eda_cache_lock:
        for key in [k for k in _eda_cache if k[0] == dataset_id]:
            del _eda_cache[key]


def _get_or_compute_eda(session: DatasetSession, snapshot: DatasetSnapshot) -> EdaReportResponse:
    """Return the cached EDA report for this exact snapshot, computing it on a miss."""
    cache_key = (session.dataset_id, snapshot.version, snapshot.created_at)
    with _eda_cache_lock:
        cached = _eda_cache.get(cache_key)
        if cached is not None:
            _eda_cache.move_to_end(cache_key)
            return cached

    report = analyze_dataset_eda(
        df=snapshot.df,
        dataset_id=session.dataset_id,
        filename=session.filename,
        version=snapshot.version,
        version_label=snapshot.label,
        available_versions=session.history_metadata(),
    )

    with _eda_cache_lock:
        _eda_cache[cache_key] = report
        _eda_cache.move_to_end(cache_key)
        while len(_eda_cache) > _EDA_CACHE_MAX:
            _eda_cache.popitem(last=False)
    return report


@router.get("/{dataset_id}/eda", response_model=EdaReportResponse)
async def get_dataset_eda(
    dataset_id: str,
    response: Response,
    version: int | None = Query(
        default=None,
        ge=0,
        description="Optional snapshot version to analyze; defaults to the currently active version.",
    ),
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> EdaReportResponse:
    """Compute descriptive stats, executive summary, correlations, and relationships."""
    session, snapshot = store.get_snapshot(dataset_id, version=version)
    report = await run_in_threadpool(_get_or_compute_eda, session, snapshot)
    polished_summary = await maybe_polish_summary_with_ai(report.executive_summary, settings)

    # Customer analytics must never sit in shared caches, and snapshots change on every apply/undo.
    response.headers["Cache-Control"] = "private, no-store"

    return report.model_copy(update={"executive_summary": polished_summary})


@router.get("/{dataset_id}/eda/groupby", response_model=GroupByResult)
def get_dataset_groupby(
    dataset_id: str,
    group_by: str = Query(..., description="Categorical or grouping column name."),
    metric: str = Query(..., description="Numeric metric column name to aggregate."),
    version: int | None = Query(
        default=None,
        ge=0,
        description="Optional snapshot version to analyze; defaults to the currently active version.",
    ),
    store: DatasetStore = Depends(get_dataset_store),
) -> GroupByResult:
    """Compute a GroupBy aggregation for a chosen categorical column and numeric metric."""
    _session, snapshot = store.get_snapshot(dataset_id, version=version)
    return compute_groupby_aggregation(
        df=snapshot.df,
        group_column=group_by,
        metric_column=metric,
    )
