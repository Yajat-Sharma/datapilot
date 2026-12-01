"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FileIntakeStage } from "@/components/FileIntakeStage";
import { Navbar, type ApiHealthState } from "@/components/Navbar";
import {
  ProcessingExperience,
  type ProcessingStepKey,
} from "@/components/ProcessingExperience";
import {
  ApiError,
  fetchDatasetEda,
  fetchDatasetProfile,
  fetchDatasetState,
  fetchHealth,
  uploadCsvFile,
  uploadPdfFile,
} from "@/lib/api";
import { saveRecentAnalysis } from "@/lib/recentAnalyses";
import { createSampleCsvFile } from "@/lib/sampleData";

const DEFAULT_MAX_UPLOAD_MB = 10;

export const PDF_SESSION_STORAGE_KEY = "datapilot_last_pdf_text_v1";

export default function HomePage() {
  const router = useRouter();
  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [maxUploadMb, setMaxUploadMb] = useState<number>(DEFAULT_MAX_UPLOAD_MB);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [intakeError, setIntakeError] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState<ProcessingStepKey>("reading");
  const [processingError, setProcessingError] = useState<string | null>(null);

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
    setSelectedFile(file);
  };

  const handleTrySample = () => {
    setIsProcessing(false);
    setProcessingError(null);
    handleSelectFile(createSampleCsvFile());
  };

  const runAnalysisPipeline = async () => {
    if (!selectedFile) return;

    setIsProcessing(true);
    setProcessingError(null);
    setActiveStep("reading");

    try {
      const isPdf = selectedFile.name.toLowerCase().endsWith(".pdf");
      let datasetId: string | null = null;

      if (isPdf) {
        const pdfResult = await uploadPdfFile(selectedFile);
        setApiHealth("online");
        if (!pdfResult.has_tables || !pdfResult.dataset_id) {
          try {
            window.sessionStorage.setItem(PDF_SESSION_STORAGE_KEY, JSON.stringify(pdfResult));
          } catch {
            // Ignore storage restrictions.
          }
          setActiveStep("complete");
          router.push("/workspace?pdfOnly=1");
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
        const uploadResult = await uploadCsvFile(selectedFile);
        setApiHealth("online");
        datasetId = uploadResult.dataset_id ?? null;
        saveRecentAnalysis(uploadResult);
      }

      if (!datasetId) {
        throw new ApiError("Backend did not return a dataset session identifier.");
      }

      setActiveStep("structure");
      await fetchDatasetState(datasetId);

      setActiveStep("quality");
      await fetchDatasetProfile(datasetId);

      setActiveStep("preparing");
      await fetchDatasetEda(datasetId);

      setActiveStep("complete");
      router.push(`/workspace?datasetId=${encodeURIComponent(datasetId)}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 0) setApiHealth("offline");
        setProcessingError(error.message);
      } else {
        setProcessingError("An unexpected error occurred while analyzing your file.");
      }
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      <Navbar
        apiHealth={apiHealth}
        maxUploadMb={maxUploadMb}
        variant="minimal"
        onTrySample={handleTrySample}
      />

      <main className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-5xl flex-col justify-center px-5 py-12 sm:py-16">
        {!isProcessing || !selectedFile ? (
          <FileIntakeStage
            maxUploadMb={maxUploadMb}
            selectedFile={selectedFile}
            errorMessage={intakeError}
            onSelectFile={handleSelectFile}
            onClearError={() => setIntakeError(null)}
            onAnalyze={runAnalysisPipeline}
            onTrySample={handleTrySample}
          />
        ) : (
          <ProcessingExperience
            file={selectedFile}
            activeStep={activeStep}
            errorMessage={processingError}
            onRetry={runAnalysisPipeline}
            onCancel={() => {
              setIsProcessing(false);
              setProcessingError(null);
            }}
          />
        )}
      </main>
    </div>
  );
}
