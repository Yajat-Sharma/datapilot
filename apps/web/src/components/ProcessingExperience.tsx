"use client";

import { AlertCircle, CheckCircle2, Circle, RotateCcw } from "lucide-react";
import { formatBytes } from "@/lib/api";

export type ProcessingStepKey = "reading" | "structure" | "quality" | "preparing" | "complete";

export interface ProcessingStepItem {
  key: Exclude<ProcessingStepKey, "complete">;
  label: string;
  detail: string;
}

export const PROCESSING_STEPS: ProcessingStepItem[] = [
  {
    key: "reading",
    label: "Reading dataset",
    detail: "Validating format, size limits, and temporary storage",
  },
  {
    key: "structure",
    label: "Profiling columns",
    detail: "Extracting columns, row counts, and data types",
  },
  {
    key: "quality",
    label: "Checking data quality",
    detail: "Scanning missing values, duplicates, and outliers",
  },
  {
    key: "preparing",
    label: "Preparing insights",
    detail: "Computing descriptive statistics and relationships",
  },
];

interface ProcessingExperienceProps {
  /** What's being analyzed: a file name, or a label such as "Google Sheet". */
  sourceName: string;
  /** Size in bytes when known (not for a Google Sheets link before it downloads). */
  sourceSizeBytes?: number | null;
  activeStep: ProcessingStepKey;
  errorMessage: string | null;
  onRetry: () => void;
  onCancel: () => void;
}

export function ProcessingExperience({
  sourceName,
  sourceSizeBytes,
  activeStep,
  errorMessage,
  onRetry,
  onCancel,
}: ProcessingExperienceProps) {
  const stepOrder: ProcessingStepKey[] = [
    "reading",
    "structure",
    "quality",
    "preparing",
    "complete",
  ];
  const activeIdx = stepOrder.indexOf(activeStep);

  const isComplete = activeStep === "complete" && !errorMessage;

  return (
    <section
      aria-labelledby="processing-heading"
      aria-busy={!errorMessage && activeStep !== "complete"}
      className={`mx-auto max-w-xl rounded-3xl border border-black/8 bg-white p-8 shadow-[var(--shadow-card)] sm:p-10 ${
        isComplete ? "processing-stage-exit" : "processing-stage-enter"
      }`}
    >
      <div className="flex flex-col items-center text-center">
        {!errorMessage ? (
          <div className="processing-symbol-morph">
            <progress aria-label="Analyzing file" className="loading-spinner" />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="flex size-11 items-center justify-center rounded-full bg-rose-50 text-rose-600"
          >
            <AlertCircle className="size-6" />
          </div>
        )}

        <h1
          id="processing-heading"
          tabIndex={-1}
          className="mt-5 text-2xl font-semibold tracking-tight text-[#1d1d1f]"
        >
          {errorMessage ? "We couldn’t process this file" : "Analyzing your file"}
        </h1>

        <p className="mt-1.5 text-sm text-[#6e6e73]">
          {sourceName}
          {typeof sourceSizeBytes === "number" ? ` (${formatBytes(sourceSizeBytes)})` : ""}
        </p>
      </div>

      <ol className="mt-8 space-y-3" aria-label="Processing stages">
        {PROCESSING_STEPS.map((step, idx) => {
          const isDone = activeIdx > idx;
          const isCurrent = activeIdx === idx && !errorMessage;
          const isFailed = activeIdx === idx && Boolean(errorMessage);

          return (
            <li
              key={step.key}
              className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 transition-colors ${
                isFailed
                  ? "border-rose-200 bg-rose-50/60"
                  : isCurrent
                  ? "border-[#0071e3]/30 bg-[#0071e3]/[0.04]"
                  : isDone
                  ? "border-black/6 bg-[#fbfbfd]"
                  : "border-transparent bg-transparent opacity-55"
              }`}
            >
              <span className="mt-0.5 shrink-0" aria-hidden="true">
                {isDone ? (
                  <CheckCircle2 className="size-4 text-emerald-600" />
                ) : isFailed ? (
                  <AlertCircle className="size-4 text-rose-600" />
                ) : isCurrent ? (
                  <span className="block size-4 rounded-full border-2 border-[#0071e3] bg-[#0071e3]/20" />
                ) : (
                  <Circle className="size-4 text-[#c7c7cc]" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-[#1d1d1f]">{step.label}</p>
                <p className="text-xs text-[#6e6e73]">{step.detail}</p>
              </div>

              <span className="shrink-0 text-[11px] font-medium text-[#6e6e73]">
                {isDone ? "Done" : isFailed ? "Stopped" : isCurrent ? "In progress" : "Queued"}
              </span>
            </li>
          );
        })}
      </ol>

      {errorMessage && (
        <div
          role="alert"
          className="mt-6 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-900"
        >
          <p className="font-medium">Details</p>
          <p className="mt-1 text-rose-800">{errorMessage}</p>
        </div>
      )}

      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        {errorMessage && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#0077ed]"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center justify-center rounded-full border border-black/10 bg-white px-5 py-2 text-sm font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
        >
          {errorMessage ? "Choose another file" : "Cancel"}
        </button>
      </div>
    </section>
  );
}
