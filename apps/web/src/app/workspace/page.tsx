"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertCircle, Trash2 } from "lucide-react";
import { ActionChoiceView } from "@/components/ActionChoiceView";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import { ApiError, deleteDataset, fetchDatasetState, fetchHealth } from "@/lib/api";
import { getLatestDatasetId, removeRecentAnalysis } from "@/lib/recentAnalyses";
import { PDF_SESSION_STORAGE_KEY } from "@/app/page";
import type { DatasetStateResponse } from "@/types/quality";
import type { PdfUploadResponse } from "@/types/upload";
import { SiteFooter } from "@/components/SiteFooter";

function WorkspaceContent() {
  const searchParams = useSearchParams();
  const queryDatasetId = searchParams.get("datasetId");
  const isPdfOnly = searchParams.get("pdfOnly") === "1";

  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(10);
  const [resolvedId, setResolvedId] = useState<string | null>(null);
  const [datasetState, setDatasetState] = useState<DatasetStateResponse | null>(null);
  const [pdfOnlyResult, setPdfOnlyResult] = useState<PdfUploadResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const router = useRouter();

  const handleDelete = async () => {
    if (!datasetState) return;
    setIsDeleting(true);
    try {
      await deleteDataset(datasetState.dataset_id);
      removeRecentAnalysis(datasetState.dataset_id);
      router.push("/");
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : "Could not delete this dataset.");
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  };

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

    if (isPdfOnly) {
      try {
        const raw = window.sessionStorage.getItem(PDF_SESSION_STORAGE_KEY);
        if (raw) {
          setPdfOnlyResult(JSON.parse(raw) as PdfUploadResponse);
        }
      } catch {
        setPdfOnlyResult(null);
      }
      setIsLoading(false);
      return () => controller.abort();
    }

    const targetId = queryDatasetId || getLatestDatasetId();
    setResolvedId(targetId);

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
            : "Could not load dataset session from the backend."
        );
      })
      .finally(() => {
        setIsLoading(false);
      });

    return () => controller.abort();
  }, [queryDatasetId, isPdfOnly]);

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#workspace-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      <Navbar
        apiHealth={apiHealth}
        maxUploadMb={maxUploadMb}
        variant="workspace"
        activeDatasetId={resolvedId}
      />

      <main className="mx-auto max-w-5xl px-5 py-12 sm:py-16">
        {isLoading && (
          <div className="mx-auto max-w-md rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <progress aria-label="Loading workspace" className="loading-spinner mx-auto" />
            <p className="mt-4 text-sm font-medium text-[#1d1d1f]">Loading your dataset...</p>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Session unavailable</p>
              <p className="mt-0.5 text-rose-800">{errorMessage}</p>
            </div>
            <Link
              href="/"
              className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100"
            >
              Upload file
            </Link>
          </div>
        )}

        {!isLoading && !errorMessage && !datasetState && !pdfOnlyResult && (
          <section className="mx-auto max-w-lg rounded-3xl border border-black/8 bg-white p-8 text-center shadow-[var(--shadow-card)]">
            <h1 id="workspace-heading" tabIndex={-1} className="text-xl font-semibold text-[#1d1d1f]">
              No active file session
            </h1>
            <p className="mt-2 text-sm text-[#6e6e73]">
              Upload a CSV or PDF file first to clean your data or explore insights.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex items-center justify-center rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#0077ed]"
            >
              Upload a file
            </Link>
          </section>
        )}

        {!isLoading && !errorMessage && (datasetState || pdfOnlyResult) && (
          <ActionChoiceView datasetState={datasetState} pdfOnlyResult={pdfOnlyResult} />
        )}

        {!isLoading && !errorMessage && datasetState && (
          <div className="mx-auto mt-10 flex max-w-xl flex-col items-center gap-3 text-center">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#6e6e73] hover:bg-rose-50 hover:text-rose-700"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>Remove this file from DataPilot</span>
              </button>
            ) : (
              <div
                role="alertdialog"
                aria-labelledby="delete-dataset-text"
                className="w-full rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-sm text-rose-900"
              >
                <p id="delete-dataset-text">
                  Permanently delete &ldquo;{datasetState.filename}&rdquo; and all its cleaned versions
                  from the server? Files you already exported are not affected.
                </p>
                <div className="mt-3 flex justify-center gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
                  >
                    Keep file
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleDelete}
                    className="rounded-full bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {isDeleting ? "Deleting..." : "Delete permanently"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--bg-canvas)] p-10 text-center text-sm text-[#6e6e73]">
          Loading workspace...
        </div>
      }
    >
      <WorkspaceContent />
    </Suspense>
  );
}
