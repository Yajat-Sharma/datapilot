"use client";

import { useId, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { formatBytes, splitFilename } from "@/lib/api";

interface FileIntakeStageProps {
  maxUploadMb: number;
  selectedFile: File | null;
  errorMessage: string | null;
  onSelectFile: (file: File | null) => void;
  onClearError: () => void;
  onAnalyze: () => void;
}

export function FileIntakeStage({
  maxUploadMb,
  selectedFile,
  errorMessage,
  onSelectFile,
  onClearError,
  onAnalyze,
}: FileIntakeStageProps) {
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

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
              className="mt-6 inline-flex min-h-10 items-center justify-center rounded-full border border-black/12 bg-white px-5 py-2 text-sm font-medium text-[#1d1d1f] shadow-2xs transition hover:border-black/25 hover:bg-[#f5f5f7]"
            >
              Browse files
            </button>
          </div>
        ) : (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="rounded-2xl border border-black/10 bg-[#fbfbfd] p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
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

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectFile(null);
                    onClearError();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#6e6e73] transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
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
