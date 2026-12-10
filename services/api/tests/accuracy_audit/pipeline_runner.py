"""Drive the real DataPilot cleaning engine against a DataFrame, for the accuracy audit.

Builds a minimal in-memory DatasetSession/DatasetSnapshot the same way
``DatasetStore.create_session`` does, then calls the real ``build_auto_clean`` directly --
without going through DatasetStore's singleton/locking/eviction machinery, and without going
through the FastAPI HTTP layer -- so the benchmark stays fast and focused on the engine itself.
"""

import time
import tracemalloc
from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import uuid4

import pandas as pd

from app.schemas.cleaning import CleaningOperation
from app.schemas.profiling import DatasetProfileReport
from app.services.auto_clean import build_auto_clean
from app.services.dataset_store import DatasetSession, DatasetSnapshot, frame_bytes
from app.services.profiler import profile_dataframe


@dataclass(frozen=True)
class PipelineResult:
    before_profile: DatasetProfileReport
    after_df: pd.DataFrame
    after_profile: DatasetProfileReport
    diff: object
    operations: list[CleaningOperation]
    elapsed_seconds: float
    peak_memory_bytes: int
    # Not in the task brief's original field list, but needed by metrics.score(): comparing
    # before/after cell-by-cell (for data-preservation and incorrectly-modified-valid-value
    # checks) requires the original (dirty) DataFrame that was fed into the pipeline, and
    # AutoCleanResult/before_profile alone don't carry it. Kept as an additive field so every
    # brief-listed field is still present under its original name.
    before_df: pd.DataFrame


def run_pipeline(df: pd.DataFrame) -> PipelineResult:
    """Run the real auto-clean engine on ``df``, timed and memory-profiled.

    Constructs a minimal in-memory DatasetSession the same way DatasetStore.create_session does:
    profile the original dataframe and wrap it in a single DatasetSnapshot at version 0, labeled
    "Original Upload". This lets build_auto_clean run unmodified without needing DatasetStore
    itself.
    """
    dataset_id = uuid4().hex
    filename = "accuracy_audit.csv"
    immutable_original = df.copy(deep=True)

    tracemalloc.start()
    start = time.perf_counter()

    initial_profile = profile_dataframe(
        immutable_original,
        dataset_id=dataset_id,
        filename=filename,
        version=0,
    )
    initial_snapshot = DatasetSnapshot(
        version=0,
        label="Original Upload",
        created_at=datetime.now(timezone.utc).isoformat(),
        df=immutable_original,
        profile=initial_profile,
        nbytes=frame_bytes(immutable_original),
    )
    session = DatasetSession(
        dataset_id=dataset_id,
        filename=filename,
        file_size_bytes=int(immutable_original.memory_usage(index=True).sum()),
        original_df=immutable_original,
        snapshots=[initial_snapshot],
    )

    result = build_auto_clean(session)

    elapsed_seconds = time.perf_counter() - start
    _current_bytes, peak_memory_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    return PipelineResult(
        before_profile=result.before_profile,
        after_df=result.df,
        after_profile=result.after_profile,
        diff=result.diff,
        operations=result.operations,
        elapsed_seconds=elapsed_seconds,
        peak_memory_bytes=peak_memory_bytes,
        before_df=immutable_original,
    )
