"""Immutable original dataset storage and reversible snapshot history."""

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from threading import Lock
from uuid import uuid4

import pandas as pd

from app.core.exceptions import CleaningValidationError, DatasetNotFoundError
from app.schemas.cleaning import CleaningDiffSummary, CleaningOperation, SnapshotMeta
from app.schemas.profiling import DatasetProfileReport
from app.services.profiler import profile_dataframe


@dataclass(frozen=True)
class DatasetSnapshot:
    """Single immutable version of a dataset along with its profile and change diff."""

    version: int
    label: str
    created_at: str
    df: pd.DataFrame
    profile: DatasetProfileReport
    diff_from_previous: CleaningDiffSummary | None = None
    operations_applied: list[CleaningOperation] = field(default_factory=list)


@dataclass
class DatasetSession:
    """Holds the immutable original dataset and the stack of reversible snapshots."""

    dataset_id: str
    filename: str
    file_size_bytes: int
    original_df: pd.DataFrame
    snapshots: list[DatasetSnapshot] = field(default_factory=list)

    @property
    def current_snapshot(self) -> DatasetSnapshot:
        return self.snapshots[-1]

    @property
    def can_undo(self) -> bool:
        return len(self.snapshots) > 1

    def history_metadata(self) -> list[SnapshotMeta]:
        return [
            SnapshotMeta(
                version=snap.version,
                label=snap.label,
                created_at=snap.created_at,
                row_count=snap.profile.row_count,
                column_count=snap.profile.column_count,
                quality_score=snap.profile.quality_score,
            )
            for snap in self.snapshots
        ]


class DatasetStore:
    """Thread-safe bounded in-memory session store for Phase 2 profiling and cleaning."""

    def __init__(self, max_sessions: int = 20) -> None:
        self._max_sessions = max_sessions
        self._sessions: OrderedDict[str, DatasetSession] = OrderedDict()
        self._lock = Lock()

    def create_session(self, filename: str, file_size_bytes: int, df: pd.DataFrame) -> DatasetSession:
        dataset_id = uuid4().hex
        immutable_original = df.copy(deep=True)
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
        )
        session = DatasetSession(
            dataset_id=dataset_id,
            filename=filename,
            file_size_bytes=file_size_bytes,
            original_df=immutable_original,
            snapshots=[initial_snapshot],
        )

        with self._lock:
            self._sessions[dataset_id] = session
            self._sessions.move_to_end(dataset_id)
            while len(self._sessions) > self._max_sessions:
                self._sessions.popitem(last=False)

        return session

    def get_session(self, dataset_id: str) -> DatasetSession:
        with self._lock:
            session = self._sessions.get(dataset_id)
            if session is None:
                raise DatasetNotFoundError(dataset_id)
            self._sessions.move_to_end(dataset_id)
            return session

    def get_snapshot(
        self, dataset_id: str, version: int | None = None
    ) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._sessions.get(dataset_id)
            if session is None:
                raise DatasetNotFoundError(dataset_id)
            self._sessions.move_to_end(dataset_id)
            if version is None:
                return session, session.current_snapshot
            for snap in session.snapshots:
                if snap.version == version:
                    return session, snap
            raise CleaningValidationError(
                f"Snapshot version v{version} was not found for dataset '{dataset_id}'.",
                status_code=404,
            )

    def commit_snapshot(
        self,
        dataset_id: str,
        cleaned_df: pd.DataFrame,
        label: str,
        diff_summary: CleaningDiffSummary,
        operations_applied: list[CleaningOperation] | None = None,
    ) -> DatasetSession:
        with self._lock:
            session = self._sessions.get(dataset_id)
            if session is None:
                raise DatasetNotFoundError(dataset_id)

            next_version = session.current_snapshot.version + 1
            safe_df = cleaned_df.copy(deep=True)
            next_profile = profile_dataframe(
                safe_df,
                dataset_id=dataset_id,
                filename=session.filename,
                version=next_version,
            )
            snapshot = DatasetSnapshot(
                version=next_version,
                label=label,
                created_at=datetime.now(timezone.utc).isoformat(),
                df=safe_df,
                profile=next_profile,
                diff_from_previous=diff_summary,
                operations_applied=list(operations_applied or []),
            )
            session.snapshots.append(snapshot)
            self._sessions.move_to_end(dataset_id)
            return session

    def undo(self, dataset_id: str) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._sessions.get(dataset_id)
            if session is None:
                raise DatasetNotFoundError(dataset_id)
            if len(session.snapshots) <= 1:
                raise CleaningValidationError("Nothing to undo; already at the original dataset.")
            removed_snapshot = session.snapshots.pop()
            return session, removed_snapshot

    def reset(self, dataset_id: str) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._sessions.get(dataset_id)
            if session is None:
                raise DatasetNotFoundError(dataset_id)
            if len(session.snapshots) <= 1:
                raise CleaningValidationError("Dataset is already at the original uploaded version.")
            previous_snapshot = session.snapshots[-1]
            session.snapshots = [session.snapshots[0]]
            return session, previous_snapshot

    def clear(self) -> None:
        with self._lock:
            self._sessions.clear()


@lru_cache
def get_dataset_store() -> DatasetStore:
    """Return the singleton DatasetStore instance."""
    return DatasetStore()
