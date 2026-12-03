"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Download, FileSpreadsheet } from "lucide-react";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { BeforeAfterComparison } from "@/components/quality/BeforeAfterComparison";
import { CleaningWorkbench } from "@/components/quality/CleaningWorkbench";
import { FlaggedRowsPanel } from "@/components/quality/FlaggedRowsPanel";
import { QualityOverviewMetrics } from "@/components/quality/QualityOverviewMetrics";
import { QualityScoreCard } from "@/components/quality/QualityScoreCard";
import { RecommendationsPanel } from "@/components/quality/RecommendationsPanel";
import { ReproducibleRecipesCard } from "@/components/quality/ReproducibleRecipesCard";
import {
  ApiError,
  applyCleaning,
  fetchDatasetState,
  fetchHealth,
  getExportCsvUrl,
  previewCleaning,
  resetDataset,
  splitFilename,
  undoCleaning,
} from "@/lib/api";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type {
  CleaningOperation,
  CleaningResponse,
  DatasetStateResponse,
} from "@/types/quality";

function QualityWorkspace() {
  const searchParams = useSearchParams();
  const queryDatasetId = searchParams.get("datasetId");

  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(10);
  const [resolvedDatasetId, setResolvedDatasetId] = useState<string | null>(null);
  const [datasetState, setDatasetState] = useState<DatasetStateResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [queuedOperations, setQueuedOperations] = useState<CleaningOperation[]>([]);
  const [comparison, setComparison] = useState<CleaningResponse | null>(null);
  // Fingerprint of the exact queue (and dataset version) that was last previewed. Apply is only
  // allowed for that same queue, so nothing is committed without the user seeing its impact first.
  const [previewedKey, setPreviewedKey] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetchHealth(controller.signal)
      .then((health) => {
        setApiHealth(health.status === "ok" ? "online" : "offline");
        if (health.max_upload_mb > 0) setMaxUploadMb(health.max_upload_mb);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setApiHealth("offline");
      });

    const targetId = queryDatasetId || getLatestDatasetId();
    setResolvedDatasetId(targetId);

    if (!targetId) {
      setIsLoading(false);
      return () => controller.abort();
    }

    setIsLoading(true);
    setErrorMessage(null);
    fetchDatasetState(targetId, controller.signal)
      .then((state) => {
        setDatasetState(state);
        setApiHealth("online");
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setErrorMessage(
          error instanceof ApiError
            ? error.message
            : "Could not load dataset profile from the backend."
        );
      })
      .finally(() => {
        setIsLoading(false);
      });

    return () => controller.abort();
  }, [queryDatasetId]);

  const handleQueueOperation = (op: CleaningOperation) => {
    setErrorMessage(null);
    setQueuedOperations((prev) => [...prev, op]);
  };

  const handleRemoveQueued = (index: number) => {
    setQueuedOperations((prev) => prev.filter((_, idx) => idx !== index));
  };

  const queueKey = (ops: CleaningOperation[], version: number) =>
    JSON.stringify({ version, ops });

  const runPreview = async (operations: CleaningOperation[]) => {
    if (!datasetState || operations.length === 0) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const resp = await previewCleaning(datasetState.dataset_id, operations);
      setComparison(resp);
      setPreviewedKey(queueKey(operations, resp.current_version));
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError ? error.message : "Failed to preview cleaning changes."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handlePreview = () => runPreview(queuedOperations);

  // Quick fixes are added to the queue and previewed; they are never committed directly.
  const handlePreviewRecommended = (operations: CleaningOperation[]) => {
    const next = [...queuedOperations, ...operations];
    setQueuedOperations(next);
    void runPreview(next);
  };

  const canApply =
    datasetState !== null &&
    queuedOperations.length > 0 &&
    previewedKey === queueKey(queuedOperations, datasetState.current_version);

  const syncFromMutationResponse = (resp: CleaningResponse) => {
    setComparison(resp);
    setPreviewedKey(null);
    setDatasetState((prev) =>
      prev
        ? {
            ...prev,
            current_version: resp.current_version,
            can_undo: resp.can_undo,
            row_count: resp.after_profile.row_count,
            column_count: resp.after_profile.column_count,
            columns: resp.after_columns,
            preview_rows: resp.after_preview_rows,
            profile: resp.after_profile,
            history: resp.history,
          }
        : prev
    );
  };

  const handleQueueBatch = (operations: CleaningOperation[]) => {
    setQueuedOperations((prev) => [...prev, ...operations]);
  };

  const handleApply = async () => {
    if (!datasetState || !canApply) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const resp = await applyCleaning(datasetState.dataset_id, queuedOperations);
      syncFromMutationResponse(resp);
      setQueuedOperations([]);
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError ? error.message : "Failed to apply cleaning operations."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUndo = async () => {
    if (!datasetState) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const resp = await undoCleaning(datasetState.dataset_id);
      syncFromMutationResponse(resp);
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : "Failed to undo cleaning step.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleReset = async () => {
    if (!datasetState) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const resp = await resetDataset(datasetState.dataset_id);
      syncFromMutationResponse(resp);
      setQueuedOperations([]);
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : "Failed to reset dataset.");
    } finally {
      setIsBusy(false);
    }
  };

  const filenameParts = datasetState ? splitFilename(datasetState.filename) : null;

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#quality-heading" className="skip-link visually-hidden">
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
              id="quality-heading"
              tabIndex={-1}
              className="mt-2 text-3xl font-semibold tracking-tight text-[#1d1d1f] sm:text-4xl"
            >
              Clean My Data
            </h1>
          </div>

          {datasetState && filenameParts && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2.5 rounded-2xl border border-black/8 bg-white px-4 py-2 shadow-2xs">
                <FileSpreadsheet className="size-4 text-[#0071e3]" aria-hidden="true" />
                <span className="filename max-w-xs text-sm font-medium text-[#1d1d1f]">
                  <span>{filenameParts.stem}</span>
                  {filenameParts.ext}
                </span>
                <span className="rounded-full bg-[#f5f5f7] px-2.5 py-0.5 font-mono text-xs text-[#6e6e73]">
                  v{datasetState.current_version}
                </span>
              </div>
              <a
                href={getExportCsvUrl(datasetState.dataset_id, datasetState.current_version)}
                download
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#0077ed] to-[#005ec4] px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#0071e3]/30 ring-2 ring-[#0071e3]/20 ring-offset-2 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-[#0071e3]/40 hover:brightness-105 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>Download Cleaned CSV</span>
              </a>
              <Link
                href={`/checks?datasetId=${encodeURIComponent(datasetState.dataset_id)}`}
                className="inline-flex items-center rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
              >
                Quality Checks
              </Link>
              <Link
                href={`/eda?datasetId=${encodeURIComponent(datasetState.dataset_id)}&version=${datasetState.current_version}`}
                className="inline-flex items-center rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
              >
                Explore Insights
              </Link>
            </div>
          )}
        </div>

        {isLoading && (
          <div className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <p className="text-sm font-medium text-[#1d1d1f]">
              Profiling dataset quality and statistics...
            </p>
            <div className="mx-auto mt-4 max-w-xs">
              <label htmlFor="profile-progress" className="visually-hidden">
                Profiling dataset
              </label>
              <progress id="profile-progress" className="datapilot-progress" />
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Operation error</p>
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

        {!isLoading && !datasetState && (
          <section className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <h2 className="text-lg font-semibold text-[#1d1d1f]">No active dataset loaded</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#6e6e73]">
              Upload a CSV file on the homepage first to run profiling, compute your Data Quality
              Score, and preview reversible cleaning transformations.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex items-center justify-center rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#0077ed]"
            >
              Upload a CSV File
            </Link>
          </section>
        )}

        {!isLoading && datasetState && (
          <div className="mt-8 space-y-6">
            <QualityScoreCard profile={datasetState.profile} />

            <RecommendationsPanel
              recommendations={datasetState.profile.recommendations}
              isBusy={isBusy}
              onQueueOperation={handleQueueOperation}
              onPreviewOne={(op) => handlePreviewRecommended([op])}
              onPreviewAll={handlePreviewRecommended}
            />

            <CleaningWorkbench
              columns={datasetState.profile.columns}
              queuedOperations={queuedOperations}
              history={datasetState.history}
              currentVersion={datasetState.current_version}
              canUndo={datasetState.can_undo}
              isBusy={isBusy}
              onAddOperation={handleQueueOperation}
              onRemoveOperation={handleRemoveQueued}
              onClearQueue={() => setQueuedOperations([])}
              onPreview={handlePreview}
              onApply={handleApply}
              canApply={canApply}
              onUndo={handleUndo}
              onReset={handleReset}
            />

            {comparison && <BeforeAfterComparison comparison={comparison} />}

            <QualityOverviewMetrics profile={datasetState.profile} />

            <FlaggedRowsPanel flaggedRows={datasetState.profile.flagged_rows ?? []} />

            {/* ReproducibleRecipesCard hidden — not user-facing */}
          </div>
        )}
      </main>
    </div>
  );
}

export default function QualityPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--bg-canvas)] p-10 text-center text-sm text-[#6e6e73]">
          Loading Data Quality workspace...
        </div>
      }
    >
      <QualityWorkspace />
    </Suspense>
  );
}
