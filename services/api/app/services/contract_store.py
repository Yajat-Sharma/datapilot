"""Repository interface and thread-safe in-memory persistence for Data Contracts & Run History."""

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from threading import Lock
from typing import Protocol
from uuid import uuid4

from app.core.exceptions import CleaningValidationError
from app.schemas.contracts import (
    ContractRunRecord,
    DataContract,
    DataContractBase,
    DataContractCreate,
    DataContractUpdate,
    RunDatasetStatsSnapshot,
)


class ContractNotFoundError(CleaningValidationError):
    """Raised when a requested Data Contract ID does not exist."""

    def __init__(self, contract_id: str) -> None:
        super().__init__(
            f"Data contract '{contract_id}' was not found.",
            status_code=404,
        )


@dataclass
class StoredRunEntry:
    """Pairs an immutable ContractRunRecord with the dataset stats captured during that run."""

    record: ContractRunRecord
    stats_snapshot: RunDatasetStatsSnapshot


ANONYMOUS_OWNER = "anonymous"


@dataclass
class StoredContractEntry:
    """Holds a DataContract definition, its owner, and its chronological run records."""

    contract: DataContract
    owner: str = ANONYMOUS_OWNER
    runs: list[StoredRunEntry] = field(default_factory=list)


class ContractRepository(Protocol):
    """Storage abstraction designed so persistent DB storage can replace in-memory storage cleanly."""

    def list_contracts(self, owner: str = ANONYMOUS_OWNER) -> list[DataContract]: ...

    def create_contract(
        self, payload: DataContractCreate, owner: str = ANONYMOUS_OWNER
    ) -> DataContract: ...

    def get_contract(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> DataContract: ...

    def update_contract(
        self, contract_id: str, payload: DataContractUpdate, owner: str = ANONYMOUS_OWNER
    ) -> DataContract: ...

    def delete_contract(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> None: ...

    def record_run(
        self,
        contract_id: str,
        record: ContractRunRecord,
        stats_snapshot: RunDatasetStatsSnapshot,
        owner: str = ANONYMOUS_OWNER,
    ) -> ContractRunRecord: ...

    def get_latest_run(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> StoredRunEntry | None: ...

    def list_runs(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> list[ContractRunRecord]: ...


class InMemoryContractStore:
    """Thread-safe bounded in-memory repository for Data Contracts and actual validation runs."""

    def __init__(self, max_contracts: int = 50, max_runs_per_contract: int = 30) -> None:
        self._max_contracts = max_contracts
        self._max_runs_per_contract = max_runs_per_contract
        self._entries: OrderedDict[str, StoredContractEntry] = OrderedDict()
        self._lock = Lock()

    def list_contracts(self, owner: str = ANONYMOUS_OWNER) -> list[DataContract]:
        with self._lock:
            return [
                entry.contract.model_copy(deep=True)
                for entry in reversed(self._entries.values())
                if entry.owner == owner
            ]

    def _entry_for(self, contract_id: str, owner: str) -> StoredContractEntry:
        """Return the caller's entry; another owner's contract is reported as not found."""
        entry = self._entries.get(contract_id)
        if entry is None or entry.owner != owner:
            raise ContractNotFoundError(contract_id)
        return entry

    def create_contract(
        self, payload: DataContractCreate | DataContractBase, owner: str = ANONYMOUS_OWNER
    ) -> DataContract:
        now = datetime.now(timezone.utc).isoformat()
        contract_id = uuid4().hex[:16]
        contract = DataContract(
            id=contract_id,
            version=1,
            created_at=now,
            updated_at=now,
            run_count=0,
            **payload.model_dump(),
        )
        with self._lock:
            self._entries[contract_id] = StoredContractEntry(contract=contract, owner=owner)
            self._entries.move_to_end(contract_id)
            while len(self._entries) > self._max_contracts:
                self._entries.popitem(last=False)
        return contract.model_copy(deep=True)

    def get_contract(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> DataContract:
        with self._lock:
            entry = self._entry_for(contract_id, owner)
            self._entries.move_to_end(contract_id)
            return entry.contract.model_copy(deep=True)

    def update_contract(
        self, contract_id: str, payload: DataContractUpdate, owner: str = ANONYMOUS_OWNER
    ) -> DataContract:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock:
            entry = self._entry_for(contract_id, owner)
            updated = DataContract(
                id=entry.contract.id,
                version=entry.contract.version + 1,
                created_at=entry.contract.created_at,
                updated_at=now,
                run_count=entry.contract.run_count,
                **payload.model_dump(),
            )
            entry.contract = updated
            self._entries.move_to_end(contract_id)
            return updated.model_copy(deep=True)

    def delete_contract(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> None:
        with self._lock:
            self._entry_for(contract_id, owner)
            del self._entries[contract_id]

    def record_run(
        self,
        contract_id: str,
        record: ContractRunRecord,
        stats_snapshot: RunDatasetStatsSnapshot,
        owner: str = ANONYMOUS_OWNER,
    ) -> ContractRunRecord:
        with self._lock:
            entry = self._entry_for(contract_id, owner)
            entry.runs.append(StoredRunEntry(record=record, stats_snapshot=stats_snapshot))
            if len(entry.runs) > self._max_runs_per_contract:
                entry.runs = entry.runs[-self._max_runs_per_contract :]
            entry.contract = entry.contract.model_copy(
                update={"run_count": len(entry.runs)}
            )
            self._entries.move_to_end(contract_id)
            return record.model_copy(deep=True)

    def get_latest_run(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> StoredRunEntry | None:
        with self._lock:
            entry = self._entry_for(contract_id, owner)
            if not entry.runs:
                return None
            return entry.runs[-1]

    def list_runs(self, contract_id: str, owner: str = ANONYMOUS_OWNER) -> list[ContractRunRecord]:
        with self._lock:
            entry = self._entry_for(contract_id, owner)
            return [run.record.model_copy(deep=True) for run in reversed(entry.runs)]


@lru_cache(maxsize=1)
def get_contract_store() -> InMemoryContractStore:
    """Singleton InMemoryContractStore shared across API requests."""
    return InMemoryContractStore()
