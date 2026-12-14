"""Phase 3 Exploratory Data Analysis (EDA) endpoints."""

from collections import OrderedDict
from threading import Lock

from pathlib import Path

from fastapi import APIRouter, Depends, Query, Response
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings, get_settings
from app.schemas.ai_review import AiReviewRequest, AiReviewResponse
from app.schemas.eda import EdaReportResponse, GroupByResult
from app.services.ai_narrator import maybe_polish_summary_with_ai
from app.services.ai_review import review_report
from app.services.auto_clean import build_auto_clean, cleaned_frame
from app.services.dataset_store import DatasetSession, DatasetSnapshot, DatasetStore, get_dataset_store
from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation
from app.services.word_report import build_insights_docx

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


def _get_or_compute_cleaned_eda(session: DatasetSession) -> EdaReportResponse:
    """EDA for "the cleaned file".

    Once the person has committed cleaning (one-click "Apply all safe fixes" or custom steps), that
    committed version is the cleaned file. Before that, it is the one-click suggestion built from
    the original. See ``app.services.auto_clean.cleaned_frame``.
    """
    current = session.current_snapshot
    if current.version > 0:
        committed = _get_or_compute_eda(session, current)
        return committed.model_copy(
            update={"overview": committed.overview.model_copy(update={"is_cleaned_file": True})}
        )

    cache_key = (session.dataset_id, -1, "auto-clean")
    with _eda_cache_lock:
        cached = _eda_cache.get(cache_key)
        if cached is not None:
            _eda_cache.move_to_end(cache_key)
            return cached

    result = build_auto_clean(session)
    report = analyze_dataset_eda(
        df=result.df,
        dataset_id=session.dataset_id,
        filename=session.filename,
        version=0,
        version_label="Cleaned file",
        available_versions=session.history_metadata(),
    )
    report = report.model_copy(
        update={"overview": report.overview.model_copy(update={"is_cleaned_file": True})}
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
    cleaned: bool = Query(
        default=False,
        description=(
            "Analyze the cleaned file: your latest committed version once you have cleaned, otherwise "
            "the one-click suggestion. Ignores version."
        ),
    ),
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> EdaReportResponse:
    """Compute descriptive stats, executive summary, correlations, and relationships."""
    if cleaned:
        session = store.get_session(dataset_id)
        report = await run_in_threadpool(_get_or_compute_cleaned_eda, session)
    else:
        session, snapshot = store.get_snapshot(dataset_id, version=version)
        report = await run_in_threadpool(_get_or_compute_eda, session, snapshot)
    polished_summary = await maybe_polish_summary_with_ai(report.executive_summary, settings)

    # Customer analytics must never sit in shared caches, and snapshots change on every apply/undo.
    response.headers["Cache-Control"] = "private, no-store"

    return report.model_copy(update={"executive_summary": polished_summary})


@router.get("/{dataset_id}/eda/report.docx")
async def download_insights_word_report(
    dataset_id: str,
    version: int | None = Query(default=None, ge=0, description="Stored version to describe."),
    cleaned: bool = Query(default=False, description="Describe the one-click cleaned file."),
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> Response:
    """Download the Explore Insights summary as a Word document."""
    if cleaned:
        session = store.get_session(dataset_id)
        report = await run_in_threadpool(_get_or_compute_cleaned_eda, session)
    else:
        session, snapshot = store.get_snapshot(dataset_id, version=version)
        report = await run_in_threadpool(_get_or_compute_eda, session, snapshot)
    polished = await maybe_polish_summary_with_ai(report.executive_summary, settings)
    report = report.model_copy(update={"executive_summary": polished})

    content = await run_in_threadpool(build_insights_docx, report)
    stem = Path(session.filename).stem or "dataset"
    safe_stem = "".join(ch if ch.isalnum() or ch in "-_ " else "_" for ch in stem).strip() or "dataset"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_stem}_insights.docx"',
            "Cache-Control": "private, no-store",
        },
    )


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
    cleaned: bool = Query(default=False, description="Use the one-click cleaned file."),
    store: DatasetStore = Depends(get_dataset_store),
) -> GroupByResult:
    """Compute a GroupBy aggregation for a chosen categorical column and numeric metric."""
    if cleaned:
        df, _version = cleaned_frame(store.get_session(dataset_id))
    else:
        _session, snapshot = store.get_snapshot(dataset_id, version=version)
        df = snapshot.df
    return compute_groupby_aggregation(
        df=df,
        group_column=group_by,
        metric_column=metric,
    )


@router.post("/{dataset_id}/eda/review", response_model=AiReviewResponse)
async def review_dataset_dashboard(
    dataset_id: str,
    response: Response,
    body: AiReviewRequest | None = None,
    version: int | None = Query(default=None, ge=0, description="Stored version to review."),
    cleaned: bool = Query(default=False, description="Review the one-click cleaned file."),
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> AiReviewResponse:
    """Double-check the dashboard: automatic checks, plus an AI read of the summaries (never rows)."""
    if cleaned:
        session = store.get_session(dataset_id)
        report = await run_in_threadpool(_get_or_compute_cleaned_eda, session)
        df = None
    else:
        session, snapshot = store.get_snapshot(dataset_id, version=version)
        report = await run_in_threadpool(_get_or_compute_eda, session, snapshot)
        df = snapshot.df

    focus = None
    if body and body.metric and body.group_by:
        try:
            frame = df if df is not None else cleaned_frame(session)[0]
            focus = await run_in_threadpool(
                compute_groupby_aggregation, frame, body.group_by, body.metric
            )
        except Exception:
            focus = None  # An unknown or non-numeric column just means no extra comparison.

    response.headers["Cache-Control"] = "private, no-store"
    return await review_report(report, settings, focus)
