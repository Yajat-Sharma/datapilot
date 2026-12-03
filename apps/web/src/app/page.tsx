"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FileIntakeStage } from "@/components/FileIntakeStage";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import {
  ProcessingExperience,
  type ProcessingStepKey,
} from "@/components/ProcessingExperience";
import {
  ApiError,
  deleteDataset,
  fetchDatasetEda,
  fetchDatasetProfile,
  fetchDatasetState,
  fetchHealth,
  uploadCsvFile,
  uploadPdfFile,
} from "@/lib/api";
import { RecentAnalysesSection } from "@/components/RecentAnalysesSection";
import {
  clearRecentAnalyses,
  loadRecentAnalyses,
  removeRecentAnalysis,
  saveRecentAnalysis,
} from "@/lib/recentAnalyses";
import type { RecentAnalysisRecord } from "@/types/upload";
import { createSampleCsvFile } from "@/lib/sampleData";

const DEFAULT_MAX_UPLOAD_MB = 10;

export const PDF_SESSION_STORAGE_KEY = "datapilot_last_pdf_text_v1";

export default function HomePage() {
  const router = useRouter();
  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(DEFAULT_MAX_UPLOAD_MB);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [intakeError, setIntakeError] = useState<string | null>(null);

  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState<ProcessingStepKey>("reading");
  const [processingError, setProcessingError] = useState<string | null>(null);
  const launchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<boolean>(false);
  // Aborts the in-flight upload and follow-up requests when the user cancels.
  const abortRef = useRef<AbortController | null>(null);
  // The dataset already created for the selected file, so Retry resumes instead of re-uploading.
  const uploadedRef = useRef<{ file: File; datasetId: string } | null>(null);
  const [recentItems, setRecentItems] = useState<RecentAnalysisRecord[]>([]);

  // Read after mount: localStorage isn't available during server rendering.
  useEffect(() => {
    setRecentItems(loadRecentAnalyses());
  }, []);

  useEffect(() => {
    return () => {
      if (launchTimerRef.current) clearTimeout(launchTimerRef.current);
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((health) => {
        setApiHealth(health.status === "ok" ? "online" : "offline");
        if (typeof health.max_upload_mb === "number" && health.max_upload_mb > 0) {
          setMaxUploadMb(health.max_upload_mb);
        }
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setApiHealth("offline");
      });

    return () => controller.abort();
  }, []);

  const validateFile = (file: File): string | null => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".pdf")) {
      return "Unsupported file format. Please choose a .csv or .pdf file.";
    }
    if (file.size === 0) {
      return "The selected file is empty (0 bytes).";
    }
    const maxBytes = maxUploadMb * 1024 * 1024;
    if (file.size > maxBytes) {
      return `File exceeds the ${maxUploadMb} MB upload limit.`;
    }
    return null;
  };

  const handleSelectFile = (file: File | null) => {
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const err = validateFile(file);
    if (err) {
      setIntakeError(err);
      return;
    }
    setIntakeError(null);
    uploadedRef.current = null;
    setSelectedFile(file);
  };

  const handleTrySample = () => {
    setIsProcessing(false);
    setProcessingError(null);
    handleSelectFile(createSampleCsvFile());
  };

  const runAnalysisPipeline = async (launchWait?: Promise<void>, reducedMotion = false) => {
    if (!selectedFile || inFlightRef.current) return;
    inFlightRef.current = true;

    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    // Resolves when the launch animation ends, or immediately once the user cancels.
    const waitForLaunch = async () => {
      if (!launchWait) return;
      await Promise.race([
        launchWait,
        new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })),
      ]);
    };

    setProcessingError(null);
    setActiveStep("reading");

    const navigateSmoothly = (url: string) => {
      setActiveStep("complete");
      if (reducedMotion) {
        inFlightRef.current = false;
        router.push(url);
        return;
      }
      navTimerRef.current = setTimeout(() => {
        navTimerRef.current = null;
        inFlightRef.current = false;
        router.push(url);
      }, 160);
    };

    try {
      const isPdf = selectedFile.name.toLowerCase().endsWith(".pdf");
      let datasetId: string | null =
        uploadedRef.current?.file === selectedFile ? uploadedRef.current.datasetId : null;

      if (datasetId) {
        // Retry after a later step failed: the file is already on the server.
      } else if (isPdf) {
        const pdfResult = await uploadPdfFile(selectedFile, signal);
        if (signal.aborted) return;
        setApiHealth("online");
        if (!pdfResult.has_tables || !pdfResult.dataset_id) {
          try {
            window.sessionStorage.setItem(PDF_SESSION_STORAGE_KEY, JSON.stringify(pdfResult));
          } catch {
            // Ignore storage restrictions.
          }
          await waitForLaunch();
          if (signal.aborted) return;
          navigateSmoothly("/workspace?pdfOnly=1");
          return;
        }
        datasetId = pdfResult.dataset_id;
        saveRecentAnalysis({
          dataset_id: datasetId,
          filename: pdfResult.filename,
          file_size_bytes: pdfResult.file_size_bytes,
          row_count: pdfResult.row_count,
          column_count: pdfResult.column_count,
          columns: pdfResult.columns,
          preview_rows: pdfResult.preview_rows,
        });
      } else {
        const uploadResult = await uploadCsvFile(selectedFile, signal);
        if (signal.aborted) return;
        setApiHealth("online");
        datasetId = uploadResult.dataset_id ?? null;
        saveRecentAnalysis(uploadResult);
      }

      if (!datasetId) {
        throw new ApiError("Backend did not return a dataset session identifier.");
      }
      uploadedRef.current = { file: selectedFile, datasetId };

      setActiveStep("structure");
      await fetchDatasetState(datasetId, signal);

      setActiveStep("quality");
      await fetchDatasetProfile(datasetId, signal);

      setActiveStep("preparing");
      await fetchDatasetEda(datasetId, null, signal);

      await waitForLaunch();
      if (signal.aborted) return;
      navigateSmoothly(`/workspace?datasetId=${encodeURIComponent(datasetId)}`);
    } catch (error) {
      // Cancelled by the user: the cancel handler already reset the screen.
      if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      inFlightRef.current = false;
      if (launchTimerRef.current) {
        clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
      setIsLaunching(false);
      setIsProcessing(true);
      if (error instanceof ApiError) {
        if (error.status === 0) setApiHealth("offline");
        setProcessingError(error.message);
      } else {
        setProcessingError("An unexpected error occurred while analyzing your file.");
      }
    }
  };

  const handleAnalyzeWithLaunch = () => {
    if (!selectedFile || isLaunching || isProcessing || inFlightRef.current) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      setIsLaunching(false);
      setIsProcessing(true);
      void runAnalysisPipeline(undefined, true);
      return;
    }

    setIsLaunching(true);
    const launchWait = new Promise<void>((resolve) => {
      launchTimerRef.current = setTimeout(() => {
        launchTimerRef.current = null;
        setIsLaunching(false);
        setIsProcessing(true);
        // Allow Stage C (850-1200ms) transition to begin before navigation
        setTimeout(resolve, 20);
      }, 850);
    });

    void runAnalysisPipeline(launchWait, false);
  };

  return (
    <div className="min-h-dvh overflow-x-clip bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      <Navbar apiHealth={apiHealth} maxUploadMb={maxUploadMb} variant="minimal" />

      <main className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-6xl flex-col justify-center px-5 py-10 sm:px-8 sm:py-12">
        {!isProcessing || !selectedFile ? (
          <>
          <FileIntakeStage
            maxUploadMb={maxUploadMb}
            selectedFile={selectedFile}
            errorMessage={intakeError}
            isLaunching={isLaunching}
            onSelectFile={handleSelectFile}
            onClearError={() => setIntakeError(null)}
            onAnalyze={handleAnalyzeWithLaunch}
            onTrySample={handleTrySample}
          />
          {recentItems.length > 0 && !selectedFile && (
            <div className="mt-16">
              <RecentAnalysesSection
                items={recentItems}
                onSelect={(record) => {
                  if (!record.dataset_id) return;
                  router.push(`/workspace?datasetId=${encodeURIComponent(record.dataset_id)}`);
                }}
                onClear={() => {
                  clearRecentAnalyses();
                  setRecentItems([]);
                }}
              />
            </div>
          )}
          </>
        ) : (
          <ProcessingExperience
            file={selectedFile}
            activeStep={activeStep}
            errorMessage={processingError}
            onRetry={() => {
              setIsProcessing(true);
              void runAnalysisPipeline();
            }}
            onCancel={() => {
              abortRef.current?.abort();
              abortRef.current = null;
              // A file the user cancelled shouldn't linger on the server or in recents.
              const uploaded = uploadedRef.current;
              if (uploaded) {
                uploadedRef.current = null;
                removeRecentAnalysis(uploaded.datasetId);
                void deleteDataset(uploaded.datasetId).catch(() => undefined);
              }
              inFlightRef.current = false;
              if (launchTimerRef.current) {
                clearTimeout(launchTimerRef.current);
                launchTimerRef.current = null;
              }
              if (navTimerRef.current) {
                clearTimeout(navTimerRef.current);
                navTimerRef.current = null;
              }
              setIsLaunching(false);
              setIsProcessing(false);
              setProcessingError(null);
            }}
          />
        )}
      </main>
    </div>
  );
}
