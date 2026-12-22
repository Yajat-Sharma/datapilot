"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Eye, LoaderCircle, Search, X } from "lucide-react";
import { ApiError, fetchDatasetRows } from "@/lib/api";
import type { DatasetRowsQuery } from "@/types/quality";
import type { CellValue } from "@/types/upload";

const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;

function formatCell(value: CellValue): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

type SortState = { column: string; dir: "asc" | "desc" } | null;

/** Click order for a column header: ascending, then descending, then back to file order. */
function nextSort(current: SortState, column: string): SortState {
  if (!current || current.column !== column) return { column, dir: "asc" };
  if (current.dir === "asc") return { column, dir: "desc" };
  return null;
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

/**
 * A "Preview cleaned file" button that opens the whole cleaned file in a window, 50 rows at a time.
 * Columns sort, a search box filters, "changed rows only" narrows to what cleaning touched, and
 * every changed cell shows what it was before. All of it runs on the server over the whole file.
 */
export function CleanedFilePreview({ datasetId, which, fileLabel, fixes = [] }: CleanedFilePreviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, CellValue>[]>([]);
  const [rowNumbers, setRowNumbers] = useState<number[]>([]);
  const [changes, setChanges] = useState<Record<string, CellValue>[]>([]);
  const [totalRows, setTotalRows] = useState<number | null>(null);
  const [matchedRows, setMatchedRows] = useState<number | null>(null);
  const [diffAvailable, setDiffAvailable] = useState(false);
  const [changedRowCount, setChangedRowCount] = useState(0);
  const [changedCellCount, setChangedCellCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sort, setSort] = useState<SortState>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);

  // Type freely; the search runs once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadPage = useCallback(
    async (offset: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      const query: DatasetRowsQuery = {
        sortBy: sort?.column ?? null,
        sortDir: sort?.dir ?? "asc",
        search,
        changedOnly,
      };
      try {
        const page = await fetchDatasetRows(datasetId, which, offset, PAGE_SIZE, controller.signal, query);
        const numbers = page.row_numbers ?? page.rows.map((_, i) => offset + i + 1);
        const pageChanges = page.changes ?? page.rows.map(() => ({}));
        setColumns(page.columns);
        setTotalRows(page.total_rows);
        setMatchedRows(page.matched_rows ?? page.total_rows);
        setDiffAvailable(Boolean(page.diff_available));
        setChangedRowCount(page.changed_row_count ?? 0);
        setChangedCellCount(page.changed_cell_count ?? 0);
        setRows((prev) => (offset === 0 ? page.rows : [...prev, ...page.rows]));
        setRowNumbers((prev) => (offset === 0 ? numbers : [...prev, ...numbers]));
        setChanges((prev) => (offset === 0 ? pageChanges : [...prev, ...pageChanges]));
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : "Could not load the preview. Try again.");
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [datasetId, which, sort, search, changedOnly]
  );

  // Opening the window, or changing the sort, search or filter, starts again from the first row.
  // Always fetched fresh: the file changes when the person applies fixes.
  useEffect(() => {
    if (open) void loadPage(0);
  }, [open, loadPage]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const openPreview = () => {
    setOpen(true);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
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

  const matched = matchedRows ?? totalRows ?? 0;
  const filtered = search !== "" || changedOnly;
  const hasMore = matchedRows !== null && rows.length < matched;
  const titleId = `preview-title-${which}`;
  const searchId = `preview-search-${which}`;
  const changedId = `preview-changed-${which}`;

  const summary = () => {
    if (totalRows === null) return null;
    if (filtered) {
      return `Showing ${rows.length.toLocaleString()} of ${matched.toLocaleString()} matching rows (${totalRows.toLocaleString()} in the file)`;
    }
    return `Showing ${rows.length.toLocaleString()} of ${totalRows.toLocaleString()} rows`;
  };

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
        className="cleaned-preview-dialog m-auto w-full max-w-none max-h-dvh overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0 text-[var(--ink-primary)] shadow-2xl backdrop:bg-black/50 sm:w-[min(72rem,calc(100vw-2rem))] sm:rounded-3xl"
      >
        {open && (
          <div className="preview-panel">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <h2 id={titleId} className="truncate text-lg font-semibold tracking-tight">
                  {fileLabel}
                </h2>
                <p className="mt-0.5 text-sm text-[var(--ink-secondary)]">
                  {totalRows === null
                    ? "Loading…"
                    : `${totalRows.toLocaleString()} rows · ${columns.length.toLocaleString()} columns`}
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
              <details className="shrink-0 border-b border-[var(--border-hairline)] px-5 py-3 text-sm sm:max-h-[22dvh] sm:overflow-y-auto sm:px-6">
                <summary className="cursor-pointer font-medium">What we fixed ({fixes.length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-[var(--ink-secondary)]">
                  {fixes.map((fix, i) => (
                    <li key={`${fix}-${i}`}>{fix}</li>
                  ))}
                </ul>
              </details>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-[var(--border-hairline)] px-5 py-3 text-sm sm:px-6">
              <div className="relative min-w-48 flex-1 sm:max-w-xs">
                <label htmlFor={searchId} className="visually-hidden">
                  Search rows
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ink-tertiary)]"
                  aria-hidden="true"
                />
                <input
                  id={searchId}
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search rows"
                  maxLength={200}
                  className="min-h-9 w-full rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-9 pr-3 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>
              <label
                htmlFor={changedId}
                className={`inline-flex items-center gap-2 ${diffAvailable ? "" : "opacity-60"}`}
              >
                <input
                  id={changedId}
                  type="checkbox"
                  checked={changedOnly}
                  disabled={!diffAvailable}
                  onChange={(event) => setChangedOnly(event.target.checked)}
                  className="size-4 accent-[var(--accent)]"
                />
                Show changed rows only
                {diffAvailable && (
                  <span className="text-xs text-[var(--ink-tertiary)]">({changedRowCount.toLocaleString()})</span>
                )}
              </label>
              {diffAvailable && changedCellCount > 0 && (
                <span className="inline-flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                  <span aria-hidden="true" className="inline-block size-3 rounded-sm bg-[var(--accent-soft)] ring-1 ring-[var(--accent-ink)]/40" />
                  {changedCellCount.toLocaleString()} changed {changedCellCount === 1 ? "cell" : "cells"}, shown as before → after
                </span>
              )}
            </div>

            {columns.length > 0 && (
              <div className="flex items-center gap-2 px-5 py-2 text-sm sm:hidden">
                <label htmlFor={`preview-sort-${which}`}>Sort by</label>
                <select
                  id={`preview-sort-${which}`}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2"
                  value={sort?.column ?? ""}
                  onChange={(event) => setSort(event.target.value ? { column: event.target.value, dir: "asc" } : null)}
                >
                  <option value="">File order</option>
                  {columns.map((column) => <option key={column}>{column}</option>)}
                </select>
                {sort && (
                  <button
                    type="button"
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-[var(--border-hairline)]"
                    aria-label={sort.dir === "asc" ? "Sort descending" : "Sort ascending"}
                    onClick={() => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })}
                  >
                    {sort.dir === "asc" ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
                  </button>
                )}
              </div>
            )}
            <div className="preview-rows">
              {rows.length > 0 && (
                <table className="csv-preview-table w-full text-left text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th scope="col" className="w-12 px-3 py-2 text-right font-medium text-[var(--ink-tertiary)]">
                        #
                      </th>
                      {columns.map((col) => {
                        const active = sort?.column === col ? sort.dir : null;
                        const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ArrowUpDown;
                        return (
                          <th
                            key={col}
                            scope="col"
                            aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                            className="whitespace-nowrap p-0 font-semibold"
                          >
                            <button
                              type="button"
                              onClick={() => setSort((prev) => nextSort(prev, col))}
                              className="inline-flex w-full items-center gap-1.5 px-3 py-2 text-left hover:text-[var(--accent-ink)]"
                            >
                              <span>{col}</span>
                              <Icon
                                className={`size-3.5 shrink-0 ${active ? "text-[var(--accent-ink)]" : "text-[var(--ink-tertiary)]"}`}
                                aria-hidden="true"
                              />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const rowChanges = changes[i] ?? {};
                      const rowNumber = rowNumbers[i] ?? i + 1;
                      return (
                        <tr key={`${rowNumber}-${i}`}>
                          <th scope="row" className="tabular-nums">
                            <span className="sm:hidden">Row </span>{rowNumber}
                          </th>
                          {columns.map((col) => {
                            if (!Object.prototype.hasOwnProperty.call(rowChanges, col)) {
                              return (
                                <td key={col} data-label={col} className="whitespace-nowrap px-3 py-1.5">
                                  <span>{formatCell(row[col]) || <em className="text-[var(--ink-secondary)]">(blank)</em>}</span>
                                </td>
                              );
                            }
                            const before = formatCell(rowChanges[col]);
                            const after = formatCell(row[col]);
                            return (
                              <td
                                key={col}
                                data-label={col}
                                data-changed="true"
                                title={`Was: ${before === "" ? "(blank)" : before}`}
                                className="whitespace-nowrap bg-[var(--accent-soft)] px-3 py-1.5"
                              >
                                <span>
                                  <span className="visually-hidden">Changed from </span>
                                  <del className="text-[var(--ink-secondary)]">{before || "(blank)"}</del>
                                  <span aria-hidden="true" className="px-1 text-[var(--ink-tertiary)]">→</span>
                                  <span className="visually-hidden"> to </span>
                                  <ins className="font-medium no-underline">{after || "(blank)"}</ins>
                                  {before !== after && before.trim() === after && (
                                    <small className="block text-[var(--accent-ink)]">Extra spaces removed</small>
                                  )}
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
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
              {!loading && !error && totalRows !== null && totalRows > 0 && matched === 0 && (
                <p className="py-12 text-center text-sm text-[var(--ink-secondary)]">
                  {changedOnly && search === ""
                    ? "Cleaning didn't change any rows."
                    : "No rows match. Try a different search."}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--ink-secondary)] sm:px-6">
              <span aria-live="polite">
                {error ? (
                  <span role="alert" className="text-[var(--warn-ink)]">
                    {error}
                  </span>
                ) : (
                  summary()
                )}
              </span>
              {(hasMore || error) && (
                <button
                  type="button"
                  onClick={() => void loadPage(error && rows.length === 0 ? 0 : rows.length)}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 py-1.5 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-ink)] disabled:cursor-wait disabled:opacity-60"
                >
                  {loading && <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                  {error ? "Try again" : `Load ${Math.min(PAGE_SIZE, matched - rows.length)} more rows`}
                </button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
