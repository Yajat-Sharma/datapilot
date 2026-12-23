"""Phase 2 dataset profiling, reversible cleaning preview/apply, undo, and reset endpoints.

Handlers are plain ``def`` on purpose: they run CPU-heavy pandas work, and FastAPI executes
sync handlers in a worker thread instead of blocking the event loop for every other request.
"""

from pathlib import Path
from typing import Literal

import pandas as pd
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.api.routes.eda import purge_eda_cache

from app.core.config import Settings, get_settings
from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import (
    AutoCleanApplyRequest,
    AutoCleanApplyResponse,
    AutoCleanResponse,
    AutoCleanStep,
    CleaningDiffSummary,
    CleaningOperation,
    CleaningRecipeResponse,
    CleaningRequest,
    CleaningResponse,
    DatasetRowsResponse,
    DatasetStateResponse,
)
from app.schemas.profiling import DatasetProfileReport
from app.services.auto_clean import build_auto_clean, usable_operations
from app.services.cleaner import compute_snapshot_diff, run_cleaning_pipeline
from app.services.dataset_store import (
    DatasetSession,
    DatasetSnapshot,
    DatasetStore,
    get_dataset_store,
    session_operations,
)
from app.services.row_diff import RowDiff, compute_row_diff, original_values, select_rows
from app.services.recipe_generator import generate_pandas_recipe_script
from app.services.recipe_runtime import escape_spreadsheet_formulas
from app.services.serializers import dataframe_to_preview_rows
from app.services.table_pdf import dataframe_to_pdf
from app.services.table_xlsx import dataframe_to_xlsx

router = APIRouter(prefix="/api/datasets", tags=["datasets"])


