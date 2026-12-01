"use client";

import { useEffect, useId, useRef, useState } from "react";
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

function parseCsvPreviewRows(text: string, maxRows = 7): string[][] {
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
    } else if (ch === ",") {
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
  onSelectFile: (file: File | null) => void;
  onClearError: () => void;
  onAnalyze: () => void;
  onTrySample?: () => void;
}

export function FileIntakeStage({
  maxUploadMb,
  selectedFile,
  errorMessage,
  onSelectFile,
  onClearError,
  onAnalyze,
  onTrySample,
}: FileIntakeStageProps) {
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewRows, setPreviewRows] = useState<string[][] | null>(null);

  useEffect(() => {
    setPreviewRows(null);
  }, [selectedFile]);

  const handleOpenPreview = async () => {
    if (!selectedFile) return;
    if (previewRows) {
      setPreviewRows(null);
      return;
    }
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
  const nameParts = selectedFile ? splitFilename(selectedFile.name) : null;

  return (
    <section className="mx-auto max-w-2xl">
      <div className="text-center">
        <h1
          id="main-heading"
          tabIndex={-1}
          className="text-4xl font-semibold tracking-tight text-[#1d1d1f] sm:text-5xl"
        >
          Your data. Clearer. Smarter. Ready.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[#6e6e73] sm:text-lg">
          Upload a file and turn messy data into meaningful insights.
        </p>
      </div>

      <div className="mt-10 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept=".csv,.pdf,text/csv,application/pdf"
          onChange={handleInputChange}
          aria-describedby={hintId}
          className="visually-hidden"
        />

        {!selectedFile ? (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center transition-colors ${
              isDragging
                ? "border-[#0071e3] bg-[#0071e3]/[0.04]"
                : "border-black/15 bg-[#fbfbfd] hover:border-black/25"
            }`}
          >
            <div
              aria-hidden="true"
              className={`mb-4 flex size-12 items-center justify-center rounded-2xl border transition-colors ${
                isDragging
                  ? "border-[#0071e3]/30 bg-[#0071e3]/10 text-[#0071e3]"
                  : "border-black/8 bg-white text-[#1d1d1f] shadow-2xs"
              }`}
            >
              <UploadCloud className="size-5" />
            </div>

            <p className="text-base font-medium text-[#1d1d1f]">
              {isDragging ? "Drop your file to prepare analysis" : "Drag and drop your file here"}
            </p>
            <p id={hintId} className="mt-1.5 text-sm text-[#6e6e73]">
              Supports CSV spreadsheets and text or table-based PDFs up to {maxUploadMb} MB.
            </p>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="group/browse mt-6 inline-flex min-h-10 items-center justify-center rounded-full border border-black/12 bg-white px-5 py-2 text-sm font-medium text-[#1d1d1f] shadow-2xs transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-[#0071e3]/40 hover:text-[#0071e3] hover:shadow-[0_8px_18px_-6px_rgba(0,113,227,0.28)] active:translate-y-0 active:scale-[0.98] focus-visible:border-[#0071e3]/50 focus-visible:text-[#0071e3]"
            >
              <span
                aria-hidden="true"
                className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover/browse:mr-2 group-hover/browse:grid-cols-[1fr] group-hover/browse:opacity-100 group-focus-visible/browse:mr-2 group-focus-visible/browse:grid-cols-[1fr] group-focus-visible/browse:opacity-100"
              >
                <span className="overflow-hidden">
                  <FolderOpen className="size-4 -translate-x-1 transition-transform duration-200 ease-out group-hover/browse:translate-x-0 group-focus-visible/browse:translate-x-0" />
                </span>
              </span>
              <span>Browse files</span>
            </button>

            {onTrySample && (
              <button
                type="button"
                onClick={onTrySample}
                className="mt-3 text-xs font-medium text-[#0071e3] transition hover:underline"
              >
                Or try with a sample sales CSV
              </button>
            )}
          </div>
        ) : (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="rounded-2xl border border-black/10 bg-[#fbfbfd] p-5 sm:p-6"
          >
            <div className="space-y-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <div
                  aria-hidden="true"
                  className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-black/8 bg-white text-[#0071e3] shadow-2xs"
                >
                  {isPdf ? <FileText className="size-5" /> : <FileSpreadsheet className="size-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  {nameParts && (
                    <p className="filename text-sm font-semibold text-[#1d1d1f]">
                      <span>{nameParts.stem}</span>
                      {nameParts.ext}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs tabular-nums text-[#6e6e73]">
                    {isPdf ? "PDF Document" : "CSV Dataset"} · {formatBytes(selectedFile.size)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-label={isPdf ? "Open PDF file" : "Open CSV preview"}
                  aria-expanded={!isPdf ? Boolean(previewRows) : undefined}
                  onClick={handleOpenPreview}
                  className="group inline-flex h-8 shrink-0 items-center rounded-full border border-black/10 bg-white px-2.5 text-xs font-medium text-[#1d1d1f] shadow-2xs transition-all duration-200 ease-out hover:border-[#0071e3]/40 hover:bg-[#f5f5f7] hover:px-3.5 hover:text-[#0071e3] focus-visible:px-3.5"
                >
                  <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover:ml-1.5 group-hover:grid-cols-[1fr] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100">
                    <span className="overflow-hidden whitespace-nowrap">
                      {previewRows ? "Close" : isPdf ? "Open PDF" : "Open"}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Replace selected file"
                  onClick={() => inputRef.current?.click()}
                  className="group inline-flex h-8 items-center rounded-full border border-black/10 bg-white px-2.5 text-xs font-medium text-[#1d1d1f] shadow-2xs transition-all duration-200 ease-out hover:border-black/20 hover:bg-[#f5f5f7] hover:px-3.5 focus-visible:px-3.5"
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
                  className="group inline-flex h-8 items-center rounded-full border border-black/10 bg-white px-2.5 text-xs font-medium text-[#6e6e73] shadow-2xs transition-all duration-200 ease-out hover:border-rose-200 hover:bg-rose-50 hover:px-3.5 hover:text-rose-700 focus-visible:px-3.5"
                >
                  <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out group-hover:ml-1.5 group-hover:grid-cols-[1fr] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100">
                    <span className="overflow-hidden whitespace-nowrap">Remove</span>
                  </span>
                </button>
              </div>

              {previewRows && (
                <div className="rounded-xl border border-black/8 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-[#6e6e73]">
                    <span>Quick CSV Preview (first rows)</span>
                    <button
                      type="button"
                      onClick={() => setPreviewRows(null)}
                      aria-label="Close CSV preview"
                      className="rounded-full p-1 text-[#6e6e73] hover:bg-[#f5f5f7] hover:text-[#1d1d1f]"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {previewRows.length === 0 ? (
                    <p className="py-2 text-xs text-[#6e6e73]">No previewable rows detected.</p>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Staged CSV quick preview"
                      className="table-wrapper max-h-52 overflow-auto rounded-lg border border-black/6"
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
                              {previewRows[0].map((_, cIdx) => (
                                <td key={cIdx}>{row[cIdx] ?? ""}</td>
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
              <button
                type="button"
                onClick={onAnalyze}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#0071e3] px-6 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0077ed] sm:w-auto"
              >
                <span>Analyze my file</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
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
        <ul className="mt-6 grid grid-cols-2 gap-3 border-t border-black/6 pt-5 text-xs text-[#6e6e73] sm:grid-cols-4">
          <li className="flex items-center gap-2">
            <ShieldCheck className="size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
            <span>No account required</span>
          </li>
          <li className="flex items-center gap-2">
            <FileText className="size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
            <span>CSV &amp; PDF supported</span>
          </li>
          <li className="flex items-center gap-2">
            <HardDrive className="size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
            <span>Max {maxUploadMb} MB</span>
          </li>
          <li className="flex items-center gap-2">
            <Lock className="size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
            <span>Temporary session</span>
          </li>
        </ul>
      </div>
    </section>
  );
}
