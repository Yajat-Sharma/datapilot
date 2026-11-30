"""Phase 3 Exploratory Data Analysis (EDA) endpoints."""

import hashlib
from functools import lru_cache

from fastapi import APIRouter, Depends, Query, Response

from app.core.config import Settings, get_settings
from app.schemas.eda import EdaReportResponse, GroupByResult
from app.services.ai_narrator import maybe_polish_summary_with_ai
from app.services.dataset_store import DatasetStore, get_dataset_store
from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation

router = APIRouter(prefix="/api/datasets", tags=["eda"])

# In-process EDA report cache: keyed by (dataset_id, version).
# Holds up to 32 fully-computed reports; evicted LRU when full.
@lru_cache(maxsize=32)
def _cached_eda(dataset_id: str, version: int, _df_hash: str, filename: str, version_label: str) -> EdaReportResponse:  # noqa: ARG001
    """Pure-compute EDA analysis – result is cached by (dataset_id, version, df_hash)."""
    raise RuntimeError("Should not be called directly; use _get_or_compute_eda()")


# We can't pass a DataFrame to lru_cache, so we use a plain dict keyed by a stable hash.
_eda_cache: dict[tuple[str, int, str], EdaReportResponse] = {}
_EDA_CACHE_MAX = 32


def _get_or_compute_eda(
    dataset_id: str,
    snapshot: object,  # DatasetSnapshot
    session: object,   # DatasetSession
) -> EdaReportResponse:
    """Return cached EDA report or compute and cache it."""
    import pandas as pd  # noqa: PLC0415

    df: pd.DataFrame = snapshot.df  # type: ignore[attr-defined]
    version: int = snapshot.version  # type: ignore[attr-defined]

    # Build a cheap, stable cache key from shape + first/last rows hash
    df_hash = hashlib.md5(  # noqa: S324  (non-crypto; speed > security here)
        pd.util.hash_pandas_object(df, index=True).values.tobytes()
    ).hexdigest()

    cache_key = (dataset_id, version, df_hash)
    if cache_key in _eda_cache:
        return _eda_cache[cache_key]

    report = analyze_dataset_eda(
        df=df,
        dataset_id=session.dataset_id,  # type: ignore[attr-defined]
        filename=session.filename,  # type: ignore[attr-defined]
        version=version,
        version_label=snapshot.label,  # type: ignore[attr-defined]
        available_versions=session.history_metadata(),  # type: ignore[attr-defined]
    )

    # Evict oldest entry if at capacity (simple FIFO trim)
    if len(_eda_cache) >= _EDA_CACHE_MAX:
        oldest = next(iter(_eda_cache))
        _eda_cache.pop(oldest)

    _eda_cache[cache_key] = report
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
    report = _get_or_compute_eda(dataset_id, snapshot, session)
    polished_summary = await maybe_polish_summary_with_ai(report.executive_summary, settings)

    # Allow browser / CDN to serve stale while revalidating; fresh for 30 s
    response.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=120"

    return report.model_copy(update={"executive_summary": polished_summary})


@router.get("/{dataset_id}/eda/groupby", response_model=GroupByResult)
async def get_dataset_groupby(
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


@router.get("/{dataset_id}/eda/groupby", response_model=GroupByResult)
async def get_dataset_groupby(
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