@router.get("/{dataset_id}", response_model=DatasetStateResponse)
def get_dataset_state(
    dataset_id: str,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> DatasetStateResponse:
    """Return the active snapshot's preview, profile report, and snapshot history."""
    session = store.get_session(dataset_id)
    snap = session.current_snapshot
    columns = [str(col) for col in snap.df.columns.tolist()]

    return DatasetStateResponse(
        dataset_id=session.dataset_id,
        filename=session.filename,
        file_size_bytes=session.file_size_bytes,
        current_version=snap.version,
        can_undo=session.can_undo,
        row_count=int(snap.df.shape[0]),
        column_count=int(snap.df.shape[1]),
        columns=columns,
        preview_rows=dataframe_to_preview_rows(snap.df, limit=settings.preview_row_limit),
        profile=snap.profile,
        history=session.history_metadata(),
        notes=session.import_notes,
    )


@router.delete("/{dataset_id}", status_code=204)
def delete_dataset(
    dataset_id: str,
    store: DatasetStore = Depends(get_dataset_store),
) -> Response:
    """Permanently remove an uploaded dataset, all its snapshots, and cached analysis."""
    store.delete_session(dataset_id)
    purge_eda_cache(dataset_id)
    return Response(status_code=204)


@router.get("/{dataset_id}/profile", response_model=DatasetProfileReport)
def get_dataset_profile(
    dataset_id: str,
    store: DatasetStore = Depends(get_dataset_store),
) -> DatasetProfileReport:
    """Return the full Phase 2 quality profile and recommendations for the active snapshot."""
    session = store.get_session(dataset_id)
    return session.current_snapshot.profile


@router.post("/{dataset_id}/clean/preview", response_model=CleaningResponse)
def preview_cleaning(
    dataset_id: str,
    payload: CleaningRequest,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> CleaningResponse:
    """Run cleaning operations on a deep copy without mutating the dataset session."""
    session = store.get_session(dataset_id)
    current = session.current_snapshot

    cleaned_df, after_profile, diff_summary = run_cleaning_pipeline(
        source_df=current.df,
        operations=payload.operations,
        dataset_id=session.dataset_id,
        filename=session.filename,
        before_profile=current.profile,
        next_version=current.version,
    )

    return CleaningResponse(
        dataset_id=session.dataset_id,
        filename=session.filename,
        is_preview=True,
        current_version=current.version,
        can_undo=session.can_undo,
        diff=diff_summary,
        before_columns=[str(c) for c in current.df.columns.tolist()],
        before_preview_rows=dataframe_to_preview_rows(current.df, limit=settings.preview_row_limit),
        after_columns=[str(c) for c in cleaned_df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(cleaned_df, limit=settings.preview_row_limit),
        after_profile=after_profile,
        history=session.history_metadata(),
    )


def _commit_operations(
    session: DatasetSession,
    before: DatasetSnapshot,
    operations: list[CleaningOperation],
    store: DatasetStore,
    label: str | None = None,
) -> tuple[DatasetSession, DatasetSnapshot, CleaningDiffSummary]:
    """The one apply path: run the steps on ``before`` and commit them as the next snapshot.

    The snapshot keeps the exact operations, which is what recipes, monthly checks and data
    checks replay, so every way of cleaning (custom steps or the one-click fixes) goes through here.
    """
    cleaned_df, after_profile, diff_summary = run_cleaning_pipeline(
        source_df=before.df,
        operations=operations,
        dataset_id=session.dataset_id,
        filename=session.filename,
        before_profile=before.profile,
        next_version=before.version + 1,
    )
    updated_session = store.commit_snapshot(
        dataset_id=session.dataset_id,
        cleaned_df=cleaned_df,
        label=label or "; ".join(op.description for op in diff_summary.operations_applied),
        diff_summary=diff_summary,
        operations_applied=operations,
        expected_base_version=before.version,
        profile=after_profile,
    )
    return updated_session, updated_session.current_snapshot, diff_summary


@router.post("/{dataset_id}/clean/apply", response_model=CleaningResponse)
def apply_cleaning(
    dataset_id: str,
    payload: CleaningRequest,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> CleaningResponse:
    """Apply cleaning operations as a new reversible snapshot while preserving the original data."""
    session = store.get_session(dataset_id)
    before = session.current_snapshot
    updated_session, after, diff_summary = _commit_operations(session, before, payload.operations, store)

    return CleaningResponse(
        dataset_id=updated_session.dataset_id,
        filename=updated_session.filename,
        is_preview=False,
        current_version=after.version,
        can_undo=updated_session.can_undo,
        diff=diff_summary,
        before_columns=[str(c) for c in before.df.columns.tolist()],
        before_preview_rows=dataframe_to_preview_rows(before.df, limit=settings.preview_row_limit),
        after_columns=[str(c) for c in after.df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(after.df, limit=settings.preview_row_limit),
        after_profile=after.profile,
        history=updated_session.history_metadata(),
    )


@router.post("/{dataset_id}/undo", response_model=CleaningResponse)
def undo_cleaning(
    dataset_id: str,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> CleaningResponse:
    """Revert the most recent cleaning snapshot and return the restored dataset state."""
    updated_session, removed_snapshot = store.undo(dataset_id)
    restored = updated_session.current_snapshot
    diff = compute_snapshot_diff(
        previous_df=removed_snapshot.df,
        previous_profile=removed_snapshot.profile,
        restored_df=restored.df,
        restored_profile=restored.profile,
        label=f"Undid v{removed_snapshot.version}: {removed_snapshot.label}",
    )

    return CleaningResponse(
        dataset_id=updated_session.dataset_id,
        filename=updated_session.filename,
        is_preview=False,
        current_version=restored.version,
        can_undo=updated_session.can_undo,
        diff=diff,
        before_columns=[str(c) for c in removed_snapshot.df.columns.tolist()],
        before_preview_rows=dataframe_to_preview_rows(
            removed_snapshot.df, limit=settings.preview_row_limit
        ),
        after_columns=[str(c) for c in restored.df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(restored.df, limit=settings.preview_row_limit),
        after_profile=restored.profile,
        history=updated_session.history_metadata(),
    )


@router.post("/{dataset_id}/reset", response_model=CleaningResponse)
def reset_to_original(
    dataset_id: str,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> CleaningResponse:
    """Restore the immutable original uploaded dataset (version 0)."""
    updated_session, previous_snapshot = store.reset(dataset_id)
    original = updated_session.current_snapshot
    diff = compute_snapshot_diff(
        previous_df=previous_snapshot.df,
        previous_profile=previous_snapshot.profile,
        restored_df=original.df,
        restored_profile=original.profile,
        label="Restored original uploaded dataset (v0)",
    )

    return CleaningResponse(
        dataset_id=updated_session.dataset_id,
        filename=updated_session.filename,
        is_preview=False,
        current_version=original.version,
        can_undo=updated_session.can_undo,
        diff=diff,
        before_columns=[str(c) for c in previous_snapshot.df.columns.tolist()],
        before_preview_rows=dataframe_to_preview_rows(
            previous_snapshot.df, limit=settings.preview_row_limit
        ),
        after_columns=[str(c) for c in original.df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(original.df, limit=settings.preview_row_limit),
        after_profile=original.profile,
        history=updated_session.history_metadata(),
    )


ExportFormat = Literal["csv", "pdf", "xlsx"]
_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_ESCAPE_HELP = (
    "Prefix text cells starting with =, +, -, @ (or tab/CR) with an apostrophe so spreadsheet "
    "apps don't execute them. Set false for raw values in pipelines that never open in Excel. "
    "CSV only: Excel (.xlsx) downloads store such text as text, unchanged."
)


def _source_format(filename: str) -> Literal["csv", "pdf", "xlsx"]:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        return "pdf"
    return "xlsx" if lower.endswith(".xlsx") else "csv"


def _file_response(
    df: pd.DataFrame, filename: str, download_stem: str, fmt: ExportFormat, escape_formulas: bool
) -> Response:
    if fmt == "pdf":
        content = dataframe_to_pdf(df, title=f"{Path(filename).name} - cleaned")
        media_type = "application/pdf"
    elif fmt == "xlsx":
        # Cells are written as typed values, so text like "=SUM(A1)" stays text: no escaping needed.
        content = dataframe_to_xlsx(df, title=f"{Path(filename).name} - cleaned")
        media_type = _XLSX_MEDIA_TYPE
    else:
        export_df = escape_spreadsheet_formulas(df) if escape_formulas else df
        content = export_df.to_csv(index=False).encode("utf-8")
        media_type = "text/csv; charset=utf-8"
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{download_stem}.{fmt}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/{dataset_id}/export")
def export_dataset_csv(
    dataset_id: str,
    version: int | None = Query(
        default=None,
        ge=0,
        description="Optional snapshot version to export; defaults to the currently active version.",
    ),
    format: ExportFormat = Query(default="csv", description="File type to download."),
    escape_formulas: bool = Query(default=True, description=_ESCAPE_HELP),
    store: DatasetStore = Depends(get_dataset_store),
) -> Response:
    """Download the requested dataset snapshot as a CSV (or PDF table) attachment."""
    session, snapshot = store.get_snapshot(dataset_id, version=version)
    stem = Path(session.filename).stem or "dataset"
    return _file_response(
        snapshot.df, session.filename, f"{stem}_v{snapshot.version}_cleaned", format, escape_formulas
    )


@router.get("/{dataset_id}/auto-clean", response_model=AutoCleanResponse)
def get_auto_clean(
    dataset_id: str,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> AutoCleanResponse:
    """Summarise the one-click cleaned file: every suggested fix applied to the original upload."""
    session = store.get_session(dataset_id)
    result = build_auto_clean(session)
    fixes = [op.description for op in result.diff.operations_applied if op.description]
    steps = [
        AutoCleanStep(
            index=index,
            operation=operation,
            description=summary.description,
            cells_changed=summary.cells_changed,
            rows_removed=summary.rows_removed,
            columns_removed=summary.columns_removed,
        )
        for index, (operation, summary) in enumerate(
            zip(result.operations, result.diff.operations_applied, strict=True)
        )
    ]
    return AutoCleanResponse(
        dataset_id=session.dataset_id,
        filename=session.filename,
        source_format=_source_format(session.filename),
        quality_score_before=result.before_profile.quality_score,
        quality_score_after=result.after_profile.quality_score,
        quality_grade_after=result.after_profile.quality_grade,
        score_breakdown_after=result.after_profile.score_breakdown,
        diff=result.diff,
        fixes=fixes,
        steps=steps,
        after_columns=[str(c) for c in result.df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(result.df, limit=settings.preview_row_limit),
    )


def _fix_count_label(count: int) -> str:
    return f"Applied {count} safe fix" if count == 1 else f"Applied {count} safe fixes"


@router.post("/{dataset_id}/auto-clean/apply", response_model=AutoCleanApplyResponse)
def apply_auto_clean(
    dataset_id: str,
    payload: AutoCleanApplyRequest | None = None,
    settings: Settings = Depends(get_settings),
    store: DatasetStore = Depends(get_dataset_store),
) -> AutoCleanApplyResponse:
    """Commit the one-click fixes (minus any switched off) as a real, undoable snapshot.

    Goes through the same apply path as custom steps, so the new version carries an operation log
    that recipes, monthly checks, data checks and insights all pick up.
    """
    req = payload or AutoCleanApplyRequest()
    session = store.get_session(dataset_id)
    before = session.current_snapshot
    if req.expected_version is not None and req.expected_version != before.version:
        raise CleaningValidationError(
            f"The file changed since this page loaded (expected v{req.expected_version}, now "
            f"v{before.version}). Reload the page and try again.",
            status_code=409,
        )

    result = build_auto_clean(session)
    skip = set(req.skip_steps)
    chosen = [(i, op) for i, op in enumerate(result.operations) if i not in skip]
    if not chosen:
        raise CleaningValidationError("Choose at least one fix to apply.")

    chosen_ops = [op for _i, op in chosen]
    try:
        # Common case: every chosen fix still fits, so the steps run once.
        applied_ops = chosen_ops
        updated_session, after, diff_summary = _commit_operations(
            session, before, applied_ops, store, label=_fix_count_label(len(applied_ops))
        )
    except CleaningValidationError as exc:
        if exc.status_code == 409:
            raise
        # A fix that no longer fits (say, after your own steps) must not block the rest.
        applied_ops = usable_operations(session, before.df, before.profile, chosen_ops)
        if not applied_ops:
            raise CleaningValidationError(
                "None of the chosen fixes apply to the file as it is now. Undo your own steps, or "
                "reset to the original, and try again."
            ) from exc
        updated_session, after, diff_summary = _commit_operations(
            session, before, applied_ops, store, label=_fix_count_label(len(applied_ops))
        )

    applied_ids = {id(op) for op in applied_ops}
    applied_steps = [i for i, op in chosen if id(op) in applied_ids]
    skipped_steps = [i for i, op in chosen if id(op) not in applied_ids]

    return AutoCleanApplyResponse(
        dataset_id=updated_session.dataset_id,
        filename=updated_session.filename,
        is_preview=False,
        current_version=after.version,
        can_undo=updated_session.can_undo,
        diff=diff_summary,
        before_columns=[str(c) for c in before.df.columns.tolist()],
        before_preview_rows=dataframe_to_preview_rows(before.df, limit=settings.preview_row_limit),
        after_columns=[str(c) for c in after.df.columns.tolist()],
        after_preview_rows=dataframe_to_preview_rows(after.df, limit=settings.preview_row_limit),
        after_profile=after.profile,
        history=updated_session.history_metadata(),
        applied_steps=applied_steps,
        skipped_steps=skipped_steps,
    )


def _rows_source(
    session: DatasetSession, which: Literal["auto_clean", "current"]
) -> tuple[pd.DataFrame, RowDiff | None]:
    """The file to page through, and how it differs from the original upload (cached)."""
    original = session.snapshots[0].df
    if which == "auto_clean":
        result = build_auto_clean(session)
        df, operations, key = result.df, result.operations, "auto_clean"
    else:
        current = session.current_snapshot
        df, operations = current.df, session_operations(session)
        key = f"current:{current.version}:{current.created_at}"

    cached = session.row_diff_cache.get(which)
    if cached is not None and cached[0] == key:
        return df, cached[1]  # type: ignore[return-value]
    diff = None if df is original else compute_row_diff(original, df, operations)
    session.row_diff_cache[which] = (key, diff)
    return df, diff


@router.get("/{dataset_id}/rows", response_model=DatasetRowsResponse)
def get_dataset_rows(
    dataset_id: str,
    which: Literal["auto_clean", "current"] = Query(
        default="auto_clean",
        description="auto_clean: the one-click cleaned file. current: the file as it stands after your own edits.",
    ),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    sort_by: str | None = Query(default=None, max_length=500, description="Column to sort by."),
    sort_dir: Literal["asc", "desc"] = Query(default="asc"),
    search: str | None = Query(
        default=None, max_length=200, description="Only rows with a cell containing this text."
    ),
    changed_only: bool = Query(default=False, description="Only rows that cleaning changed."),
    store: DatasetStore = Depends(get_dataset_store),
) -> DatasetRowsResponse:
    """A page of rows from the cleaned file, with what each changed cell was in the original.

    Sorting, search and the changed-rows filter run over the whole file before paging.
    """
    session = store.get_session(dataset_id)
    df, diff = _rows_source(session, which)
    positions = select_rows(
        df,
        diff,
        search=search,
        changed_only=changed_only,
        sort_by=sort_by,
        descending=sort_dir == "desc",
    )
    page_positions = positions[offset : offset + limit]
    columns = [str(c) for c in df.columns.tolist()]
    original = session.snapshots[0].df
    return DatasetRowsResponse(
        dataset_id=session.dataset_id,
        columns=columns,
        rows=dataframe_to_preview_rows(df.iloc[page_positions], limit=len(page_positions)),
        offset=offset,
        total_rows=int(df.shape[0]),
        matched_rows=int(len(positions)),
        row_numbers=[int(p) + 1 for p in page_positions],
        changes=(
            [original_values(diff, original, columns, int(p)) for p in page_positions]
            if diff is not None
            else [{} for _ in page_positions]
        ),
        diff_available=diff is not None,
        changed_row_count=int(diff.row_changed.sum()) if diff is not None else 0,
        changed_cell_count=diff.changed_cell_count if diff is not None else 0,
    )


@router.get("/{dataset_id}/auto-clean/export")
def export_auto_clean(
    dataset_id: str,
    format: ExportFormat = Query(default="csv", description="File type to download."),
    escape_formulas: bool = Query(default=True, description=_ESCAPE_HELP),
    store: DatasetStore = Depends(get_dataset_store),
) -> Response:
    """Download the one-click cleaned file (all suggested fixes applied to the original)."""
    session = store.get_session(dataset_id)
    result = build_auto_clean(session)
    stem = Path(session.filename).stem or "dataset"
    return _file_response(result.df, session.filename, f"{stem}_cleaned", format, escape_formulas)


@router.get("/{dataset_id}/recipe", response_model=CleaningRecipeResponse)
def get_cleaning_recipe(
    dataset_id: str,
    store: DatasetStore = Depends(get_dataset_store),
) -> CleaningRecipeResponse:
    """Return the reproducible JSON cleaning pipeline and standalone Pandas Python script."""
    session = store.get_session(dataset_id)
    operations = session_operations(session)

    python_script = generate_pandas_recipe_script(
        session.filename, operations, keep_total_rows=session.keep_total_rows
    )
    summary = (
        f"{len(operations)} reproducible step(s) across v0 → v{session.current_snapshot.version}."
        if operations
        else "No cleaning operations applied yet."
    )
    return CleaningRecipeResponse(
        dataset_id=session.dataset_id,
        filename=session.filename,
        current_version=session.current_snapshot.version,
        operations=operations,
        python_script=python_script,
        summary=summary,
    )
