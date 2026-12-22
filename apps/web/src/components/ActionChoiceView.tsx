"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  BarChart3,
  ChevronDown,
  Compass,
  FileText,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { UploadResultView } from "@/components/UploadResultView";
import { SaveMonthlyCheckCard } from "@/components/monthly/SaveMonthlyCheckCard";
import { formatBytes, splitFilename } from "@/lib/api";
import type { DatasetStateResponse } from "@/types/quality";
import type { PdfUploadResponse } from "@/types/upload";
import { FileTypeIcon } from "@/components/FileTypeIcon";

interface ActionChoiceViewProps {
  datasetState: DatasetStateResponse | null;
  pdfOnlyResult: PdfUploadResponse | null;
}

export function ActionChoiceView({ datasetState, pdfOnlyResult }: ActionChoiceViewProps) {
  const [selectedOption, setSelectedOption] = useState<"clean" | "explore" | "dashboard" | null>(
    null
  );
  const [showPreview, setShowPreview] = useState(false);

  if (pdfOnlyResult && !pdfOnlyResult.has_tables) {
    const parts = splitFilename(pdfOnlyResult.filename);
    const handleDownloadText = () => {
      const blob = new Blob([pdfOnlyResult.extracted_text_preview], {
        type: "text/plain;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${parts.stem}_extracted.txt`;
      a.click();
      URL.revokeObjectURL(url);
    };

    return (
      <section className="mx-auto max-w-3xl space-y-6">
        <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#0071e3]">
                <FileText className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-xl font-semibold text-[#1d1d1f]">{pdfOnlyResult.filename}</h1>
                <p className="text-xs text-[#6e6e73]">
                  {pdfOnlyResult.page_count} page(s) · {pdfOnlyResult.word_count.toLocaleString()}{" "}
                  words · {formatBytes(pdfOnlyResult.file_size_bytes)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadText}
              className="rounded-full bg-[#0071e3] px-4 py-2 text-xs font-medium text-white hover:bg-[#0077ed]"
            >
              Download Extracted Text
            </button>
          </div>

          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
            Text was extracted cleanly, but no embedded tables were found in this PDF. Upload a
            table-based PDF or CSV file to use Clean My Data or Explore Insights.
          </div>

          <div className="mt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6e6e73]">
              Extracted Text Preview
            </h2>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-2xl border border-black/8 bg-[#fbfbfd] p-4 font-mono text-xs leading-relaxed text-[#1d1d1f]">
              {pdfOnlyResult.extracted_text_preview}
            </pre>
          </div>

          <div className="mt-6">
            <Link
              href="/"
              className="inline-flex items-center rounded-full border border-black/10 bg-white px-5 py-2 text-sm font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
            >
              Upload another file
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!datasetState) return null;

  const { stem, ext } = splitFilename(datasetState.filename);
  const qualityHref = `/quality?datasetId=${encodeURIComponent(datasetState.dataset_id)}`;
  const edaHref = `/eda?datasetId=${encodeURIComponent(datasetState.dataset_id)}`;
  const dashboardHref = `/dashboard?datasetId=${encodeURIComponent(datasetState.dataset_id)}`;

  return (
    <section className="mx-auto max-w-5xl space-y-8">
      {/* Calm Dataset Summary Pill */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-black/8 bg-white px-5 py-3.5 shadow-2xs">
        <div className="flex min-w-0 items-center gap-3">
          <FileTypeIcon name={`${stem}${ext}`} className="size-6 shrink-0" />
          <div className="min-w-0">
            <p className="filename text-sm font-semibold text-[#1d1d1f]">
              <span>{stem}</span>
              {ext}
            </p>
            <p className="text-xs tabular-nums text-[#6e6e73]">
              {datasetState.row_count.toLocaleString()} rows · {datasetState.column_count} columns
              · {formatBytes(datasetState.file_size_bytes)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="rounded-full bg-[#f5f5f7] px-3 py-1 text-xs font-medium tabular-nums text-[#1d1d1f]">
            Quality Score: {datasetState.profile.quality_score}/100
          </span>
          <button
            type="button"
            aria-expanded={showPreview}
            onClick={() => setShowPreview((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
          >
            <span>{showPreview ? "Hide preview" : "Preview rows"}</span>
            <ChevronDown
              className={`size-3.5 transition-transform ${showPreview ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* How the file was read: rows left out must never be a surprise. */}
      {datasetState.notes && datasetState.notes.length > 0 && (
        <ul className="-mt-4 space-y-1 px-1 text-sm text-[#6e6e73]">
          {datasetState.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {/* Screen 3 Headline */}
      <div className="text-center">
        <h1
          id="workspace-heading"
          tabIndex={-1}
          className="text-3xl font-semibold tracking-tight text-[#1d1d1f] sm:text-4xl"
        >
          What would you like to do with your data?
        </h1>
        <p className="mt-2.5 text-sm text-[#6e6e73] sm:text-base">
          Your original file remains untouched. Choose a workflow below.
        </p>
      </div>

      {/* Three Prominent Action Cards */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <Link
          href={qualityHref}
          onFocus={() => setSelectedOption("clean")}
          onMouseEnter={() => setSelectedOption("clean")}
          className={`group flex flex-col justify-between rounded-3xl border bg-white p-7 shadow-[var(--shadow-card)] transition-all ${
            selectedOption === "clean"
              ? "border-[#0071e3] ring-1 ring-[#0071e3]/20"
              : "border-black/8 hover:border-black/20"
          }`}
        >
          <div>
            <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#0071e3] transition-colors group-hover:bg-[#0071e3] group-hover:text-white">
              <SlidersHorizontal className="size-5" aria-hidden="true" />
            </div>

            <p className="mt-5 text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
              Option A
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-[#1d1d1f]">
              Clean My Data
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#6e6e73]">
              Find and fix missing values, duplicates and inconsistencies. Preview changes and
              download your cleaned file.
            </p>
          </div>

          <div className="mt-7 flex items-center justify-between border-t border-black/6 pt-4 text-sm font-medium text-[#0071e3]">
            <span>
              {datasetState.profile.recommendations.length > 0
                ? `${datasetState.profile.recommendations.length} issue(s) to review`
                : "Inspect data quality"}
            </span>
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
        </Link>

        <Link
          href={edaHref}
          onFocus={() => setSelectedOption("explore")}
          onMouseEnter={() => setSelectedOption("explore")}
          className={`group flex flex-col justify-between rounded-3xl border bg-white p-7 shadow-[var(--shadow-card)] transition-all ${
            selectedOption === "explore"
              ? "border-[#0071e3] ring-1 ring-[#0071e3]/20"
              : "border-black/8 hover:border-black/20"
          }`}
        >
          <div>
            <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#0071e3] transition-colors group-hover:bg-[#0071e3] group-hover:text-white">
              <Compass className="size-5" aria-hidden="true" />
            </div>

            <p className="mt-5 text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
              Option B
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-[#1d1d1f]">
              Explore Insights
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#6e6e73]">
              Discover patterns, statistics, relationships and trends hidden in your data.
            </p>
          </div>

          <div className="mt-7 flex items-center justify-between border-t border-black/6 pt-4 text-sm font-medium text-[#0071e3]">
            <span>Open statistical analysis</span>
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
        </Link>

        <Link
          href={dashboardHref}
          onFocus={() => setSelectedOption("dashboard")}
          onMouseEnter={() => setSelectedOption("dashboard")}
          className={`group flex flex-col justify-between rounded-3xl border bg-white p-7 shadow-[var(--shadow-card)] transition-all ${
            selectedOption === "dashboard"
              ? "border-[#0071e3] ring-1 ring-[#0071e3]/20"
              : "border-black/8 hover:border-black/20"
          }`}
        >
          <div>
            <div className="inline-flex size-12 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#0071e3] transition-colors group-hover:bg-[#0071e3] group-hover:text-white">
              <BarChart3 className="size-5" aria-hidden="true" />
            </div>

            <p className="mt-5 text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
              Option C
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-[#1d1d1f]">
              Graphs &amp; Insights Dashboard
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#6e6e73]">
              View a full visual dashboard of charts, category breakdowns, and key takeaways —
              no complex tables.
            </p>
          </div>

          <div className="mt-7 flex items-center justify-between border-t border-black/6 pt-4 text-sm font-medium text-[#0071e3]">
            <span>Open visual dashboard</span>
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
        </Link>
      </div>

      <SaveMonthlyCheckCard datasetState={datasetState} />

      <p className="text-center text-xs text-[#6e6e73]">
        <Link
          href={`/checks?datasetId=${encodeURIComponent(datasetState.dataset_id)}`}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium text-[#424245] transition hover:bg-black/[0.04] hover:text-[#1d1d1f]"
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>Advanced: set up rules this file must always pass</span>
          <ArrowRight className="size-3" aria-hidden="true" />
        </Link>
      </p>

      {showPreview && (
        <UploadResultView
          result={{
            dataset_id: datasetState.dataset_id,
            filename: datasetState.filename,
            file_size_bytes: datasetState.file_size_bytes,
            row_count: datasetState.row_count,
            column_count: datasetState.column_count,
            columns: datasetState.columns,
            preview_rows: datasetState.preview_rows,
          }}
        />
      )}
    </section>
  );
}
