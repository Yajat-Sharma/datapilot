"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, Download } from "lucide-react";
import type { CleaningDiffSummary } from "@/types/quality";
import type { CellValue } from "@/types/upload";

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/** One plain-English line for what changed, e.g. "Removed 1 repeated row · Filled 2 empty cells". */
export function summarizeChanges(diff: CleaningDiffSummary): string[] {
  const parts: string[] = [];
  const blanksFilled = Math.max(0, diff.missing_cells_before - diff.missing_cells_after);
  const otherCells = Math.max(0, diff.cells_changed - blanksFilled);
  if (diff.rows_removed > 0) parts.push(`Removed ${plural(diff.rows_removed, "repeated row", "repeated rows")}`);
  if (blanksFilled > 0) parts.push(`Filled ${plural(blanksFilled, "empty cell", "empty cells")}`);
  if (otherCells > 0) parts.push(`Tidied ${plural(otherCells, "value", "values")}`);
  if (diff.columns_removed > 0)
    parts.push(`Removed ${plural(diff.columns_removed, "column", "columns")}`);
  return parts;
}

function formatCell(value: CellValue): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

interface CleanedFileCardProps {
  title: string;
  subtitle: string;
  downloadHref: string;
  downloadLabel: string;
  /** Counts to summarise in one line; or pass `changes` to give the line's parts directly. */
  diff?: CleaningDiffSummary;
  changes?: string[];
  fixes: string[];
  columns: string[];
  rows: Record<string, CellValue>[];
  emptyMessage?: string;
  tone?: "primary" | "secondary";
  headingId: string;
}

export function CleanedFileCard({
  title,
  subtitle,
  downloadHref,
  downloadLabel,
  diff,
  changes,
  fixes,
  columns,
  rows,
  emptyMessage = "Your file was already clean. Nothing needed fixing.",
  tone = "primary",
  headingId,
}: CleanedFileCardProps) {
  const [showPreview, setShowPreview] = useState(false);
  const parts = changes ?? (diff ? summarizeChanges(diff) : []);
  const previewId = `${headingId}-preview`;

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-3xl border bg-white p-6 shadow-[var(--shadow-card)] sm:p-8 ${
        tone === "primary" ? "border-[#0071e3]/25" : "border-black/8"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-600" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id={headingId} className="text-xl font-semibold tracking-tight text-[#1d1d1f]">
              {title}
            </h2>
            <p className="mt-1 text-sm text-[#6e6e73]">{subtitle}</p>
          </div>
        </div>
        <a
          href={downloadHref}
          download
          className={
            tone === "primary"
              ? "inline-flex items-center gap-2 rounded-full bg-[#0071e3] px-6 py-3 text-sm font-semibold text-white shadow-md shadow-[#0071e3]/25 transition hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
              : "inline-flex items-center gap-2 rounded-full border border-[#0071e3] bg-white px-5 py-2.5 text-sm font-semibold text-[#0071e3] transition hover:bg-[#0071e3]/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
          }
        >
          <Download className="size-4" aria-hidden="true" />
          <span>{downloadLabel}</span>
        </a>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f5f5f7] px-4 py-3">
        <p className="text-sm text-[#1d1d1f]">
          <span className="font-semibold">What changed: </span>
          {parts.length > 0 ? parts.join(" · ") : emptyMessage}
        </p>
        {rows.length > 0 && (
          <button
            type="button"
            aria-expanded={showPreview}
            aria-controls={previewId}
            onClick={() => setShowPreview((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#0071e3] hover:underline"
          >
            <span>{showPreview ? "Hide preview" : "Preview"}</span>
            <ChevronDown
              className={`size-3.5 transition-transform ${showPreview ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      {showPreview && (
        <div id={previewId} className="mt-4 space-y-3">
          {fixes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-[#6e6e73]">
              {fixes.map((fix, i) => (
                <li key={`${fix}-${i}`}>{fix}</li>
              ))}
            </ul>
          )}
          <div className="max-h-80 overflow-auto rounded-2xl border border-black/8">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#fbfbfd]">
                <tr>
                  {columns.map((col) => (
                    <th key={col} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold text-[#1d1d1f]">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className="border-t border-black/5">
                    {columns.map((col) => (
                      <td key={col} className="whitespace-nowrap px-3 py-1.5 text-[#1d1d1f]">
                        {formatCell(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-[#86868b]">Showing the first {rows.length} rows.</p>
        </div>
      )}
    </section>
  );
}
