"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, LoaderCircle, X } from "lucide-react";
import { ApiError, fetchDatasetRows } from "@/lib/api";
import type { CellValue } from "@/types/upload";

const PAGE_SIZE = 50;

function formatCell(value: CellValue): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

interface CleanedFilePreviewProps {
  datasetId: string;
  /** "auto_clean": the one-click cleaned file. "current": the file after the person's own edits. */
  which: "auto_clean" | "current";
  /** Shown as the window's title, e.g. "sales_cleaned.csv". */
  fileLabel: string;
  /** What was fixed, listed above the table. */
  fixes?: string[];
}

/** A "Preview cleaned file" button that opens the whole cleaned file in a window, 50 rows at a time. */
export function CleanedFilePreview({ datasetId, which, fileLabel, fixes = [] }: CleanedFilePreviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, CellValue>[]>([]);
  const [totalRows, setTotalRows] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(
    async (offset: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const page = await fetchDatasetRows(datasetId, which, offset, PAGE_SIZE, controller.signal);
        setColumns(page.columns);
        setTotalRows(page.total_rows);
        setRows((prev) => (offset === 0 ? page.rows : [...prev, ...page.rows]));
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Could not load the preview. Try again.");
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [datasetId, which]
  );

  useEffect(() => () => abortRef.current?.abort(), []);

  const openPreview = () => {
    setOpen(true);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    // Always fetch fresh rows: the file changes when the person applies their own fixes.
    void loadPage(0);
  };

  const closePreview = () => {
    abortRef.current?.abort();
    const dialog = dialogRef.current;
    if (dialog?.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
    setOpen(false);
  };

  const hasMore = totalRows !== null && rows.length < totalRows;
  const titleId = `preview-title-${which}`;

  return (
    <>
      <button
        type="button"
        onClick={openPreview}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-semibold text-[var(--ink-primary)] transition hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)]"
      >
        <Eye className="size-4" aria-hidden="true" />
        Preview cleaned file
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          // A click on the dimmed backdrop (the dialog itself, outside its panel) closes it.
          if (event.target === dialogRef.current) closePreview();
        }}
        className="cleaned-preview-dialog m-auto w-[min(72rem,calc(100vw-2rem))] max-w-none rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0 text-[var(--ink-primary)] shadow-2xl backdrop:bg-black/50"
      >
        {open && (
          <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <h2 id={titleId} className="truncate text-lg font-semibold tracking-tight">
                  {fileLabel}
                </h2>
                <p className="mt-0.5 text-sm text-[var(--ink-secondary)]">
                  {totalRows === null
                    ? "Loading…"
                    : `${totalRows.toLocaleString()} rows · ${columns.length.toLocaleString()} columns · exactly what you'll download`}
                </p>
              </div>
              <button
                type="button"
                onClick={closePreview}
                aria-label="Close preview"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--ink-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            {fixes.length > 0 && (
              <details className="border-b border-[var(--border-hairline)] px-5 py-3 text-sm sm:px-6">
                <summary className="cursor-pointer font-medium">What we fixed ({fixes.length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-[var(--ink-secondary)]">
                  {fixes.map((fix, i) => (
                    <li key={`${fix}-${i}`}>{fix}</li>
                  ))}
                </ul>
              </details>
            )}

            <div className="min-h-40 flex-1 overflow-auto">
              {rows.length > 0 && (
                <table className="csv-preview-table w-full text-left text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th scope="col" className="w-12 px-3 py-2 text-right font-medium text-[var(--ink-tertiary)]">
                        #
                      </th>
                      {columns.map((col) => (
                        <th key={col} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-right tabular-nums text-[var(--ink-tertiary)]">{i + 1}</td>
                        {columns.map((col) => (
                          <td key={col} className="whitespace-nowrap px-3 py-1.5">
                            {formatCell(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {loading && rows.length === 0 && (
                <p className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--ink-secondary)]">
                  <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Loading your cleaned file…
                </p>
              )}
              {!loading && !error && totalRows === 0 && (
                <p className="py-12 text-center text-sm text-[var(--ink-secondary)]">This file has no rows.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-secondary)] sm:px-6">
              <span aria-live="polite">
                {error ? (
                  <span role="alert" className="text-[var(--warn-ink)]">
                    {error}
                  </span>
                ) : totalRows !== null ? (
                  `Showing ${rows.length.toLocaleString()} of ${totalRows.toLocaleString()} rows`
                ) : null}
              </span>
              {(hasMore || error) && (
                <button
                  type="button"
                  onClick={() => void loadPage(error && rows.length === 0 ? 0 : rows.length)}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 py-1.5 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-ink)] disabled:cursor-wait disabled:opacity-60"
                >
                  {loading && <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                  {error ? "Try again" : `Load ${Math.min(PAGE_SIZE, (totalRows ?? 0) - rows.length)} more rows`}
                </button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
