"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Download,
  FileSpreadsheet,
  SlidersHorizontal,
} from "lucide-react";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { ApiError, fetchDatasetEda, fetchHealth, splitFilename } from "@/lib/api";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type { EdaReportResponse } from "@/types/eda";

// ── Lazy-load heavy sections so the initial JS bundle stays small ──────────
const SectionSkeleton = () => (
  <div className="mt-4 h-32 animate-pulse rounded-2xl bg-[#f5f5f7]" />
);

const ExecutiveSummaryView = dynamic(
  () => import("@/components/eda/ExecutiveSummaryView").then((m) => ({ default: m.ExecutiveSummaryView })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const InteractiveChartsSection = dynamic(
  () => import("@/components/eda/InteractiveChartsSection").then((m) => ({ default: m.InteractiveChartsSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const RelationshipsSection = dynamic(
  () => import("@/components/eda/RelationshipsSection").then((m) => ({ default: m.RelationshipsSection })),
  { loading: () => <SectionSkeleton />, ssr: false }
);
const EdaOverviewSection = dynamic(
  () => import("@/components/eda/EdaOverviewSection").then((m) => ({ default: m.EdaOverviewSection })),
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

function buildMarkdownReport(report: EdaReportResponse): string {
  const { executive_summary: exec, overview } = report;
  const lines: string[] = [
    `# DataPilot Insights Report — ${overview.filename} (v${overview.version})`,
    "",
    `## Executive Summary (${exec.domain_context.domain_label})`,
    exec.dataset_overview,
    "",
    "### Key Findings",
    ...exec.key_findings.map(
      (f) => `- **${f.headline}** (${f.confidence_type.replace("_", " ")}): ${f.plain_explanation}`
    ),
    "",
    "### Suggested Next Steps",
    ...exec.next_steps.map((s) => `- ${s}`),
    "",
    "## Numeric Summary",
    "| Column | Count | Mean | Median | Std Dev | Min | Max | IQR Outliers |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const col of report.numeric_analysis) {
    lines.push(
      `| ${col.column} | ${col.count} | ${col.mean ?? "—"} | ${col.median ?? "—"} | ${col.std ?? "—"} | ${col.min ?? "—"} | ${col.max ?? "—"} | ${col.outliers.iqr_outlier_count} |`
    );
  }

  lines.push("", "## Methodology Note", report.correlations.methodology_note);
  return lines.join("\n");
}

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
  const initialVersion =
    queryVersionRaw !== null && !Number.isNaN(Number(queryVersionRaw))
      ? Number(queryVersionRaw)
      : null;

  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(10);
  const [resolvedDatasetId, setResolvedDatasetId] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(initialVersion);
  const [edaReport, setEdaReport] = useState<EdaReportResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Three information levels:
  // Level 1 (DEFAULT): Executive Summary (always visible first)
  // Level 2 (EXPLORE): Interactive charts, comparisons & trends
  // Level 3 (ADVANCED): Statistical tables, correlations, distributions (collapsed & hidden by default)
  const [showExplore, setShowExplore] = useState<boolean>(false);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  useEffect(() => {
    setSelectedVersion(initialVersion);
  }, [initialVersion, queryDatasetId]);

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
    fetchDatasetEda(targetId, selectedVersion, controller.signal)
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
  }, [queryDatasetId, selectedVersion]);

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
                <span className="flex items-center gap-1 rounded-full bg-[#f0f7ff] px-2.5 py-0.5 text-xs font-medium text-[#0071e3]">
                  {edaReport.overview.version_label}
                  <span className="text-[10px] font-normal text-[#6e6e73]">
                    · v{edaReport.overview.version}
                  </span>
                </span>
              </div>

              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    buildMarkdownReport(edaReport),
                    `${filenameParts.stem}_v${edaReport.overview.version}_insights.md`,
                    "text/markdown;charset=utf-8"
                  )
                }
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#0077ed] to-[#005ec4] px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#0071e3]/30 ring-2 ring-[#0071e3]/20 ring-offset-2 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-[#0071e3]/40 hover:brightness-105 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>Export Report (.md)</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    JSON.stringify(edaReport, null, 2),
                    `${filenameParts.stem}_v${edaReport.overview.version}_eda.json`,
                    "application/json;charset=utf-8"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-medium text-[#1d1d1f] shadow-sm transition hover:bg-[#f5f5f7]"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Export JSON</span>
              </button>
            </div>
          )}
        </div>

        {isLoading && (
          <div className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <progress aria-label="Running Exploratory Data Analysis" className="loading-spinner mx-auto" />
            <p className="mt-4 text-sm font-medium text-[#1d1d1f]">
              Preparing your executive summary and insights...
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
              Upload a CSV or table-based PDF first to view your executive summary, interactive
              visualizations, and detailed statistical analysis.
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
            {/* Level 1 — DEFAULT: Executive Summary & Key Findings */}
            <ExecutiveSummaryView
              datasetId={edaReport.overview.dataset_id}
              overview={edaReport.overview}
              summary={edaReport.executive_summary}
              selectedVersion={selectedVersion ?? edaReport.overview.version}
              onVersionChange={(ver) => setSelectedVersion(ver)}
            />

            {/* Level 2 — EXPLORE: Interactive Charts, Comparisons & Trends */}
            <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-9 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#0071e3]"
                  >
                    <BarChart3 className="size-4" />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
                      Explore
                    </p>
                    <h2 className="text-base font-semibold text-[#1d1d1f]">
                      Interactive Charts, Comparisons &amp; Trends
                    </h2>
                  </div>
                </div>

                <button
                  type="button"
                  aria-expanded={showExplore}
                  onClick={() => setShowExplore((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                >
                  <span>{showExplore ? "Hide Explore Visuals" : "Explore Visuals & Groups"}</span>
                  <ChevronDown
                    className={`size-3.5 transition-transform ${showExplore ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              </div>

              {showExplore && (
                <div className="mt-6 space-y-6">
                  <InteractiveChartsSection
                    numericAnalysis={edaReport.numeric_analysis}
                    categoricalAnalysis={edaReport.categorical_analysis}
                    groupbySummaries={edaReport.relationships.groupby_summaries}
                  />

                  <RelationshipsSection
                    datasetId={edaReport.overview.dataset_id}
                    version={edaReport.overview.version}
                    numericColumns={edaReport.numeric_analysis}
                    categoricalColumns={edaReport.categorical_analysis}
                    relationships={edaReport.relationships}
                  />
                </div>
              )}
            </div>

            {/* Level 3 — ADVANCED: Collapsible Statistical Details (Hidden by default) */}
            <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-9 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#1d1d1f]"
                  >
                    <SlidersHorizontal className="size-4" />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
                      Advanced
                    </p>
                    <h2 className="text-base font-semibold text-[#1d1d1f]">
                      Statistical Tables, Correlations &amp; Technical Details
                    </h2>
                  </div>
                </div>

                <button
                  type="button"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                >
                  <span>{showAdvanced ? "Hide Advanced Statistics" : "Show Advanced Statistics"}</span>
                  <ChevronDown
                    className={`size-3.5 transition-transform ${showAdvanced ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              </div>

              {showAdvanced && (
                <div className="mt-6 space-y-6">
                  <EdaOverviewSection
                    overview={edaReport.overview}
                    selectedVersion={selectedVersion ?? edaReport.overview.version}
                    onVersionChange={(ver) => setSelectedVersion(ver)}
                  />

                  <StatisticalSummaryTable numericAnalysis={edaReport.numeric_analysis} />

                  <NumericalAnalysisSection numericAnalysis={edaReport.numeric_analysis} />

                  <CorrelationMatrixSection correlations={edaReport.correlations} />

                  <CategoricalAnalysisSection categoricalAnalysis={edaReport.categorical_analysis} />
                </div>
              )}
            </div>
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
