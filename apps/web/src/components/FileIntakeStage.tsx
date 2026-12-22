"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { HeroCleanupDemo } from "@/components/HeroCleanupDemo";
import type { ExcelSheetInfo, PdfTableInfo } from "@/types/upload";

/** e.g. "Table 2 (pages 3-4) · Date, Description, Amount, … (~42 rows × 5 columns)" */
export function pdfTableLabel(table: PdfTableInfo): string {
  const shown = table.columns.slice(0, 3).join(", ");
  const more = table.columns.length > 3 ? ", …" : "";
  return `${table.name} · ${shown}${more} (~${table.row_count_estimate.toLocaleString()} rows × ${table.column_count} columns)`;
}
import { formatBytes, splitFilename } from "@/lib/api";

async function readCsvSliceText(file: File): Promise<string> {
  const chunk = file.slice(0, 32768);
  if (typeof chunk.text === "function") {
    return chunk.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(chunk);
  });
}

const CSV_DELIMITER_CANDIDATES = [",", ";", "\t", "|"] as const;

/** Find the first table row even when a report title appears above the header. */
function detectCsvDelimiter(text: string): string {
  let best = ",";
  let bestScore: [number, number] = [0, 0];
  for (const candidate of CSV_DELIMITER_CANDIDATES) {
    const rows = splitCsvRows(text, candidate, 50);
    const headerIndex = rows.findIndex((row) => row.length >= 2);
    if (headerIndex < 0) continue;
    const width = rows[headerIndex].length;
    const tableRows = rows.slice(headerIndex);
    const consistency = tableRows.filter((r) => r.length === width).length / tableRows.length;
    if (consistency > bestScore[0] || (consistency === bestScore[0] && width > bestScore[1])) {
      best = candidate;
      bestScore = [consistency, width];
    }
  }
  return best;
}

function parseCsvPreviewRows(text: string, maxRows = 7): string[][] {
  const rows = splitCsvRows(text, detectCsvDelimiter(text), maxRows + 20);
  const headerIndex = rows.findIndex((row) => row.length >= 2);
  return (headerIndex >= 0 ? rows.slice(headerIndex) : rows).slice(0, maxRows);
}

function splitCsvRows(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      if (row.some((v) => v.length > 0)) rows.push(row);
      if (rows.length >= maxRows) return rows;
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.length > 0)) rows.push(row);
  }
  return rows;
}

interface FileIntakeStageProps {
  maxUploadMb: number;
  selectedFile: File | null;
  errorMessage: string | null;
  /** Shown under a file-size error when Pro would accept the file. */
  upgradeOffer?: { proMaxMb: number } | null;
  isLaunching?: boolean;
  onSelectFile: (file: File | null) => void;
  onClearError: () => void;
  onAnalyze: () => void;
  /** Excel only: the workbook's visible sheets (null until listed). */
  excelSheets?: ExcelSheetInfo[] | null;
  selectedSheet?: string | null;
  sheetsLoading?: boolean;
  onSelectSheet?: (sheet: string) => void;
  /** PDF only: the tables found in it (null until listed; listed while `sheetsLoading`). */
  pdfTables?: PdfTableInfo[] | null;
  selectedTable?: number | null;
  onSelectTable?: (index: number) => void;
  /** Import a Google Sheet shared as "Anyone with the link". */
  onImportSheetLink?: (url: string) => void;
}

const GOOGLE_SHEETS_PREFIX = "https://docs.google.com/spreadsheets/";

