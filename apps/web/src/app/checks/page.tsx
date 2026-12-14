"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Edit3,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { ContractEditorCard } from "@/components/contracts/ContractEditorCard";
import { ValidationRunView } from "@/components/contracts/ValidationRunView";
import {
  ApiError,
  createContract,
  deleteContract,
  exportContractBundle,
  fetchDatasetState,
  fetchHealth,
  generateContractFromDataset,
  importContractBundle,
  listContractRuns,
  listContracts,
  splitFilename,
  updateContract,
  validateDatasetWithContract,
} from "@/lib/api";
import {
  loadLocalContracts,
  removeLocalContract,
  saveLocalContract,
} from "@/lib/contractsStorage";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type {
  ContractRunRecord,
  DataContract,
  DataContractBase,
} from "@/types/contracts";
import type { DatasetStateResponse } from "@/types/quality";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { SiteFooter } from "@/components/SiteFooter";

function triggerJsonDownload(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ChecksWorkspace() {
  const searchParams = useSearchParams();
  const queryDatasetId = searchParams.get("datasetId");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(10);
  const [resolvedDatasetId, setResolvedDatasetId] = useState<string | null>(null);
  const [datasetState, setDatasetState] = useState<DatasetStateResponse | null>(null);

  const [contracts, setContracts] = useState<DataContract[]>([]);
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<ContractRunRecord | null>(null);
  const [runHistory, setRunHistory] = useState<ContractRunRecord[]>([]);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<"closed" | "create" | "edit">("closed");

  useEffect(() => {
    const controller = new AbortController();

    fetchHealth(controller.signal)
      .then((h) => {
        setApiHealth(h.status === "ok" ? "online" : "offline");
        if (h.max_upload_mb > 0) setMaxUploadMb(h.max_upload_mb);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setApiHealth("offline");
      });

    const targetId = queryDatasetId || getLatestDatasetId();
    setResolvedDatasetId(targetId);

    const loadAll = async () => {
      try {
        const [remoteContracts, ds] = await Promise.all([
          listContracts(controller.signal),
          targetId ? fetchDatasetState(targetId, controller.signal).catch(() => null) : Promise.resolve(null),
        ]);
        if (ds) setDatasetState(ds);

        // Merge any browser-saved contracts absent from backend memory
        const localSaved = loadLocalContracts();
        const remoteIds = new Set(remoteContracts.map((c) => c.id));
        const remoteNames = new Set(remoteContracts.map((c) => c.name));
        const merged = [...remoteContracts];
        for (const loc of localSaved) {
          if (!remoteIds.has(loc.id) && !remoteNames.has(loc.name)) {
            merged.push(loc);
          }
        }
        setContracts(merged);
        if (merged.length > 0) {
          setSelectedContractId(merged[0].id);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setErrorMessage(
          err instanceof ApiError ? err.message : "Could not load Data Quality Checks workspace."
        );
      } finally {
        setIsLoading(false);
      }
    };

    void loadAll();
    return () => controller.abort();
  }, [queryDatasetId]);

  useEffect(() => {
    if (!selectedContractId) {
      setRunHistory([]);
      return;
    }
    const controller = new AbortController();
    listContractRuns(selectedContractId, controller.signal)
      .then((runs) => {
        setRunHistory(runs);
        if (runs.length > 0) {
          setLatestRun(runs[0]);
        }
      })
      .catch(() => {
        // Local-only cached contracts not yet synced to backend have 0 backend runs until imported
        setRunHistory([]);
      });
    return () => controller.abort();
  }, [selectedContractId]);

  const selectedContract = contracts.find((c) => c.id === selectedContractId) ?? null;

  const ensureContractOnBackend = async (contract: DataContract): Promise<DataContract> => {
    try {
      const remote = await listContracts();
      if (remote.some((r) => r.id === contract.id)) return contract;
    } catch {
      // fall through to import attempt
    }
    const imported = await importContractBundle({
      name: contract.name,
      description: contract.description,
      source_dataset_id: contract.source_dataset_id,
      source_filename: contract.source_filename,
      rules: contract.rules,
      expected_schema: contract.expected_schema,
      monitored_kpi_columns: contract.monitored_kpi_columns,
      linked_recipe: contract.linked_recipe,
    });
    removeLocalContract(contract.id);
    saveLocalContract(imported);
    setContracts((prev) => [imported, ...prev.filter((c) => c.id !== contract.id)]);
    setSelectedContractId(imported.id);
    return imported;
  };

  const handleGenerateStarter = async () => {
    if (!datasetState) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const created = await generateContractFromDataset(datasetState.dataset_id, {
        include_recipe: true,
      });
      saveLocalContract(created);
      setContracts((prev) => [created, ...prev]);
      setSelectedContractId(created.id);
      setEditorMode("closed");
      const firstRun = await validateDatasetWithContract(
        created.id,
        datasetState.dataset_id,
        datasetState.current_version
      );
      setLatestRun(firstRun);
      setRunHistory((prev) => [firstRun, ...prev]);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : "Failed to generate contract from dataset."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveContract = async (payload: DataContractBase, existingId?: string) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const saved = existingId
        ? await updateContract(existingId, payload)
        : await createContract(payload);
      saveLocalContract(saved);
      setContracts((prev) => {
        const filtered = prev.filter((c) => c.id !== saved.id);
        return [saved, ...filtered];
      });
      setSelectedContractId(saved.id);
      setEditorMode("closed");
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : "Failed to save contract.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteContract = async (contractId: string) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteContract(contractId).catch(() => undefined);
      removeLocalContract(contractId);
      setContracts((prev) => {
        const remaining = prev.filter((c) => c.id !== contractId);
        if (selectedContractId === contractId) {
          setSelectedContractId(remaining[0]?.id ?? null);
          setLatestRun(null);
        }
        return remaining;
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRunValidation = async () => {
    if (!selectedContract || !datasetState) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const active = await ensureContractOnBackend(selectedContract);
      const run = await validateDatasetWithContract(
        active.id,
        datasetState.dataset_id,
        datasetState.current_version
      );
      setLatestRun(run);
      setRunHistory((prev) => [run, ...prev]);
      setContracts((prev) =>
        prev.map((c) => (c.id === active.id ? { ...c, run_count: c.run_count + 1 } : c))
      );
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : "Failed to execute quality checks.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportContract = async () => {
    if (!selectedContract) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const active = await ensureContractOnBackend(selectedContract);
      const bundle = await exportContractBundle(active.id);
      const slug = active.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "contract";
      triggerJsonDownload(bundle, `${slug}_contract.json`);
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : "Failed to export contract.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = await importContractBundle(parsed);
      saveLocalContract(imported);
      setContracts((prev) => [imported, ...prev]);
      setSelectedContractId(imported.id);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : "Could not parse or validate the uploaded contract JSON file."
      );
    } finally {
      setIsBusy(false);
      e.target.value = "";
    }
  };

  const filenameParts = datasetState ? splitFilename(datasetState.filename) : null;

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#checks-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      <Navbar
        apiHealth={apiHealth}
        maxUploadMb={maxUploadMb}
        variant="workspace"
        activeDatasetId={resolvedDatasetId}
      />

      <main className="mx-auto max-w-6xl px-5 py-10 sm:py-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href={
                resolvedDatasetId
                  ? `/workspace?datasetId=${encodeURIComponent(resolvedDatasetId)}`
                  : "/"
              }
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0071e3] hover:underline"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Back to Actions</span>
            </Link>
            <h1
              id="checks-heading"
              tabIndex={-1}
              className="mt-2 text-3xl font-semibold tracking-tight text-[#1d1d1f] sm:text-4xl"
            >
              Data Quality Checks
            </h1>
            <p className="mt-1 text-sm text-[#6e6e73]">
              Define reusable validation rules, detect schema drift, and monitor regressions across
              recurring uploads.
            </p>
          </div>

          {datasetState && filenameParts && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-black/8 bg-white px-4 py-2 shadow-2xs">
              <FileTypeIcon name={`${filenameParts.stem}${filenameParts.ext}`} className="size-5 shrink-0" />
              <span className="filename max-w-xs text-sm font-medium text-[#1d1d1f]">
                <span>{filenameParts.stem}</span>
                {filenameParts.ext}
              </span>
              <span className="rounded-full bg-[#f5f5f7] px-2.5 py-0.5 font-mono text-xs text-[#6e6e73]">
                v{datasetState.current_version}
              </span>
            </div>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Contract check error</p>
              <p className="mt-0.5 text-rose-800">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <progress aria-label="Loading quality checks" className="loading-spinner mx-auto" />
            <p className="mt-4 text-sm font-medium text-[#1d1d1f]">
              Loading contracts and monitoring workspace...
            </p>
          </div>
        ) : (
          <div className="mt-8 space-y-6">
            {/* Contracts Control Bar */}
            <section
              aria-labelledby="contracts-bar-heading"
              className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="size-5 text-[#0071e3]" aria-hidden="true" />
                  <div>
                    <h2 id="contracts-bar-heading" className="text-base font-semibold text-[#1d1d1f]">
                      Reusable Data Contracts ({contracts.length})
                    </h2>
                    <p className="text-xs text-[#6e6e73]">
                      Create rules once, then validate every future monthly CSV or table upload.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {datasetState && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleGenerateStarter}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1d1d1f] px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-black disabled:opacity-50"
                    >
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      <span>Generate From Dataset</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setEditorMode("create")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-2 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>New Contract</span>
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={handleImportFile}
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-2 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    <span>Import JSON</span>
                  </button>
                </div>
              </div>

              {datasetState && (
                <p className="mt-3 text-xs text-[#6e6e73]" data-testid="contract-source-note">
                  {datasetState.current_version === 0 ? (
                    <>
                      Generated rules describe your file as uploaded (not cleaned yet).{" "}
                      <Link
                        href={`/quality?datasetId=${encodeURIComponent(datasetState.dataset_id)}`}
                        className="font-medium text-[#0071e3] hover:underline"
                      >
                        Apply the safe fixes first
                      </Link>{" "}
                      so the rules describe clean data.
                    </>
                  ) : (
                    `Generated rules describe your cleaned version (v${datasetState.current_version}) and link the steps that made it.`
                  )}
                </p>
              )}

              {contracts.length > 0 ? (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/8 bg-[#fbfbfd] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <label htmlFor="active-contract-select" className="text-xs font-medium text-[#6e6e73]">
                      Active Contract
                    </label>
                    <select
                      id="active-contract-select"
                      value={selectedContract?.id ?? ""}
                      onChange={(e) => {
                        setSelectedContractId(e.target.value);
                        setLatestRun(null);
                      }}
                      className="rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
                    >
                      {contracts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.rules.length} rules • v{c.version})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedContract && (
                    <div className="flex flex-wrap items-center gap-2">
                      {datasetState && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleRunValidation}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-[#0077ed] disabled:opacity-50"
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          <span>Run Checks</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setEditorMode("edit")}
                        className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
                      >
                        <Edit3 className="size-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleExportContract}
                        className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        <span>Export JSON</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteContract(selectedContract.id)}
                        aria-label={`Delete contract ${selectedContract.name}`}
                        className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-5 rounded-2xl border border-dashed border-black/12 bg-[#fbfbfd] p-5 text-xs text-[#6e6e73]">
                  {datasetState
                    ? "No contracts saved yet. Click 'Generate From Dataset' for a 1-click baseline contract, or create custom rules manually."
                    : "No contracts saved yet. Upload a CSV or table PDF first, or import a saved contract JSON file."}
                </div>
              )}
            </section>

            {editorMode !== "closed" && (
              <ContractEditorCard
                initialContract={editorMode === "edit" ? selectedContract : null}
                availableColumns={datasetState?.columns ?? []}
                currentDatasetId={datasetState?.dataset_id ?? null}
                currentFilename={datasetState?.filename ?? null}
                isBusy={isBusy}
                onSave={handleSaveContract}
                onCancel={() => setEditorMode("closed")}
              />
            )}

            {runHistory.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6e6e73]">
                <span>Recorded Runs ({runHistory.length}):</span>
                {runHistory.slice(0, 5).map((r) => (
                  <button
                    key={r.run_id}
                    type="button"
                    onClick={() => setLatestRun(r)}
                    className={`rounded-full border px-3 py-1 font-medium transition ${
                      latestRun?.run_id === r.run_id
                        ? "border-[#0071e3] bg-[#0071e3]/10 text-[#0071e3]"
                        : "border-black/10 bg-white text-[#1d1d1f]"
                    }`}
                  >
                    {r.filename} ({r.overall_status})
                  </button>
                ))}
              </div>
            )}

            {latestRun && <ValidationRunView run={latestRun} />}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export default function ChecksPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--bg-canvas)] p-10 text-center text-sm text-[#6e6e73]">
          Loading Data Quality Checks...
        </div>
      }
    >
      <ChecksWorkspace />
    </Suspense>
  );
}
