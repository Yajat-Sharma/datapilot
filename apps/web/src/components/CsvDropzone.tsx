"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, FileSpreadsheet, UploadCloud } from "lucide-react";
import { formatBytes } from "@/lib/api";

interface CsvDropzoneProps {
  maxUploadMb: number;
  isUploading: boolean;
  errorMessage: string | null;
  onFileSelected: (file: File) => void;
  onClearError: () => void;
}

export function CsvDropzone({
  maxUploadMb,
  isUploading,
  errorMessage,
  onFileSelected,
  onClearError,
}: CsvDropzoneProps) {
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFileMeta, setSelectedFileMeta] = useState<{
    name: string;
    size: number;
  } | null>(null);

  const validateAndSubmit = (file: File | undefined | null) => {
    if (!file || isUploading) return;
    onClearError();
    setSelectedFileMeta({ name: file.name, size: file.size });
    onFileSelected(file);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isUploading) {
      setIsDragging(true);
    }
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
    if (isUploading) return;
    const droppedFile = event.dataTransfer.files?.[0];
    validateAndSubmit(droppedFile);
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFile = event.target.files?.[0];
    validateAndSubmit(pickedFile);
    // Reset input value so picking the same file again after fixing it still triggers onChange.
    event.target.value = "";
  };

  return (
    <section
      id="upload-section"
      aria-labelledby="upload-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="upload-heading" className="text-lg font-semibold tracking-tight text-[#1d1d1f]">
            Upload CSV Dataset
          </h2>
          <p id={hintId} className="mt-1 text-sm text-[#6e6e73]">
            Drag and drop a <code className="rounded bg-black/5 px-1.5 py-0.5 text-xs">.csv</code>{" "}
            file or browse from your computer (up to {maxUploadMb} MB).
          </p>
        </div>
      </div>

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-busy={isUploading}
        className={`relative flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-12 text-center transition-colors ${
          isDragging
            ? "border-[#0071e3] bg-[#0071e3]/[0.04]"
            : "border-black/15 bg-[#fbfbfd] hover:border-black/25"
        }`}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept=".csv,text/csv"
          onChange={handleInputChange}
          disabled={isUploading}
          aria-describedby={hintId}
          className="visually-hidden"
        />

        <div
          aria-hidden="true"
          className={`mb-4 flex size-14 items-center justify-center rounded-2xl border transition-colors ${
            isDragging
              ? "border-[#0071e3]/30 bg-[#0071e3]/10 text-[#0071e3]"
              : "border-black/8 bg-white text-[#1d1d1f] shadow-sm"
          }`}
        >
          {isUploading ? (
            <FileSpreadsheet className="size-6 text-[#0071e3]" />
          ) : (
            <UploadCloud className="size-6" />
          )}
        </div>

        <p className="text-base font-medium text-[#1d1d1f]">
          {isUploading
            ? "Validating and parsing your CSV..."
            : isDragging
            ? "Drop your CSV file to inspect"
            : "Drop your CSV file here"}
        </p>

        <p className="mt-1.5 text-sm text-[#6e6e73]">
          {selectedFileMeta
            ? `${selectedFileMeta.name} (${formatBytes(selectedFileMeta.size)})`
            : "Your file is processed in an isolated temporary directory and never persisted."}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#0071e3] px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#0077ed] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isUploading ? "Uploading..." : "Choose CSV File"}
          </button>
        </div>

        {isUploading && (
          <div className="mt-6 w-full max-w-xs">
            <label htmlFor="upload-progress" className="visually-hidden">
              Uploading and validating CSV file
            </label>
            <progress id="upload-progress" className="datapilot-progress" />
          </div>
        )}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-3.5 text-sm text-rose-900"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Could not process CSV file</p>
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
    </section>
  );
}
