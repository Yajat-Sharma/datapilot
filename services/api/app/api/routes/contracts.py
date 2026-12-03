"""API routes for Phase 5 Data Contracts, Schema Drift, and Regression Monitoring."""

from datetime import datetime, timezone
from uuid import uuid4

import re

from fastapi import APIRouter, Depends, Header

from app.schemas.contracts import (
    ContractExportBundle,
    ContractListResponse,
    ContractRunRecord,
    ContractRunsResponse,
    DataContract,
    DataContractBase,
    DataContractCreate,
    DataContractUpdate,
    GenerateContractRequest,
    ValidateContractRequest,
)
from app.services.contract_store import ANONYMOUS_OWNER, InMemoryContractStore, get_contract_store
from app.services.contract_validator import (
    build_starter_contract_from_dataframe,
    evaluate_contract_rules,
)
from app.services.dataset_store import DatasetStore, get_dataset_store
from app.services.drift_and_regression import (
    capture_run_stats_snapshot,
    compute_regression_report,
    compute_schema_drift,
)

router = APIRouter(prefix="/api/contracts", tags=["contracts"])

_CLIENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def get_contract_owner(
    x_datapilot_client: str | None = Header(default=None, alias="X-DataPilot-Client"),
) -> str:
    """Identify which browser workspace owns a contract.

    There are no user accounts yet, so each browser sends a random workspace id. Contracts are
    only listed and readable for the id that created them, so one user can no longer see every
    other user's contracts. Requests without a valid id share the 'anonymous' workspace.
    """
    if x_datapilot_client and _CLIENT_ID_PATTERN.match(x_datapilot_client):
        return x_datapilot_client
    return ANONYMOUS_OWNER


