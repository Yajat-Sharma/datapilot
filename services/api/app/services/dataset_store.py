"""Immutable original dataset storage and reversible snapshot history."""

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from threading import Lock
from time import monotonic
from uuid import uuid4

import pandas as pd

from app.core.config import get_settings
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
    # Memory the table takes, measured once when the snapshot is made (see frame_bytes).
    nbytes: int = 0


def frame_bytes(df: pd.DataFrame) -> int:
    """Memory a DataFrame takes, counting the text inside object columns."""
    return int(df.memory_usage(index=True, deep=True).sum())


@dataclass
class DatasetSession:
    """Holds the immutable original dataset and the stack of reversible snapshots."""

    dataset_id: str
    filename: str
    file_size_bytes: int
    original_df: pd.DataFrame
    snapshots: list[DatasetSnapshot] = field(default_factory=list)
    last_accessed: float = field(default_factory=monotonic)
    # How the file was read, in plain words ("Left out 1 total row ..."), shown on the workspace.
    import_notes: list[str] = field(default_factory=list)
    # The user chose to keep rows that look like totals; exported scripts must read them too.
    keep_total_rows: bool = False
    # Result of applying every suggested fix to the original; the original never changes, so it is
    # computed once per session (see app.services.auto_clean).
    auto_clean_cache: object | None = None
    # Size of the auto-clean table, measured the first time the store needs it.
    auto_clean_bytes: int | None = None
    # Cell-level diffs for the cleaned-file preview (see app.services.row_diff), keyed by which
    # file and version they describe; only the latest per file is kept.
    row_diff_cache: dict[str, tuple[object, object]] = field(default_factory=dict)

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


def session_operations(session: DatasetSession) -> list[CleaningOperation]:
    """Every cleaning operation applied to reach the session's current version, in order."""
    operations: list[CleaningOperation] = []
    for snap in session.snapshots[1:]:
        operations.extend(snap.operations_applied)
    return operations


def _stale_version_error(expected: int, actual: int) -> CleaningValidationError:
    return CleaningValidationError(
        f"The dataset changed while these steps were being prepared (expected v{expected}, now v{actual}). "
        "Reload the page and preview the changes again.",
        status_code=409,
    )