export function FileIntakeStage({
  maxUploadMb,
  selectedFile,
  errorMessage,
  upgradeOffer = null,
  isLaunching = false,
  onSelectFile,
  onClearError,
  onAnalyze,
  excelSheets = null,
  selectedSheet = null,
  sheetsLoading = false,
  onSelectSheet,
  pdfTables = null,
  selectedTable = null,
  onSelectTable,
  onImportSheetLink,
}: FileIntakeStageProps) {
  const inputId = useId();
  const sheetSelectId = useId();
  const tableSelectId = useId();
  const linkInputId = useId();
  const [sheetLinkDraft, setSheetLinkDraft] = useState("");
  const [sheetLinkError, setSheetLinkError] = useState<string | null>(null);

  const submitSheetLink = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const url = sheetLinkDraft.trim();
    if (!url.startsWith(GOOGLE_SHEETS_PREFIX)) {
      setSheetLinkError("Paste a link that starts with https://docs.google.com/spreadsheets/");
      return;
    }
    setSheetLinkError(null);
    onImportSheetLink?.(url);
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const fileTokenRef = useRef<HTMLDivElement>(null);
  const analyzeBtnRef = useRef<HTMLButtonElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewRows, setPreviewRows] = useState<string[][] | null>(null);
  // Where the file token starts (viewport px) and how far it flies.
  const [flight, setFlight] = useState<{ left: number; top: number; x: number; y: number } | null>(null);

  useEffect(() => {
    setPreviewRows(null);
  }, [selectedFile]);

  // Measured before paint so the flight never starts toward a stale target and jumps mid-air.
  useLayoutEffect(() => {
    if (!isLaunching) return;
    const source = fileTokenRef.current;
    if (!source) return;
    const sRect = source.getBoundingClientRect();
    if (sRect.width === 0) return;
    // Fly into the example card on the right when it is on screen; otherwise to the middle.
    const target = document.querySelector<HTMLElement>("[data-launch-target]");
    const tRect = target?.getBoundingClientRect();
    const targetVisible =
      tRect && tRect.width > 0 && tRect.left > sRect.right && tRect.top < window.innerHeight && tRect.bottom > 0;
    const targetX = targetVisible ? tRect.left + tRect.width / 2 : window.innerWidth / 2;
    const targetY = targetVisible
      ? Math.min(Math.max(tRect.top + tRect.height / 2, 80), window.innerHeight - 80)
      : window.innerHeight / 2;
    const startX = sRect.left + Math.min(sRect.width, 220) / 2;
    const startY = sRect.top + sRect.height / 2;
    setFlight({
      left: sRect.left,
      top: sRect.top,
      x: Math.round(targetX - startX),
      y: Math.round(targetY - startY),
    });
  }, [isLaunching]);

  const handleOpenPreview = async () => {
    if (!selectedFile) return;
    if (previewRows) {
      setPreviewRows(null);
      return;
    }
    if (selectedFile.name.toLowerCase().endsWith(".xlsx")) return;
    if (selectedFile.name.toLowerCase().endsWith(".pdf")) {
      const url = URL.createObjectURL(selectedFile);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return;
    }
    try {
      const text = await readCsvSliceText(selectedFile);
      setPreviewRows(parseCsvPreviewRows(text, 7));
    } catch {
      setPreviewRows([]);
    }
  };

  const stagePickedFile = (file: File | undefined | null) => {
    if (!file) return;
    onClearError();
    onSelectFile(file);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    stagePickedFile(event.dataTransfer.files?.[0]);
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    stagePickedFile(event.target.files?.[0]);
    event.target.value = "";
  };

  const isPdf = selectedFile ? selectedFile.name.toLowerCase().endsWith(".pdf") : false;
  const isExcel = selectedFile ? selectedFile.name.toLowerCase().endsWith(".xlsx") : false;
  const kindLabel = isPdf ? "PDF Document" : isExcel ? "Excel Workbook" : "CSV Dataset";
  const nameParts = selectedFile ? splitFilename(selectedFile.name) : null;

  return (
    <section className="grid items-stretch gap-10 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-12 xl:gap-14">
      <div className="min-w-0">
      <div>
        <h1
          id="main-heading"
          tabIndex={-1}
          className="max-w-2xl text-4xl font-semibold leading-[1.06] tracking-[-0.03em] text-balance text-[var(--ink-primary)] sm:text-5xl xl:text-[3.25rem]"
        >
          Clean up a messy spreadsheet.{" "}
          <span className="block text-[var(--accent-ink)]">No prompts needed.</span>
        </h1>
        <p className="mt-4 max-w-lg text-base leading-relaxed text-pretty text-[var(--ink-secondary)] sm:text-lg">
          Drop a CSV, Excel workbook or PDF, or paste a Google Sheets link. DataPilot finds the
          problems, shows every fix before it’s applied and works the same way every time. Your
          rows are never sent to an AI.
        </p>
      </div>

      <div
        className={`mt-8 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] sm:p-6 ${
          isLaunching ? "launch-stage-exit" : ""
        }`}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          aria-label="Upload a CSV or PDF file"
          onChange={handleInputChange}
          className="visually-hidden"
        />

        {!selectedFile ? (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition-colors ${
              isDragging
                ? "border-[#0071e3] bg-[var(--accent-soft)]"
                : "border-[var(--border-strong)] bg-[var(--bg-subtle)]"
            }`}
          >
            <div
              aria-hidden="true"
              className={`mb-4 flex size-12 items-center justify-center rounded-2xl border transition-colors ${
                isDragging
                  ? "border-[#0071e3]/30 bg-[#0071e3]/10 text-[var(--accent-ink)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs"
              }`}
            >
              <UploadCloud className="size-5" />
            </div>

            <p className="text-base font-medium text-[var(--ink-primary)]">
              {isDragging ? "Drop it to get started" : "Drop a CSV, Excel or PDF file here"}
            </p>
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              or pick one from your computer
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-[#0071e3] px-5 py-2 text-sm font-medium text-white shadow-sm transition-all duration-200 ease-out hover:-translate-y-0.5 hover:bg-[#0077ed] hover:shadow-[0_10px_22px_-6px_rgba(0,113,227,0.42)] active:translate-y-0 active:scale-[0.98]"
              >
                <FolderOpen className="size-4" aria-hidden="true" />
                <span>Browse files</span>
              </button>
            </div>

            {onImportSheetLink && (
              <form
                onSubmit={submitSheetLink}
                noValidate
                className="mt-6 w-full max-w-md border-t border-[var(--border-hairline)] pt-5 text-left"
              >
                <label
                  htmlFor={linkInputId}
                  className="block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Or paste a Google Sheets link
                </label>
                <div className="mt-2 flex gap-2">
                  <input
                    id={linkInputId}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://docs.google.com/spreadsheets/d/…"
                    value={sheetLinkDraft}
                    onChange={(event) => {
                      setSheetLinkDraft(event.target.value);
                      if (sheetLinkError) setSheetLinkError(null);
                    }}
                    aria-invalid={sheetLinkError ? true : undefined}
                    aria-describedby={`${linkInputId}-hint`}
                    className="min-h-10 min-w-0 flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent-ink)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!sheetLinkDraft.trim()}
                    className="inline-flex min-h-10 shrink-0 items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-[var(--border-strong)] disabled:hover:text-[var(--ink-primary)]"
                  >
                    Import
                  </button>
                </div>
                <p
                  id={`${linkInputId}-hint`}
                  className={`mt-2 text-xs ${sheetLinkError ? "text-rose-600" : "text-[var(--ink-tertiary)]"}`}
                >
                  {sheetLinkError ?? "The sheet must be shared as \"Anyone with the link\". The tab in the link is imported."}
                </p>
              </form>
            )}
          </div>
        ) : (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            data-launching={isLaunching ? "true" : undefined}
            className={`relative rounded-2xl border p-5 transition-colors duration-300 sm:p-6 ${
              isLaunching
                ? "launch-container-contract border-[#0071e3]/35 bg-[var(--accent-soft)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
            }`}
          >
            <div className="space-y-4">
              <div className="relative">
                <div
                  ref={fileTokenRef}
                  className={`flex min-w-0 items-center gap-3.5 transition-all duration-200 ease-out ${
                    isLaunching ? "scale-[0.98] opacity-20" : ""
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xs"
                  >
                    <FileTypeIcon name={selectedFile.name} className="size-7" />
                  </div>
                  <div className="min-w-0 flex-1">
                    {nameParts && (
                      <p className="filename text-sm font-semibold text-[var(--ink-primary)]">
                        <span>{nameParts.stem}</span>
                        {nameParts.ext}
                      </p>
                    )}
                    <p className="mt-0.5 text-xs tabular-nums text-[var(--ink-secondary)]">
                      {kindLabel} · {formatBytes(selectedFile.size)}
                    </p>
                  </div>
                </div>

                {isExcel && (
                  <div
                    className={`mt-4 transition-opacity duration-200 ${isLaunching ? "opacity-0" : ""}`}
                  >
                    {sheetsLoading ? (
                      <p role="status" className="text-xs text-[var(--ink-secondary)]">
                        Reading sheets…
                      </p>
                    ) : excelSheets && excelSheets.length > 1 ? (
                      <div>
                        <label
                          htmlFor={sheetSelectId}
                          className="block text-xs font-medium text-[var(--ink-secondary)]"
                        >
                          Sheet to analyze
                        </label>
                        <select
                          id={sheetSelectId}
                          value={selectedSheet ?? ""}
                          onChange={(event) => onSelectSheet?.(event.target.value)}
                          className="mt-1.5 min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none sm:w-auto sm:min-w-64"
                        >
                          {excelSheets.map((sheet) => (
                            <option key={sheet.name} value={sheet.name}>
                              {sheet.name}{" "}
                              {sheet.row_count_estimate > 0
                                ? `(~${sheet.row_count_estimate.toLocaleString()} rows × ${sheet.column_count_estimate} columns)`
                                : "(no data)"}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : excelSheets && excelSheets.length === 1 ? (
                      <p className="text-xs text-[var(--ink-secondary)]">
                        Sheet: <span className="font-medium text-[var(--ink-primary)]">{excelSheets[0].name}</span>
                      </p>
                    ) : null}
                  </div>
                )}

                {isPdf && (sheetsLoading || (pdfTables && pdfTables.length > 1)) && (
                  <div
                    className={`mt-4 transition-opacity duration-200 ${isLaunching ? "opacity-0" : ""}`}
                  >
                    {sheetsLoading ? (
                      <p role="status" className="text-xs text-[var(--ink-secondary)]">
                        Looking for tables…
                      </p>
                    ) : pdfTables && pdfTables.length > 1 ? (
                      <div>
                        <label
                          htmlFor={tableSelectId}
                          className="block text-xs font-medium text-[var(--ink-secondary)]"
                        >
                          Table to analyze
                        </label>
                        <select
                          id={tableSelectId}
                          value={selectedTable ?? ""}
                          onChange={(event) => onSelectTable?.(Number(event.target.value))}
                          className="mt-1.5 min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none sm:w-auto sm:min-w-64 sm:max-w-full"
                        >
                          {pdfTables.map((table) => (
                            <option key={table.index} value={table.index}>
                              {pdfTableLabel(table)}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1.5 text-xs text-[var(--ink-tertiary)]">
                          This PDF has {pdfTables.length} tables. A table that continues over several pages
                          counts once.
                        </p>
                      </div>
                    ) : null}
                  </div>
                )}

                {isLaunching &&
                  flight &&
                  createPortal(
                    <div
                      aria-hidden="true"
                      className="pointer-events-none fixed z-50"
                      style={
                        {
                          left: flight.left,
                          top: flight.top,
                          "--flight-x": `${flight.x}px`,
                          "--flight-y": `${flight.y}px`,
                        } as React.CSSProperties
                      }
                    >
                      <div className="launch-flight-trail absolute left-4 top-3 h-6 w-28 rounded-full bg-gradient-to-r from-[#0071e3]/0 via-[#0071e3]/30 to-[#0071e3]/0" />
                      <span className="launch-particle launch-particle-1 absolute left-6 top-2 size-1.5 rounded-full bg-[#0071e3]/70" />
                      <span className="launch-particle launch-particle-2 absolute left-8 top-4 size-1 rounded-full bg-[#38bdf8]/80" />
                      <span className="launch-particle launch-particle-3 absolute left-5 top-5 size-1.5 rounded-full bg-[#0071e3]/50" />
                      <div className="launch-file-flight absolute left-0 top-0 flex max-w-[240px] items-center gap-2.5 rounded-2xl border border-[#0071e3]/30 bg-[var(--bg-surface)] px-3 py-2 shadow-[0_18px_38px_-10px_rgba(0,113,227,0.38)]">
                        <FileTypeIcon name={selectedFile.name} className="size-7 shrink-0" />
                        {nameParts && (
                          <span className="filename whitespace-nowrap text-xs font-semibold text-[var(--ink-primary)]">
                            <span>{nameParts.stem}</span>
                            {nameParts.ext}
                          </span>
                        )}
                      </div>
                    </div>,
                    document.body
                  )}
              </div>

              <div
                className={`flex flex-wrap items-center gap-2 transition-all duration-200 ease-out ${
                  isLaunching ? "pointer-events-none scale-95 opacity-0" : ""
                }`}
              >
                {!isExcel && (
                <button
                  type="button"
                  aria-label={isPdf ? "Open PDF file" : "Open CSV preview"}
                  aria-expanded={!isPdf ? Boolean(previewRows) : undefined}
                  onClick={handleOpenPreview}
                  className="group inline-flex h-8 shrink-0 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--ink-primary)] shadow-2xs transition-all duration-200 ease-out hover:border-[#0071e3]/40 hover:bg-[var(--accent-soft)] hover:px-3.5 hover:text-[var(--accent-ink)] focus-visible:px-3.5"
                >
                  <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover:ml-1.5 group-hover:grid-cols-[1fr] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100">
                    <span className="overflow-hidden whitespace-nowrap">
                      {previewRows ? "Close" : isPdf ? "Open PDF" : "Open"}
                    </span>
                  </span>
                </button>
                )}
                <button
                  type="button"
                  aria-label="Replace selected file"
                  onClick={() => inputRef.current?.click()}
                  className="group inline-flex h-8 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--ink-primary)] shadow-2xs transition-all duration-200 ease-out hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)] hover:px-3.5 focus-visible:px-3.5"
                >
                  <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover:ml-1.5 group-hover:grid-cols-[1fr] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100">
                    <span className="overflow-hidden whitespace-nowrap">Replace</span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Remove selected file"
                  onClick={() => {
                    onSelectFile(null);
                    onClearError();
                  }}
                  className="group inline-flex h-8 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] shadow-2xs transition-all duration-200 ease-out hover:border-rose-200 hover:bg-rose-50 hover:px-3.5 hover:text-rose-700 focus-visible:px-3.5"
                >
                  <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover:ml-1.5 group-hover:grid-cols-[1fr] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100">
                    <span className="overflow-hidden whitespace-nowrap">Remove</span>
                  </span>
                </button>
              </div>

              {previewRows && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--ink-secondary)]">
                    <span>Quick CSV Preview (first rows)</span>
                    <button
                      type="button"
                      onClick={() => setPreviewRows(null)}
                      aria-label="Close CSV preview"
                      className="rounded-full p-1 text-[var(--ink-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--ink-primary)]"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {previewRows.length === 0 ? (
                    <p className="py-2 text-xs text-[var(--ink-secondary)]">No previewable rows detected.</p>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Staged CSV quick preview"
                      className="table-wrapper max-h-52 overflow-auto rounded-lg border border-[var(--border-hairline)]"
                    >
                      <table className="csv-preview-table w-full text-left text-[11px]">
                        <thead>
                          <tr>
                            {previewRows[0].map((header, idx) => (
                              <th key={idx}>{header || `Column ${idx + 1}`}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.slice(1).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {previewRows[0].map((header, cIdx) => (
                                <td key={cIdx} data-label={header || `Column ${cIdx + 1}`}>
                                  {row[cIdx] ?? ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <div className="relative w-full sm:w-auto">
                {isLaunching && (
                  <span
                    aria-hidden="true"
                    className="launch-portal-ring absolute -inset-1.5 rounded-full border-2 border-[#0071e3]/45 bg-[#0071e3]/10"
                  />
                )}
                <button
                  ref={analyzeBtnRef}
                  type="button"
                  disabled={isLaunching || sheetsLoading}
                  aria-busy={sheetsLoading || undefined}
                  onClick={onAnalyze}
                  className={`group/analyze relative inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#0071e3] px-6 py-2.5 text-sm font-medium text-white shadow-sm transition-all duration-200 ease-out disabled:cursor-wait sm:w-auto ${sheetsLoading ? "opacity-60" : ""} ${
                    isLaunching
                      ? "scale-[0.98] bg-[#0077ed] shadow-[0_0_0_4px_rgba(0,113,227,0.16),0_10px_24px_-6px_rgba(0,113,227,0.45)]"
                      : "hover:-translate-y-0.5 hover:bg-[#0077ed] hover:shadow-[0_10px_22px_-6px_rgba(0,113,227,0.42)] active:translate-y-0 active:scale-[0.97]"
                  }`}
                >
                  <span>{isLaunching ? "Analyzing…" : "Analyze my file"}</span>
                  {isLaunching ? (
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full bg-[var(--bg-surface)]/90 shadow-[0_0_8px_rgba(255,255,255,0.9)]"
                    />
                  ) : (
                    <ArrowRight
                      className="size-4 transition-transform duration-200 ease-out group-hover/analyze:translate-x-0.5"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-3.5 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Unable to stage file</p>
              <p className="mt-0.5 text-rose-800">{errorMessage}</p>
              {upgradeOffer ? (
                <p className="mt-1.5">
                  <Link href="/pricing" className="font-medium text-rose-900 underline underline-offset-4 hover:no-underline">
                    Upgrade to Pro for files up to {upgradeOffer.proMaxMb} MB
                  </Link>
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClearError}
              className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Quiet Trust & Format Strip */}
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border-hairline)] pt-5 text-xs text-[var(--ink-secondary)]">
          <li className="flex items-center gap-2">
            <ShieldCheck className="size-3.5 shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>No account required</span>
          </li>
          <li className="flex items-center gap-2">
            <FileText className="size-3.5 shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>CSV, Excel &amp; PDF</span>
          </li>
          <li className="flex items-center gap-2">
            <HardDrive className="size-3.5 shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>Max {maxUploadMb} MB</span>
          </li>
          <li className="flex items-center gap-2">
            <Lock className="size-3.5 shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
            <span>Temporary session</span>
          </li>
        </ul>
      </div>
      </div>

      <HeroCleanupDemo />
    </section>
  );
}
