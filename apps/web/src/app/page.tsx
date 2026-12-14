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
  importGoogleSheet,
  listExcelSheets,
  listPdfTables,
  uploadCsvFile,
  uploadExcelFile,
  uploadPdfFile,
} from "@/lib/api";
import { RecentAnalysesSection } from "@/components/RecentAnalysesSection";
import { MonthlyChecksSection } from "@/components/monthly/MonthlyChecksSection";
import { deleteMonthlyCheck, loadMonthlyChecks } from "@/lib/monthlyChecks";
import type { SavedMonthlyCheck } from "@/types/monthly";
import {
  clearRecentAnalyses,
  loadRecentAnalyses,
  removeRecentAnalysis,
  saveRecentAnalysis,
} from "@/lib/recentAnalyses";
import type { ExcelSheetInfo, PdfTableInfo, RecentAnalysisRecord } from "@/types/upload";
import { planUploadLimit, useAccount } from "@/lib/account";
import { SiteFooter } from "@/components/SiteFooter";

// Free plan limit until /health answers; Pro raises it (see useAccount).
const DEFAULT_MAX_UPLOAD_MB = 10;
const DEFAULT_PRO_MAX_UPLOAD_MB = 25;

function sizeLimitMessage(limitMb: number): string {
  return `File exceeds the ${limitMb} MB upload limit.`;
}

/**
 * What the user asked to analyze: a local file (and, for Excel, a sheet; for a PDF, a table)
 * or a Google Sheets link.
 */
type AnalysisSource =
  | { kind: "file"; file: File; sheet: string | null; table: number | null }
  | { kind: "gsheet"; url: string };

function isSameSource(a: AnalysisSource, b: AnalysisSource): boolean {
  if (a.kind === "file" && b.kind === "file")
    return a.file === b.file && a.sheet === b.sheet && a.table === b.table;
  if (a.kind === "gsheet" && b.kind === "gsheet") return a.url === b.url;
  return false;
}

function isExcelName(name: string): boolean {
  return name.toLowerCase().endsWith(".xlsx");
}

function isPdfName(name: string): boolean {
  return name.toLowerCase().endsWith(".pdf");
}

export const PDF_SESSION_STORAGE_KEY = "datapilot_last_pdf_text_v1";

