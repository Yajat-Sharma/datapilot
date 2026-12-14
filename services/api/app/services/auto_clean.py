"""One-click cleaning: apply every suggested fix to the original upload.

The auto-cleaned file is always built from the immutable original (v0), never from the user's
custom snapshots. On its own it is only a suggestion: nothing downstream sees it until the person
commits it with "Apply all safe fixes" (``POST /api/datasets/{id}/auto-clean/apply``), which records
the chosen steps as a normal snapshot with an operation log, exactly like a custom apply. From then
on recipes, monthly checks, data checks and insights all read that committed version
(see ``cleaned_frame``).
"""

from dataclasses import dataclass

import pandas as pd

from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import CleaningDiffSummary, CleaningOperation
from app.schemas.profiling import CleaningRecommendation, DatasetProfileReport
from app.services.cleaner import run_cleaning_pipeline
from app.services.dataset_store import DatasetSession

# Fixing one problem can reveal another (trimming spaces can create duplicate rows), so the
# suggestions are re-checked a few times. The cap keeps a pathological file from looping.
MAX_PASSES = 3


@dataclass(frozen=True)
class AutoCleanResult:
    df: pd.DataFrame
    before_profile: DatasetProfileReport
    after_profile: DatasetProfileReport
    diff: CleaningDiffSummary
    operations: list[CleaningOperation]


def recommendation_to_operation(rec: CleaningRecommendation) -> CleaningOperation:
    params = rec.suggested_params or {}
    columns = params.get("columns")
    if not isinstance(columns, list):
        columns = [rec.column] if rec.column else []
    return CleaningOperation(
        operation_type=rec.operation_type,
        columns=[str(c) for c in columns],
        strategy=params.get("strategy") if isinstance(params.get("strategy"), str) else None,
        target_dtype=params.get("target_dtype") if isinstance(params.get("target_dtype"), str) else None,
        case_style=params.get("case_style") if isinstance(params.get("case_style"), str) else None,
        date_order=params.get("date_order") if isinstance(params.get("date_order"), str) else None,
    )


def _run(session: DatasetSession, source: pd.DataFrame, profile: DatasetProfileReport, ops):  # type: ignore[no-untyped-def]
    return run_cleaning_pipeline(
        source_df=source,
        operations=ops,
        dataset_id=session.dataset_id,
        filename=session.filename,
        before_profile=profile,
        next_version=0,
    )


def usable_operations(
    session: DatasetSession, source: pd.DataFrame, profile: DatasetProfileReport, ops: list[CleaningOperation]
) -> list[CleaningOperation]:
    """Keep only the operations that run cleanly; a single bad suggestion must not block the rest."""
    try:
        _run(session, source, profile, ops)
        return ops
    except CleaningValidationError:
        kept: list[CleaningOperation] = []
        for op in ops:
            try:
                _run(session, source, profile, [*kept, op])
                kept.append(op)
            except CleaningValidationError:
                continue
        return kept


# Older name, still imported by the accuracy-audit harness.
_usable_operations = usable_operations


def build_auto_clean(session: DatasetSession) -> AutoCleanResult:
    cached = getattr(session, "auto_clean_cache", None)
    if cached is not None:
        return cached

    original = session.snapshots[0]
    operations: list[CleaningOperation] = []
    working_df, working_profile = original.df, original.profile

    for _ in range(MAX_PASSES):
        # Fixes that need a person's eye (dates that read two ways) are offered, never auto-applied.
        new_ops = [
            recommendation_to_operation(r) for r in working_profile.recommendations if r.auto_apply
        ]
        new_ops = usable_operations(session, working_df, working_profile, new_ops)
        if not new_ops:
            break
        operations.extend(new_ops)
        working_df, working_profile, _ = _run(session, working_df, working_profile, new_ops)

    final_df, final_profile, diff = _run(session, original.df, original.profile, operations)
    result = AutoCleanResult(
        df=final_df,
        before_profile=original.profile,
        after_profile=final_profile,
        diff=diff,
        operations=operations,
    )
    session.auto_clean_cache = result
    return result


def cleaned_frame(session: DatasetSession) -> tuple[pd.DataFrame, int | None]:
    """The file every feature should treat as "the cleaned file".

    Once the person has committed any cleaning (one-click or custom), that committed version is
    the truth and the second value is its version number. Before that, it is the one-click
    suggestion built from the original, and the version is None.
    """
    current = session.current_snapshot
    if current.version > 0:
        return current.df, current.version
    return build_auto_clean(session).df, None
