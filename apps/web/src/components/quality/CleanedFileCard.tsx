"use client";

import { Fragment, useState } from "react";
import { CheckCircle2, ChevronDown } from "lucide-react";
import { DownloadButton } from "@/components/ui/DownloadButton";
import { CleanedFilePreview } from "@/components/quality/CleanedFilePreview";
import type { CleaningDiffSummary, ColumnProfile } from "@/types/quality";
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

/**
 * Where the one-click file still has empty cells, and how to fill them if the person knows the
 * right value. A blank deposit means no deposit, so DataPilot never guesses one.
 */
export function describeLeftBlank(blankCells: number, columns: ColumnProfile[]): string | null {
  if (blankCells <= 0) return null;
  const names = columns.filter((col) => col.missing_count > 0).map((col) => col.name.trim());
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  const where = shown ? `, in ${shown}${more}` : "";
  const count = blankCells === 1 ? "1 empty cell left as it is" : `${blankCells.toLocaleString()} empty cells left as they are`;
  return `${count}${where}. If they should be 0 or another value you know, fill them under Custom Cleaning below.`;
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
  /** When given, a "Preview cleaned file" button opens the whole file in a window. */
  preview?: { datasetId: string; which: "auto_clean" | "current"; fileLabel: string };
  /** Smaller links to the same file in other formats, e.g. CSV and Excel copies of a cleaned PDF. */
  alternateDownloads?: { href: string; label: string }[];
  /** A line under "What changed" for what was deliberately left alone, e.g. empty cells. */
  note?: string | null;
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
  preview,
  alternateDownloads = [],
  note = null,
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
        <div className="flex flex-wrap items-center gap-2.5">
          {preview && (
            <CleanedFilePreview
              datasetId={preview.datasetId}
              which={preview.which}
              fileLabel={preview.fileLabel}
              fixes={fixes}
            />
          )}
          {alternateDownloads.length > 0 && (
            <p className="text-sm text-[#6e6e73]">
              Also as{" "}
              {alternateDownloads.map((alt, index) => (
                <Fragment key={alt.href}>
                  {index > 0 && " · "}
                  <a
                    href={alt.href}
                    download
                    aria-label={`Also download as ${alt.label}`}
                    className="font-medium text-[#0071e3] underline-offset-2 hover:underline"
                  >
                    {alt.label}
                  </a>
                </Fragment>
              ))}
            </p>
          )}
          <DownloadButton href={downloadHref} download variant={tone}>
            {downloadLabel}
          </DownloadButton>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f5f5f7] px-4 py-3">
        <p className="text-sm text-[#1d1d1f]">
          <span className="font-semibold">What changed: </span>
          {parts.length > 0 ? parts.join(" · ") : emptyMessage}
        </p>
        {!preview && rows.length > 0 && (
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

      {note && <p className="mt-3 px-1 text-sm text-[#6e6e73]">{note}</p>}

      {!preview && showPreview && (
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
