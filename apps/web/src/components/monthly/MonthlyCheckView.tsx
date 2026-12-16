"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, FileSpreadsheet, Link2, RefreshCw } from "lucide-react";
import {
  PageShell,
  cardClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  Notice,
} from "@/components/account/ui";
import { MonthlyReport } from "@/components/monthly/MonthlyReport";
import { RunGrid, RunGridLegend } from "@/components/monthly/RunGrid";
import { StatusBadge, formatShortDate } from "@/components/monthly/status";
import {
  importGoogleSheet,
  listExcelSheets,
  runMonthlyCheck,
  uploadCsvFile,
  uploadExcelFile,
} from "@/lib/api";
import { getMonthlyCheck, recordMonthlyRun, setMonthlyBaseline } from "@/lib/monthlyChecks";
import { saveRecentAnalysis } from "@/lib/recentAnalyses";
import type { MonthlyCheckReport, MonthlyCheckSource, SavedMonthlyCheck } from "@/types/monthly";
import type { UploadPreviewResponse } from "@/types/upload";

type LoadState = "loading" | "missing" | "ready";

function fixesLabel(count: number): string {
  return count === 1 ? "1 saved fix" : `${count} saved fixes`;
}

export function MonthlyCheckView() {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [check, setCheck] = useState<SavedMonthlyCheck | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [result, setResult] = useState<{ report: MonthlyCheckReport; comparedWith: string } | null>(null);
  const [baselineKept, setBaselineKept] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Read after mount: the id is in the query string and checks live in localStorage.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("check");
    const found = id ? getMonthlyCheck(id) : null;
    setCheck(found);
    setLoadState(found ? "ready" : "missing");
    return () => abortRef.current?.abort();
  }, []);

  const run = async (label: string, upload: (signal: AbortSignal) => Promise<UploadPreviewResponse>, source: MonthlyCheckSource) => {
    if (!check) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(label);
    setError(null);
    try {
      const uploaded = await upload(controller.signal);
      if (!uploaded.dataset_id) throw new Error("The upload didn't return a dataset.");
      saveRecentAnalysis(uploaded, source.kind === "gsheet" ? source.url ?? null : null);
      setBusy("Re-applying your fixes and comparing…");
      const report = await runMonthlyCheck(
        uploaded.dataset_id,
        check.definition,
        check.baseline,
        check.baseline_label,
        controller.signal
      );
      const comparedWith = check.baseline_label;
      const updated = recordMonthlyRun(check.id, report, source);
      if (updated) setCheck(updated);
      setBaselineKept(report.status === "broken");
      setResult({ report, comparedWith });
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(err instanceof Error ? err.message : "The check couldn't run.");
    } finally {
      if (abortRef.current === controller) setBusy(null);
    }
  };

  const handleFile = (file: File | undefined) => {
    if (!file || !check) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".xlsx")) {
      const wanted = check.source.kind === "xlsx" ? check.source.sheet_name ?? null : null;
      void run(
        "Uploading…",
        async (signal) => {
          let sheet: string | null = null;
          if (wanted) {
            const listing = await listExcelSheets(file, signal);
            if (listing.sheets.some((s) => s.name === wanted)) sheet = wanted;
          }
          return uploadExcelFile(file, sheet, signal);
        },
        { kind: "xlsx", sheet_name: wanted }
      );
    } else if (lower.endsWith(".csv")) {
      void run("Uploading…", (signal) => uploadCsvFile(file, signal), { kind: "csv" });
    } else {
      setError("Monthly checks work with CSV and Excel (.xlsx) files, or a Google Sheets link.");
    }
  };

  const handleLink = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    void run("Importing from Google Sheets…", (signal) => importGoogleSheet(trimmed, signal), {
      kind: "gsheet",
      url: trimmed,
    });
  };

  if (loadState === "loading") {
    return (
      <PageShell>
        <p className="text-sm text-[var(--ink-secondary)]">Loading…</p>
      </PageShell>
    );
  }

  if (loadState === "missing" || !check) {
    return (
      <PageShell>
        <div className={cardClass}>
          <h1 className="text-2xl font-semibold tracking-tight">Monthly check not found</h1>
          <p className="mt-2 text-sm text-[var(--ink-secondary)]">
            Monthly checks are saved in the browser where you made them. Open DataPilot in that browser, or
            clean a file and save a new check from the workspace.
          </p>
          <Link href="/" className={`${primaryButtonClass} mt-6`}>
            Go to the home page
          </Link>
        </div>
      </PageShell>
    );
  }

  const definition = check.definition;
  const savedUrl = check.source.kind === "gsheet" ? check.source.url ?? null : null;

  return (
    <PageShell width="max-w-4xl">
      <Link
        href="/"
        className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#0071e3] hover:underline"
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        <span>Back to home</span>
      </Link>
      <p className="text-sm font-medium text-[var(--accent-ink)]">Monthly check</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{check.name}</h1>

      {result ? (
        <div className="mt-8">
          <MonthlyReport
            report={result.report}
            comparedWith={result.comparedWith}
            baselineKept={baselineKept}
            onUseAsBaseline={() => {
              const updated = setMonthlyBaseline(check.id, result.report.snapshot, result.report.snapshot_label);
              if (updated) setCheck(updated);
              setBaselineKept(false);
            }}
            onCheckAnother={() => {
              setResult(null);
              setBaselineKept(false);
              window.scrollTo({ top: 0 });
            }}
          />
          {!baselineKept && result.report.status === "broken" ? (
            <div className="mt-6">
              <Notice tone="success">Done: next month is compared with {result.report.snapshot_label}.</Notice>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--ink-secondary)]">
            Drop this month’s file. DataPilot re-applies your {fixesLabel(definition.recipe.length)} and compares it with <strong className="font-medium text-[var(--ink-primary)]">{check.baseline_label}</strong>
            {definition.monitored_kpi_columns.length > 0
              ? `, tracking totals for ${definition.monitored_kpi_columns.join(", ")}`
              : ""}
            .
          </p>

          <section className={`${cardClass} mt-8`} aria-labelledby="intake-heading">
            <h2 id="intake-heading" className="text-lg font-semibold">
              This month’s file
            </h2>

            {savedUrl ? (
              <div className="mt-4">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleLink(savedUrl)}
                  className={primaryButtonClass}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Re-import from the same Google Sheets link
                </button>
                <p className="mt-2 truncate text-xs text-[var(--ink-tertiary)]">{savedUrl}</p>
              </div>
            ) : null}

            <div className={savedUrl ? "mt-6 border-t border-[var(--border-hairline)] pt-6" : "mt-4"}>
              <input
                ref={fileInputRef}
                id="monthly-file"
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                disabled={busy !== null}
                onChange={(event) => {
                  handleFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <label
                htmlFor="monthly-file"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (busy === null) handleFile(event.dataTransfer.files?.[0]);
                }}
                className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-6 py-10 text-center hover:border-[var(--accent-ink)]"
              >
                <FileSpreadsheet className="size-7 text-[var(--accent-ink)]" aria-hidden="true" />
                <span className="text-sm font-medium text-[var(--ink-primary)]">
                  {busy ?? "Choose or drop a CSV or Excel file"}
                </span>
                {check.source.kind === "xlsx" && check.source.sheet_name ? (
                  <span className="text-xs text-[var(--ink-tertiary)]">
                    Uses the “{check.source.sheet_name}” sheet when the workbook has one.
                  </span>
                ) : null}
              </label>
            </div>

            <form
              className="mt-6 flex flex-col gap-3 sm:flex-row"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                handleLink(link);
              }}
            >
              <label htmlFor="monthly-link" className="sr-only">
                Google Sheets link
              </label>
              <div className="relative flex-1">
                <Link2
                  className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[var(--ink-tertiary)]"
                  aria-hidden="true"
                />
                <input
                  id="monthly-link"
                  type="url"
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                  placeholder={savedUrl ? "Or paste a different Google Sheets link" : "Or paste a Google Sheets link"}
                  className={`${inputClass} pl-10`}
                />
              </div>
              <button type="submit" disabled={busy !== null || !link.trim()} className={secondaryButtonClass}>
                Import
              </button>
            </form>

            {busy ? (
              <p role="status" className="mt-4 text-sm text-[var(--ink-secondary)]">
                {busy}
              </p>
            ) : null}
            {error ? (
              <div className="mt-4">
                <Notice tone="warn">{error}</Notice>
              </div>
            ) : null}
          </section>

          {check.history.length > 0 ? (
            <section className={`${cardClass} mt-6`} aria-labelledby="history-heading">
              <h2 id="history-heading" className="text-lg font-semibold">
                Past checks
              </h2>
              <div className="mt-3 flex flex-col gap-2">
                <RunGrid history={check.history} />
                <RunGridLegend />
              </div>
              <ul className="mt-4 divide-y divide-[var(--border-hairline)]">
                {check.history.map((entry) => (
                  <li key={entry.ran_at} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <span className="w-28 shrink-0 text-xs text-[var(--ink-tertiary)]">{formatShortDate(entry.ran_at)}</span>
                    <StatusBadge status={entry.status} />
                    <span className="min-w-0 truncate text-sm text-[var(--ink-secondary)]">
                      {entry.filename}: {entry.headline}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="mt-6 text-xs text-[var(--ink-tertiary)]">
              Saved {formatShortDate(check.created_at)}. No checks run yet.
            </p>
          )}
        </>
      )}
    </PageShell>
  );
}
