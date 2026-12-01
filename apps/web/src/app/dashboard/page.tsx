"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Compass, FileSpreadsheet } from "lucide-react";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { ApiError, fetchDatasetEda, fetchHealth, splitFilename } from "@/lib/api";
import { getLatestDatasetId } from "@/lib/recentAnalyses";
import type { EdaReportResponse } from "@/types/eda";

const VisualDashboardView = dynamic(
  () =>
    import("@/components/dashboard/VisualDashboardView").then((m) => ({
      default: m.VisualDashboardView,
    })),
  {
    loading: () => (
      <div className="mt-8 space-y-4">
        <div className="h-44 animate-pulse rounded-3xl bg-white/80" />
        <div className="h-72 animate-pulse rounded-3xl bg-white/80" />
      </div>
    ),
    ssr: false,
  }
);

function DashboardWorkspace() {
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
            : "Could not load visual dashboard from the backend."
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
      <a href="#dashboard-heading" className="skip-link visually-hidden">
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
              id="dashboard-heading"
              tabIndex={-1}
              className="mt-2 text-3xl font-semibold tracking-tight text-[#1d1d1f] sm:text-4xl"
            >
              Visual Dashboard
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

              <Link
                href={`/eda?datasetId=${encodeURIComponent(edaReport.overview.dataset_id)}&version=${edaReport.overview.version}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
              >
                <Compass className="size-3.5" aria-hidden="true" />
                <span>Full Statistical Report</span>
              </Link>
            </div>
          )}
        </div>

        {isLoading && (
          <div className="mt-8 rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <progress aria-label="Building Visual Dashboard" className="loading-spinner mx-auto" />
            <p className="mt-4 text-sm font-medium text-[#1d1d1f]">
              Building your charts and key insights...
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
              <p className="font-medium">Dashboard error</p>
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
              Upload a CSV or table-based PDF first to view its full visual dashboard and key
              insights.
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
          <div className="mt-8">
            <VisualDashboardView
              report={edaReport}
              selectedVersion={selectedVersion ?? edaReport.overview.version}
              onVersionChange={(ver) => setSelectedVersion(ver)}
            />
          </div>
        )}
      </main>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--bg-canvas)] p-10 text-center text-sm text-[#6e6e73]">
          Loading Visual Dashboard...
        </div>
      }
    >
      <DashboardWorkspace />
    </Suspense>
  );
}
