"""Phase 3 Exploratory Data Analysis (EDA) endpoints."""

from fastapi import APIRouter, Depends, Query

from app.core.config import Settings, get_settings
from app.schemas.eda import EdaReportResponse, GroupByResult
from app.services.ai_narrator import maybe_polish_summary_with_ai
from app.services.dataset_store import DatasetStore, get_dataset_store
from app.services.eda import analyze_dataset_eda, compute_groupby_aggregation

router = APIRouter(prefix="/api/datasets", tags=["eda"])


@router.get("/{dataset_id}/eda", response_model=EdaReportResponse)
async def get_dataset_eda(
    dataset_id: str,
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
    report = analyze_dataset_eda(
        df=snapshot.df,
        dataset_id=session.dataset_id,
        filename=session.filename,
        version=snapshot.version,
        version_label=snapshot.label,
        available_versions=session.history_metadata(),
    )
    polished_summary = await maybe_polish_summary_with_ai(report.executive_summary, settings)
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
