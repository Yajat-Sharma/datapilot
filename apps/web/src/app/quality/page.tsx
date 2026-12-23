"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { ApplySafeFixesCard } from "@/components/quality/ApplySafeFixesCard";
import { BeforeAfterComparison } from "@/components/quality/BeforeAfterComparison";
import { CleaningWorkbench, describeOperation } from "@/components/quality/CleaningWorkbench";
import { PipelineView } from "@/components/quality/PipelineView";
import { CleanedFileCard, describeLeftBlank } from "@/components/quality/CleanedFileCard";
import { HealthScoreCard } from "@/components/quality/HealthScoreCard";
import { ReproducibleRecipesCard } from "@/components/quality/ReproducibleRecipesCard";
import {
  ApiError,
  applyAutoClean,
  applyCleaning,
  fetchAutoClean,
  fetchDatasetState,
  fetchHealth,
  getAutoCleanExportUrl,
  getExportCsvUrl,
  previewCleaning,
  resetDataset,
  splitFilename,
  undoCleaning,
  EXPORT_FORMAT_LABELS,
  exportFormatForFilename,
  type ExportFormat,
} from "@/lib/api";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type {
  AutoCleanResponse,
  CleaningOperation,
  CleaningResponse,
  DatasetStateResponse,
} from "@/types/quality";
import { SiteFooter } from "@/components/SiteFooter";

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
  // Errors from custom cleaning steps show inside that section, not at the top of the page.
  const [actionError, setActionError] = useState<string | null>(null);
  const [autoClean, setAutoClean] = useState<AutoCleanResponse | null>(null);
  const [autoCleanError, setAutoCleanError] = useState<string | null>(null);
  // "Apply all safe fixes": its own error, and the fixes the last apply had to leave out.
  const [applyFixesError, setApplyFixesError] = useState<string | null>(null);
  const [skippedFixSteps, setSkippedFixSteps] = useState<number[]>([]);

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
    setAutoClean(null);
    setAutoCleanError(null);
    fetchAutoClean(targetId, controller.signal)
      .then(setAutoClean)
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAutoCleanError(
          error instanceof ApiError ? error.message : "Could not prepare the cleaned file."
        );
      });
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
    setActionError(null);
    setQueuedOperations((prev) => [...prev, op]);
  };

  const handleRemoveQueued = (index: number) => {
    setActionError(null);
    setQueuedOperations((prev) => prev.filter((_, idx) => idx !== index));
  };

  const queueKey = (ops: CleaningOperation[], version: number) =>
    JSON.stringify({ version, ops });

  const runPreview = async (operations: CleaningOperation[]) => {
    if (!datasetState || operations.length === 0) return;
    setIsBusy(true);
    setActionError(null);
    try {
      const resp = await previewCleaning(datasetState.dataset_id, operations);
      setComparison(resp);
      setPreviewedKey(queueKey(operations, resp.current_version));
    } catch (error) {
      setActionError(
        error instanceof ApiError ? error.message : "Failed to preview cleaning changes."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handlePreview = () => runPreview(queuedOperations);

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

  const handleApply = async () => {
    if (!datasetState || !canApply) return;
    setIsBusy(true);
    setActionError(null);
    try {
      const resp = await applyCleaning(datasetState.dataset_id, queuedOperations);
      syncFromMutationResponse(resp);
      setQueuedOperations([]);
    } catch (error) {
      setActionError(
        error instanceof ApiError ? error.message : "Failed to apply cleaning operations."
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleApplySafeFixes = async (skipSteps: number[]) => {
    if (!datasetState) return;
    setIsBusy(true);
    setApplyFixesError(null);
    try {
      const resp = await applyAutoClean(datasetState.dataset_id, {
        skipSteps,
        expectedVersion: datasetState.current_version,
      });
      syncFromMutationResponse(resp);
      setSkippedFixSteps(resp.skipped_steps);
    } catch (error) {
      setApplyFixesError(error instanceof ApiError ? error.message : "Failed to apply the fixes.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleUndo = async () => {
    if (!datasetState) return;
    setIsBusy(true);
    setActionError(null);
    try {
      const resp = await undoCleaning(datasetState.dataset_id);
      syncFromMutationResponse(resp);
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "Failed to undo cleaning step.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleReset = async () => {
    if (!datasetState) return;
    setIsBusy(true);
    setActionError(null);
    try {
      const resp = await resetDataset(datasetState.dataset_id);
      syncFromMutationResponse(resp);
      setQueuedOperations([]);
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "Failed to reset dataset.");
    } finally {
      setIsBusy(false);
    }
  };

  const filenameParts = datasetState ? splitFilename(datasetState.filename) : null;
  const fileFormat: ExportFormat = datasetState ? exportFormatForFilename(datasetState.filename) : "csv";
  const formatLabel = EXPORT_FORMAT_LABELS[fileFormat];
  // The other spreadsheet formats are offered as smaller links beside the main download.
  const otherFormats = (["csv", "xlsx"] as const).filter((format) => format !== fileFormat);
  const customSteps = datasetState ? datasetState.history.slice(1).map((snap) => snap.label) : [];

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
                <FileTypeIcon name={`${filenameParts.stem}${filenameParts.ext}`} className="size-5 shrink-0" />
                <span className="filename max-w-xs text-sm font-medium text-[#1d1d1f]">
                  <span>{filenameParts.stem}</span>
                  {filenameParts.ext}
                </span>
              </div>
              <Link
                href={`/eda?datasetId=${encodeURIComponent(datasetState.dataset_id)}`}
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
              Loading your file...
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
              Upload a file on the homepage first, then come back here to download a cleaned copy.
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
            {autoClean ? (
              <>
                <CleanedFileCard
                  headingId="cleaned-file-heading"
                  title="Download a cleaned copy · Automatic"
                  subtitle="Includes all safe fixes, even unchecked ones. Downloading it leaves your workspace unchanged."
                  note={describeLeftBlank(autoClean.diff.missing_cells_after, datasetState.profile.columns)}
                  downloadHref={getAutoCleanExportUrl(datasetState.dataset_id, fileFormat)}
                  downloadLabel={`Download cleaned ${formatLabel}`}
                  alternateDownloads={otherFormats.map((format) => ({
                    href: getAutoCleanExportUrl(datasetState.dataset_id, format),
                    label: EXPORT_FORMAT_LABELS[format],
                  }))}
                  diff={autoClean.diff}
                  fixes={autoClean.fixes}
                  columns={autoClean.after_columns}
                  rows={autoClean.after_preview_rows}
                  preview={{
                    datasetId: datasetState.dataset_id,
                    which: "auto_clean",
                    fileLabel: `${splitFilename(datasetState.filename).stem}_cleaned.${fileFormat}`,
                  }}
                />
                <ApplySafeFixesCard
                  steps={autoClean.steps ?? []}
                  currentVersion={datasetState.current_version}
                  history={datasetState.history}
                  isBusy={isBusy}
                  onApply={handleApplySafeFixes}
                  onUndo={datasetState.can_undo ? handleUndo : undefined}
                  skippedSteps={skippedFixSteps}
                  error={applyFixesError}
                />
                <HealthScoreCard
                  scoreBefore={autoClean.quality_score_before}
                  scoreAfter={autoClean.quality_score_after}
                  breakdown={autoClean.score_breakdown_after}
                  emptyCells={autoClean.diff.missing_cells_after}
                />
              </>
            ) : autoCleanError ? (
              <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900">
                {autoCleanError} You can still clean it step by step below.
              </p>
            ) : (
              <div className="rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
                <p className="text-sm font-medium text-[#1d1d1f]">Cleaning your file...</p>
                <div className="mx-auto mt-4 max-w-xs">
                  <label htmlFor="auto-clean-progress" className="visually-hidden">
                    Cleaning your file
                  </label>
                  <progress id="auto-clean-progress" className="datapilot-progress" />
                </div>
              </div>
            )}

            <PipelineView
              history={datasetState.history}
              queuedOperations={queuedOperations}
              describeOperation={describeOperation}
              isBusy={isBusy}
            />

            <CleaningWorkbench
              columns={datasetState.profile.columns}
              nearDuplicateGroups={datasetState.profile.near_duplicate_groups}
              nearDuplicateGroupCount={datasetState.profile.near_duplicate_group_count}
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
              error={actionError}
              onDismissError={() => setActionError(null)}
            />

            {comparison?.is_preview && <BeforeAfterComparison comparison={comparison} />}

            {customSteps.length > 0 && (
              <CleanedFileCard
                headingId="custom-file-heading"
                tone="secondary"
                title="Custom cleaned file · Saved version"
                subtitle={`Download workspace version ${datasetState.current_version} with the fixes you applied.`}
                downloadHref={getExportCsvUrl(
                  datasetState.dataset_id,
                  datasetState.current_version,
                  fileFormat
                )}
                downloadLabel={`Download custom ${formatLabel}`}
                alternateDownloads={otherFormats.map((format) => ({
                  href: getExportCsvUrl(datasetState.dataset_id, datasetState.current_version, format),
                  label: EXPORT_FORMAT_LABELS[format],
                }))}
                changes={customSteps}
                fixes={[]}
                columns={datasetState.columns}
                rows={datasetState.preview_rows}
                preview={{
                  datasetId: datasetState.dataset_id,
                  which: "current",
                  fileLabel: `${splitFilename(datasetState.filename).stem}_custom.${fileFormat}`,
                }}
              />
            )}

            <ReproducibleRecipesCard
              datasetId={datasetState.dataset_id}
              filename={datasetState.filename}
              columns={datasetState.columns}
              currentVersion={datasetState.current_version}
              onQueueBatch={(ops) => {
                setPreviewedKey(null);
                setQueuedOperations((prev) => [...prev, ...ops]);
              }}
            />
          </div>
        )}
      </main>
      <SiteFooter />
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