export default function HomePage() {
  const router = useRouter();
  const [apiHealth, setApiHealth] = useState<ApiHealthState>("checking");
  const [freeMaxUploadMb, setFreeMaxUploadMb] = useState<number>(DEFAULT_MAX_UPLOAD_MB);
  const [proMaxUploadMb, setProMaxUploadMb] = useState<number>(DEFAULT_PRO_MAX_UPLOAD_MB);
  const [billingEnabled, setBillingEnabled] = useState(false);
  const account = useAccount();
  // Signed in but plan not loaded yet: let the server decide rather than block a Pro user.
  const maxUploadMb =
    account.status === "signed-in" && !account.me
      ? proMaxUploadMb
      : planUploadLimit(account, freeMaxUploadMb);
  const canUpgrade = billingEnabled && account.status !== "disabled" && account.me?.plan !== "pro";

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  // Excel only: the workbook's sheets and the one to analyze.
  const [excelSheets, setExcelSheets] = useState<ExcelSheetInfo[] | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string | null>(null);
  // PDF only: the tables found in it and the one to analyze.
  const [pdfTables, setPdfTables] = useState<PdfTableInfo[] | null>(null);
  const [selectedTable, setSelectedTable] = useState<number | null>(null);
  // Set while a workbook's sheets or a PDF's tables are being listed.
  const [sheetsLoading, setSheetsLoading] = useState<boolean>(false);
  const sheetsRequestRef = useRef<AbortController | null>(null);
  // Set while a Google Sheets link is being imported (there's no local file then).
  const [sheetLink, setSheetLink] = useState<string | null>(null);

  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState<ProcessingStepKey>("reading");
  const [processingError, setProcessingError] = useState<string | null>(null);
  const launchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<boolean>(false);
  // Aborts the in-flight upload and follow-up requests when the user cancels.
  const abortRef = useRef<AbortController | null>(null);
  // The dataset already created for the current source, so Retry resumes instead of re-uploading.
  const uploadedRef = useRef<{ source: AnalysisSource; datasetId: string } | null>(null);
  // The source being analyzed, for Retry.
  const sourceRef = useRef<AnalysisSource | null>(null);
  const [recentItems, setRecentItems] = useState<RecentAnalysisRecord[]>([]);
  const [monthlyChecks, setMonthlyChecks] = useState<SavedMonthlyCheck[]>([]);

  // Read after mount: localStorage isn't available during server rendering.
  useEffect(() => {
    setRecentItems(loadRecentAnalyses());
    setMonthlyChecks(loadMonthlyChecks());
  }, []);

  useEffect(() => {
    return () => {
      if (launchTimerRef.current) clearTimeout(launchTimerRef.current);
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
      sheetsRequestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((health) => {
        setApiHealth(health.status === "ok" ? "online" : "offline");
        if (typeof health.max_upload_mb === "number" && health.max_upload_mb > 0) {
          setFreeMaxUploadMb(health.max_upload_mb);
        }
        if (typeof health.pro_max_upload_mb === "number" && health.pro_max_upload_mb > 0) {
          setProMaxUploadMb(health.pro_max_upload_mb);
        }
        setBillingEnabled(Boolean(health.billing_enabled));
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setApiHealth("offline");
      });

    return () => controller.abort();
  }, []);

  const validateFile = (file: File): string | null => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".xls")) {
      return "Old .xls files aren't supported. Open the file in Excel and save it as .xlsx.";
    }
    if (!lower.endsWith(".csv") && !lower.endsWith(".pdf") && !lower.endsWith(".xlsx")) {
      return "Unsupported file format. Please choose a .csv, .xlsx or .pdf file.";
    }
    if (file.size === 0) {
      return "The selected file is empty (0 bytes).";
    }
    const maxBytes = maxUploadMb * 1024 * 1024;
    if (file.size > maxBytes) {
      return sizeLimitMessage(maxUploadMb);
    }
    return null;
  };

  const loadExcelSheets = (file: File) => {
    sheetsRequestRef.current?.abort();
    const controller = new AbortController();
    sheetsRequestRef.current = controller;
    setSheetsLoading(true);
    listExcelSheets(file, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setApiHealth("online");
        setExcelSheets(result.sheets);
        setSelectedSheet(result.default_sheet);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiError && error.status === 0) setApiHealth("offline");
        setSelectedFile(null);
        setIntakeError(error instanceof Error ? error.message : "Couldn't read the workbook.");
      })
      .finally(() => {
        if (sheetsRequestRef.current === controller) {
          sheetsRequestRef.current = null;
          setSheetsLoading(false);
        }
      });
  };

  const loadPdfTables = (file: File) => {
    sheetsRequestRef.current?.abort();
    const controller = new AbortController();
    sheetsRequestRef.current = controller;
    setSheetsLoading(true);
    listPdfTables(file, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setApiHealth("online");
        setPdfTables(result.tables);
        setSelectedTable(result.default_table);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiError && error.status === 0) setApiHealth("offline");
        // Not fatal: analyzing still works and uses the largest table, and any real problem
        // with the file is reported then.
        setPdfTables(null);
        setSelectedTable(null);
      })
      .finally(() => {
        if (sheetsRequestRef.current === controller) {
          sheetsRequestRef.current = null;
          setSheetsLoading(false);
        }
      });
  };

  const handleSelectFile = (file: File | null) => {
    sheetsRequestRef.current?.abort();
    sheetsRequestRef.current = null;
    setSheetsLoading(false);
    setExcelSheets(null);
    setSelectedSheet(null);
    setPdfTables(null);
    setSelectedTable(null);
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
    if (isExcelName(file.name)) loadExcelSheets(file);
    else if (isPdfName(file.name)) loadPdfTables(file);
  };

  const runAnalysisPipeline = async (
    source: AnalysisSource | null,
    launchWait?: Promise<void>,
    reducedMotion = false
  ) => {
    if (!source || inFlightRef.current) return;
    inFlightRef.current = true;
    sourceRef.current = source;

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
      const file = source.kind === "file" ? source.file : null;
      const lowerName = file?.name.toLowerCase() ?? "";
      let datasetId: string | null =
        uploadedRef.current && isSameSource(uploadedRef.current.source, source)
          ? uploadedRef.current.datasetId
          : null;

      if (datasetId) {
        // Retry after a later step failed: the data is already on the server.
      } else if (source.kind === "gsheet") {
        const imported = await importGoogleSheet(source.url, signal);
        if (signal.aborted) return;
        setApiHealth("online");
        datasetId = imported.dataset_id ?? null;
        saveRecentAnalysis(imported, source.url);
      } else if (file && lowerName.endsWith(".pdf")) {
        const pdfResult = await uploadPdfFile(file, source.kind === "file" ? source.table : null, signal);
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
          table_name: pdfResult.table_name ?? null,
        });
      } else if (file && lowerName.endsWith(".xlsx")) {
        const excelResult = await uploadExcelFile(file, source.kind === "file" ? source.sheet : null, signal);
        if (signal.aborted) return;
        setApiHealth("online");
        datasetId = excelResult.dataset_id ?? null;
        saveRecentAnalysis(excelResult);
      } else if (file) {
        const uploadResult = await uploadCsvFile(file, signal);
        if (signal.aborted) return;
        setApiHealth("online");
        datasetId = uploadResult.dataset_id ?? null;
        saveRecentAnalysis(uploadResult);
      }

      if (!datasetId) {
        throw new ApiError("Backend did not return a dataset session identifier.");
      }
      uploadedRef.current = { source, datasetId };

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

  const handleImportSheetLink = (url: string) => {
    if (isLaunching || isProcessing || inFlightRef.current) return;
    handleSelectFile(null);
    setIntakeError(null);
    uploadedRef.current = null;
    setSheetLink(url);
    setIsProcessing(true);
    void runAnalysisPipeline({ kind: "gsheet", url });
  };

  const handleAnalyzeWithLaunch = () => {
    if (!selectedFile || sheetsLoading || isLaunching || isProcessing || inFlightRef.current) return;
    const source: AnalysisSource = {
      kind: "file",
      file: selectedFile,
      sheet: selectedSheet,
      table: selectedTable,
    };

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      setIsLaunching(false);
      setIsProcessing(true);
      void runAnalysisPipeline(source, undefined, true);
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

    void runAnalysisPipeline(source, launchWait, false);
  };

  return (
    <div className="min-h-dvh overflow-x-clip bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to content
      </a>

      <Navbar apiHealth={apiHealth} maxUploadMb={maxUploadMb} variant="minimal" />

      <main className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-6xl flex-col justify-center px-5 py-10 sm:px-8 sm:py-12">
        {!isProcessing || (!selectedFile && !sheetLink) ? (
          <>
          <FileIntakeStage
            maxUploadMb={maxUploadMb}
            selectedFile={selectedFile}
            errorMessage={intakeError}
            isLaunching={isLaunching}
            onSelectFile={handleSelectFile}
            onClearError={() => setIntakeError(null)}
            onAnalyze={handleAnalyzeWithLaunch}
            excelSheets={excelSheets}
            selectedSheet={selectedSheet}
            sheetsLoading={sheetsLoading}
            onSelectSheet={setSelectedSheet}
            pdfTables={pdfTables}
            selectedTable={selectedTable}
            onSelectTable={setSelectedTable}
            onImportSheetLink={handleImportSheetLink}
            upgradeOffer={
              canUpgrade && intakeError === sizeLimitMessage(maxUploadMb) && proMaxUploadMb > maxUploadMb
                ? { proMaxMb: proMaxUploadMb }
                : null
            }
          />
          {monthlyChecks.length > 0 && !selectedFile && (
            <div className="mt-16">
              <MonthlyChecksSection
                checks={monthlyChecks}
                onRemove={(id) => {
                  deleteMonthlyCheck(id);
                  setMonthlyChecks(loadMonthlyChecks());
                }}
              />
            </div>
          )}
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
            sourceName={
              selectedFile
                ? excelSheets && excelSheets.length > 1 && selectedSheet
                  ? `${selectedFile.name} · ${selectedSheet}`
                  : pdfTables && pdfTables.length > 1 && selectedTable !== null && pdfTables[selectedTable]
                    ? `${selectedFile.name} · ${pdfTables[selectedTable].name}`
                    : selectedFile.name
                : "Google Sheet"
            }
            sourceSizeBytes={selectedFile?.size ?? null}
            activeStep={activeStep}
            errorMessage={processingError}
            onRetry={() => {
              setIsProcessing(true);
              void runAnalysisPipeline(sourceRef.current);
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
              setSheetLink(null);
            }}
          />
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
