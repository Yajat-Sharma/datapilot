"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  Download,
  FileSpreadsheet,
  SlidersHorizontal,
} from "lucide-react";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import {
  ApiError,
  fetchDatasetEda,
  fetchHealth,
  getInsightsWordUrl,
  splitFilename,
  type EdaSource,
} from "@/lib/api";
import { DetailedNotes, InsightsSummary } from "@/components/eda/InsightsSummary";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type { EdaReportResponse } from "@/types/eda";

// ── Lazy-load heavy sections so the initial JS bundle stays small ──────────
const SectionSkeleton = () => (
  <div className="mt-4 h-32 animate-pulse rounded-2xl bg-[#f5f5f7]" />
);

const InteractiveChartsSection = dynamic(
  () => import("@/components/eda/InteractiveChartsSection").then((m) => ({ default: m.InteractiveChartsSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const RelationshipsSection = dynamic(
  () => import("@/components/eda/RelationshipsSection").then((m) => ({ default: m.RelationshipsSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const StatisticalSummaryTable = dynamic(
  () => import("@/components/eda/StatisticalSummaryTable").then((m) => ({ default: m.StatisticalSummaryTable })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const NumericalAnalysisSection = dynamic(
  () => import("@/components/eda/NumericalAnalysisSection").then((m) => ({ default: m.NumericalAnalysisSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const CorrelationMatrixSection = dynamic(
  () => import("@/components/eda/CorrelationMatrixSection").then((m) => ({ default: m.CorrelationMatrixSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const CategoricalAnalysisSection = dynamic(
  () => import("@/components/eda/CategoricalAnalysisSection").then((m) => ({ default: m.CategoricalAnalysisSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function EdaWorkspace() {
  const searchParams = useSearchParams();
  const queryDatasetId = searchParams.get("datasetId");
  const queryVersionRaw = searchParams.get("version");
  // Default to the cleaned file; a ?version=N link opens that stored version instead.
  const initialSource: EdaSource =
    queryVersionRaw !== null && queryVersionRaw !== "" && !Number.isNaN(Number(queryVersionRaw))
      ? Number(queryVersionRaw)
      : "cleaned";

  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(10);
  const [resolvedDatasetId, setResolvedDatasetId] = useState<string | null>(null);
  const [source, setSource] = useState<EdaSource>(initialSource);
  const [edaReport, setEdaReport] = useState<EdaReportResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Simple by default: summary, findings and charts. Everything technical sits in Advanced insights.
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  useEffect(() => {
    setSource(initialSource);
  }, [initialSource, queryDatasetId]);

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
    fetchDatasetEda(targetId, source, controller.signal)
      .then((report) => {
        setEdaReport(report);
        setApiHealth("online");
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setErrorMessage(
          error instanceof ApiError
            ? error.message
            : "Could not load EDA report from the backend."
        );
      })
      .finally(() => {
        setIsLoading(false);
      });

    return () => controller.abort();
  }, [queryDatasetId, source]);

  const filenameParts = edaReport ? splitFilename(edaReport.overview.filename) : null;

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#eda-heading" className="skip-link visually-hidden">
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
              id="eda-heading"
              tabIndex={-1}
              className="mt-2 text-3xl font-semibold tracking-tight text-[#1d1d1f] sm:text-4xl"
            >
              Explore Insights
            </h1>
          </div>

          {edaReport && filenameParts && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2.5 rounded-2xl border border-black/8 bg-white px-4 py-2 shadow-2xs">
                <FileSpreadsheet className="size-4 text-[#0071e3]" aria-hidden="true" />
                <span className="filename max-w-xs text-sm font-medium text-[#1d1d1f]">
                  <span>{filenameParts.stem}</span>
                  {filenameParts.ext}
                </span>
                <span className="rounded-full bg-[#f0f7ff] px-2.5 py-0.5 text-xs font-medium text-[#0071e3]">
                  {edaReport.overview.is_cleaned_file
                    ? "Cleaned file"
                    : edaReport.overview.version === 0
                    ? "Original upload"
                    : "Custom cleaned file"}
                </span>
              </div>

              <a
                href={getInsightsWordUrl(edaReport.overview.dataset_id, source)}
                download
                className="inline-flex items-center gap-2 rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#0071e3]/25 transition hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>Download summary (Word)</span>
              </a>
            </div>
          )}
        </div>

        {isLoading && (
          <div className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <progress aria-label="Running Exploratory Data Analysis" className="loading-spinner mx-auto" />
            <p className="mt-4 text-sm font-medium text-[#1d1d1f]">
              Looking through your data...
            </p>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Insights error</p>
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

        {!isLoading && !edaReport && (
          <section className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <h2 className="text-lg font-semibold text-[#1d1d1f]">No active dataset loaded</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#6e6e73]">
              Upload a file on the homepage first, then come back here to see what it says.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex items-center justify-center rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#0077ed]"
            >
              Upload a File
            </Link>
          </section>
        )}

        {!isLoading && edaReport && (
          <div className="mt-8 space-y-6">
            <InsightsSummary
              datasetId={edaReport.overview.dataset_id}
              overview={edaReport.overview}
              summary={edaReport.executive_summary}
              numericAnalysis={edaReport.numeric_analysis}
              categoricalAnalysis={edaReport.categorical_analysis}
              correlations={edaReport.correlations}
            />

            <InteractiveChartsSection
              numericAnalysis={edaReport.numeric_analysis}
              categoricalAnalysis={edaReport.categorical_analysis}
              groupbySummaries={edaReport.relationships.groupby_summaries}
            />

            {/* Everything technical lives here, closed by default. */}
            <section
              aria-labelledby="advanced-heading"
              className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
            >
              <button
                type="button"
                aria-expanded={showAdvanced}
                aria-controls="advanced-panel"
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="flex w-full items-center justify-between gap-4 text-left"
              >
                <span className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-9 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#1d1d1f]"
                  >
                    <SlidersHorizontal className="size-4" />
                  </span>
                  <span>
                    <span id="advanced-heading" className="block text-base font-semibold text-[#1d1d1f]">
                      Advanced insights
                    </span>
                    <span className="block text-xs text-[#6e6e73]">
                      Pick which file to look at, build your own comparisons, and see the full
                      statistics.
                    </span>
                  </span>
                </span>
                <ChevronDown
                  className={`size-5 shrink-0 text-[#6e6e73] transition-transform ${showAdvanced ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              {showAdvanced && (
                <div id="advanced-panel" className="mt-6 space-y-6">
                  <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
                    <div>
                      <label htmlFor="eda-source-select" className="block text-xs font-medium text-[#6e6e73]">
                        Which file to look at
                      </label>
                      <select
                        id="eda-source-select"
                        value={String(source)}
                        onChange={(e) =>
                          setSource(e.target.value === "cleaned" ? "cleaned" : Number(e.target.value))
                        }
                        className="mt-1.5 rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
                      >
                        <option value="cleaned">Cleaned file (recommended)</option>
                        {edaReport.overview.available_versions.map((snap) => (
                          <option key={snap.version} value={snap.version}>
                            {snap.version === 0
                              ? `Original upload (${snap.row_count} rows)`
                              : `Custom cleaned file, step ${snap.version}: ${snap.label}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    {filenameParts && (
                      <button
                        type="button"
                        onClick={() =>
                          triggerDownload(
                            JSON.stringify(edaReport, null, 2),
                            `${filenameParts.stem}_insights.json`,
                            "application/json;charset=utf-8"
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        <span>Download full data (.json)</span>
                      </button>
                    )}
                  </div>

                  <DetailedNotes summary={edaReport.executive_summary} />

                  <RelationshipsSection
                    datasetId={edaReport.overview.dataset_id}
                    version={source}
                    numericColumns={edaReport.numeric_analysis}
                    categoricalColumns={edaReport.categorical_analysis}
                    relationships={edaReport.relationships}
                  />

                  <StatisticalSummaryTable numericAnalysis={edaReport.numeric_analysis} />

                  <NumericalAnalysisSection numericAnalysis={edaReport.numeric_analysis} />

                  <CorrelationMatrixSection correlations={edaReport.correlations} />

                  <CategoricalAnalysisSection categoricalAnalysis={edaReport.categorical_analysis} />
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default function EdaPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--bg-canvas)] p-10 text-center text-sm text-[#6e6e73]">
          Loading Explore Insights...
        </div>
      }
    >
      <EdaWorkspace />
    </Suspense>
  );
}