class DatasetStore:
    """Thread-safe bounded in-memory session store for Phase 2 profiling and cleaning.

    Sessions expire after ``ttl_seconds`` without use, and can be deleted on request, so client
    data is not kept in memory indefinitely.
    """

    def __init__(
        self,
        max_sessions: int = 200,
        ttl_seconds: float | None = None,
        memory_budget_bytes: int | None = None,
    ) -> None:
        self._max_sessions = max_sessions
        self._ttl_seconds = ttl_seconds
        self._memory_budget_bytes = memory_budget_bytes
        self._sessions: OrderedDict[str, DatasetSession] = OrderedDict()
        self._lock = Lock()

    @staticmethod
    def _session_bytes(session: DatasetSession) -> int:
        # The original is also snapshot 0, so counting the snapshots counts it once.
        total = sum(snap.nbytes for snap in session.snapshots)
        cache = session.auto_clean_cache
        cached_df = getattr(cache, "df", None)
        if isinstance(cached_df, pd.DataFrame):
            if session.auto_clean_bytes is None:
                session.auto_clean_bytes = frame_bytes(cached_df)
            total += session.auto_clean_bytes
        return total

    def memory_bytes(self) -> int:
        """Memory held by every open dataset, in bytes."""
        with self._lock:
            return sum(self._session_bytes(s) for s in self._sessions.values())

    def _evict_locked(self) -> None:
        """Drop the least recently used datasets until the store fits its limits.

        The most recently used dataset (the one being worked on) is always kept, even if it alone
        is over the budget.
        """
        while len(self._sessions) > self._max_sessions:
            self._sessions.popitem(last=False)
        if self._memory_budget_bytes is None:
            return
        total = sum(self._session_bytes(s) for s in self._sessions.values())
        while total > self._memory_budget_bytes and len(self._sessions) > 1:
            _evicted_id, evicted = self._sessions.popitem(last=False)
            total -= self._session_bytes(evicted)

    def _purge_expired_locked(self) -> None:
        if self._ttl_seconds is None:
            return
        cutoff = monotonic() - self._ttl_seconds
        for expired_id in [sid for sid, s in self._sessions.items() if s.last_accessed < cutoff]:
            del self._sessions[expired_id]

    def _lookup_locked(self, dataset_id: str) -> DatasetSession:
        """Return a live session (refreshing its idle timer) or raise DatasetNotFoundError."""
        self._purge_expired_locked()
        session = self._sessions.get(dataset_id)
        if session is None:
            raise DatasetNotFoundError(dataset_id)
        session.last_accessed = monotonic()
        self._sessions.move_to_end(dataset_id)
        return session

    def delete_session(self, dataset_id: str) -> None:
        """Remove a dataset and all of its snapshots from memory."""
        with self._lock:
            if self._sessions.pop(dataset_id, None) is None:
                raise DatasetNotFoundError(dataset_id)

    def create_session(
        self,
        filename: str,
        file_size_bytes: int,
        df: pd.DataFrame,
        notes: list[str] | None = None,
        keep_total_rows: bool = False,
    ) -> DatasetSession:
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
            nbytes=frame_bytes(immutable_original),
        )
        session = DatasetSession(
            dataset_id=dataset_id,
            filename=filename,
            file_size_bytes=file_size_bytes,
            original_df=immutable_original,
            snapshots=[initial_snapshot],
            import_notes=list(notes or []),
            keep_total_rows=keep_total_rows,
        )

        with self._lock:
            self._purge_expired_locked()
            self._sessions[dataset_id] = session
            self._sessions.move_to_end(dataset_id)
            self._evict_locked()

        return session

    def get_session(self, dataset_id: str) -> DatasetSession:
        with self._lock:
            session = self._lookup_locked(dataset_id)
            return session

    def get_snapshot(
        self, dataset_id: str, version: int | None = None
    ) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._lookup_locked(dataset_id)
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
        expected_base_version: int | None = None,
        profile: DatasetProfileReport | None = None,
    ) -> DatasetSession:
        """Append a snapshot built from ``expected_base_version``.

        Profiling runs outside the lock so one large dataset cannot stall every other session.
        If another apply/undo/reset landed first, the commit is refused (409) instead of silently
        stacking a result computed from an older version on top of newer changes.
        """
        with self._lock:
            session = self._lookup_locked(dataset_id)
            base_version = session.current_snapshot.version
            filename = session.filename

        if expected_base_version is not None and expected_base_version != base_version:
            raise _stale_version_error(expected_base_version, base_version)

        next_version = base_version + 1
        safe_df = cleaned_df.copy(deep=True)
        safe_df_bytes = frame_bytes(safe_df)
        next_profile = profile
        if next_profile is None or next_profile.version != next_version:
            next_profile = profile_dataframe(
                safe_df,
                dataset_id=dataset_id,
                filename=filename,
                version=next_version,
            )

        with self._lock:
            session = self._lookup_locked(dataset_id)
            if session.current_snapshot.version != base_version:
                raise _stale_version_error(base_version, session.current_snapshot.version)
            snapshot = DatasetSnapshot(
                version=next_version,
                label=label,
                created_at=datetime.now(timezone.utc).isoformat(),
                df=safe_df,
                profile=next_profile,
                diff_from_previous=diff_summary,
                operations_applied=list(operations_applied or []),
                nbytes=safe_df_bytes,
            )
            session.snapshots.append(snapshot)
            self._sessions.move_to_end(dataset_id)
            self._evict_locked()
            return session

    def undo(self, dataset_id: str) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._lookup_locked(dataset_id)
            if len(session.snapshots) <= 1:
                raise CleaningValidationError("Nothing to undo; already at the original dataset.")
            removed_snapshot = session.snapshots.pop()
            return session, removed_snapshot

    def reset(self, dataset_id: str) -> tuple[DatasetSession, DatasetSnapshot]:
        with self._lock:
            session = self._lookup_locked(dataset_id)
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
    settings = get_settings()
    return DatasetStore(
        max_sessions=settings.max_dataset_sessions,
        ttl_seconds=settings.dataset_session_ttl_minutes * 60,
        memory_budget_bytes=settings.dataset_memory_budget_mb * 1024 * 1024,
    )