@router.get("", response_model=ContractListResponse)
def list_contracts(
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> ContractListResponse:
    """List all saved Data Contracts ordered by most recently updated/created."""
    return ContractListResponse(contracts=contract_store.list_contracts(owner=owner))


@router.post("", response_model=DataContract, status_code=201)
def create_contract(
    payload: DataContractCreate,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
    dataset_store: DatasetStore = Depends(get_dataset_store),
) -> DataContract:
    """Create and store a new reusable Data Contract."""
    enriched = payload
    if payload.source_dataset_id and not payload.expected_schema:
        session, snapshot = dataset_store.get_snapshot(payload.source_dataset_id)
        stats_snap = capture_run_stats_snapshot(snapshot.df)
        enriched = payload.model_copy(
            update={
                "source_filename": payload.source_filename or session.filename,
                "expected_schema": stats_snap.schema_columns,
            }
        )
    return contract_store.create_contract(enriched, owner=owner)


@router.post("/from-dataset/{dataset_id}", response_model=DataContract, status_code=201)
def generate_contract_from_dataset(
    dataset_id: str,
    payload: GenerateContractRequest | None = None,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
    dataset_store: DatasetStore = Depends(get_dataset_store),
) -> DataContract:
    """Auto-generate and save a starter Data Contract from an active dataset session."""
    req = payload or GenerateContractRequest()
    session, snapshot = dataset_store.get_snapshot(dataset_id)

    linked_ops = []
    if req.include_recipe:
        for snap in session.snapshots:
            linked_ops.extend(snap.operations_applied)

    draft = build_starter_contract_from_dataframe(
        df=snapshot.df,
        dataset_id=session.dataset_id,
        filename=session.filename,
        name=req.name,
        description=req.description,
        monitored_kpi_columns=req.monitored_kpi_columns,
        linked_recipe=linked_ops,
    )
    return contract_store.create_contract(draft, owner=owner)


@router.post("/import", response_model=DataContract, status_code=201)
def import_contract_bundle(
    payload: ContractExportBundle | DataContractBase,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> DataContract:
    """Import a contract from an exported JSON bundle or raw DataContractBase JSON."""
    contract_def = payload.contract if isinstance(payload, ContractExportBundle) else payload
    return contract_store.create_contract(contract_def, owner=owner)


@router.get("/{contract_id}", response_model=DataContract)
def get_contract(
    contract_id: str,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> DataContract:
    """Fetch a single saved Data Contract by ID."""
    return contract_store.get_contract(contract_id, owner=owner)


@router.put("/{contract_id}", response_model=DataContract)
def update_contract(
    contract_id: str,
    payload: DataContractUpdate,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> DataContract:
    """Update an existing Data Contract definition and bump its version."""
    return contract_store.update_contract(contract_id, payload, owner=owner)


@router.delete("/{contract_id}")
def delete_contract(
    contract_id: str,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> dict[str, str]:
    """Delete a saved Data Contract and its run history."""
    contract_store.delete_contract(contract_id, owner=owner)
    return {"status": "deleted", "contract_id": contract_id}


@router.get("/{contract_id}/export", response_model=ContractExportBundle)
def export_contract_bundle(
    contract_id: str,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> ContractExportBundle:
    """Export a Data Contract into a portable JSON bundle."""
    contract = contract_store.get_contract(contract_id, owner=owner)
    base = DataContractBase.model_validate(contract.model_dump())
    return ContractExportBundle(
        schema_version="1.0",
        exported_at=datetime.now(timezone.utc).isoformat(),
        contract=base,
    )


@router.post("/{contract_id}/validate/{dataset_id}", response_model=ContractRunRecord)
def validate_dataset_against_contract(
    contract_id: str,
    dataset_id: str,
    payload: ValidateContractRequest | None = None,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
    dataset_store: DatasetStore = Depends(get_dataset_store),
) -> ContractRunRecord:
    """Validate an uploaded/cleaned dataset against a contract and store the run record."""
    req = payload or ValidateContractRequest()
    contract = contract_store.get_contract(contract_id, owner=owner)
    session, snapshot = dataset_store.get_snapshot(dataset_id, version=req.version)

    df = snapshot.df
    current_stats = capture_run_stats_snapshot(df)
    rule_results = evaluate_contract_rules(df, contract.rules)
    schema_drift = compute_schema_drift(
        current_stats=current_stats,
        baseline_schema=contract.expected_schema,
        baseline_label=contract.source_filename or f"{contract.name} schema",
    )
    previous_run = contract_store.get_latest_run(contract_id, owner=owner)
    regression = compute_regression_report(
        current_stats=current_stats,
        previous_run=previous_run,
        monitored_kpi_columns=contract.monitored_kpi_columns,
    )

    passed_count = sum(1 for r in rule_results if r.passed)
    error_failures = sum(1 for r in rule_results if not r.passed and r.severity == "error")
    warning_failures = sum(1 for r in rule_results if not r.passed and r.severity == "warning")
    drift_breaking = bool(schema_drift.removed_columns or schema_drift.type_changes)
    regression_errors = any(
        d.change_kind == "potential_data_error" for d in regression.numeric_distribution_changes
    )

    if error_failures > 0 or drift_breaking:
        overall_status = "failed"
    elif warning_failures > 0 or schema_drift.has_drift or regression_errors:
        overall_status = "warning"
    else:
        overall_status = "passed"

    important_issues: list[str] = []
    for res in rule_results:
        if not res.passed:
            important_issues.append(f"[{res.severity.upper()}] {res.rule_name}: {res.actual_result}")
    if schema_drift.removed_columns:
        important_issues.append(
            f"Removed baseline column(s): {', '.join(schema_drift.removed_columns)}"
        )
    if schema_drift.type_changes:
        important_issues.append(
            "Column type change(s): "
            + ", ".join(f"{tc.column} ({tc.previous_type} -> {tc.current_type})" for tc in schema_drift.type_changes)
        )
    for dist_delta in regression.numeric_distribution_changes:
        if dist_delta.change_kind == "potential_data_error":
            important_issues.append(f"{dist_delta.column}: {dist_delta.explanation}")

    if overall_status == "passed":
        summary_headline = f"All {len(rule_results)} contract check(s) passed for '{session.filename}'."
    elif overall_status == "warning":
        summary_headline = (
            f"Passed critical checks with warnings: {passed_count}/{len(rule_results)} rules passed."
        )
    else:
        summary_headline = (
            f"Validation failed: {error_failures} blocking rule(s) failed"
            + (" and schema drift detected." if drift_breaking else ".")
        )

    run_record = ContractRunRecord(
        run_id=uuid4().hex[:16],
        contract_id=contract.id,
        contract_name=contract.name,
        contract_version=contract.version,
        dataset_id=session.dataset_id,
        filename=session.filename,
        dataset_version=snapshot.version,
        executed_at=datetime.now(timezone.utc).isoformat(),
        overall_status=overall_status,  # type: ignore[arg-type]
        passed_rules_count=passed_count,
        failed_rules_count=error_failures,
        warning_rules_count=warning_failures,
        total_rules_count=len(rule_results),
        summary_headline=summary_headline,
        important_issues=important_issues[:10],
        rule_results=rule_results,
        schema_drift=schema_drift,
        regression=regression,
        row_count=current_stats.row_count,
        column_count=current_stats.column_count,
        missing_percentage=current_stats.missing_percentage,
        duplicate_row_count=current_stats.duplicate_row_count,
        linked_recipe_available=len(contract.linked_recipe) > 0,
    )

    return contract_store.record_run(
        contract_id=contract.id,
        record=run_record,
        stats_snapshot=current_stats,
        owner=owner,
    )


@router.get("/{contract_id}/runs", response_model=ContractRunsResponse)
def list_contract_runs(
    contract_id: str,
    contract_store: InMemoryContractStore = Depends(get_contract_store),
    owner: str = Depends(get_contract_owner),
) -> ContractRunsResponse:
    """Return actual stored validation runs for a Data Contract (newest first)."""
    contract = contract_store.get_contract(contract_id, owner=owner)
    return ContractRunsResponse(
        contract_id=contract.id,
        contract_name=contract.name,
        runs=contract_store.list_runs(contract_id, owner=owner),
    )
