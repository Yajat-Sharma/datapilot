"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CalendarClock, CheckCircle2 } from "lucide-react";
import { createMonthlyCheck, splitFilename } from "@/lib/api";
import { saveNewMonthlyCheck } from "@/lib/monthlyChecks";
import { loadRecentAnalyses } from "@/lib/recentAnalyses";
import type { SavedMonthlyCheck, MonthlyCheckSource } from "@/types/monthly";
import type { DatasetStateResponse } from "@/types/quality";

/** Where this dataset came from, so next month's intake can offer the same source. */
export function detectSource(datasetId: string, filename: string): MonthlyCheckSource {
  const record = loadRecentAnalyses().find((item) => item.dataset_id === datasetId);
  if (record?.source_url) return { kind: "gsheet", url: record.source_url };
  if (filename.toLowerCase().endsWith(".xlsx")) return { kind: "xlsx", sheet_name: record?.sheet_name ?? null };
  return { kind: "csv" };
}

function fixesLabel(count: number): string {
  return count === 1 ? "1 fix" : `${count} fixes`;
}

export function SaveMonthlyCheckCard({ datasetState }: { datasetState: DatasetStateResponse }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(() => splitFilename(datasetState.filename).stem);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedMonthlyCheck | null>(null);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await createMonthlyCheck(datasetState.dataset_id, name.trim());
      setSaved(saveNewMonthlyCheck(created, detectSource(datasetState.dataset_id, datasetState.filename)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the monthly check.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="monthly-check-heading"
      className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
          <CalendarClock className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="monthly-check-heading" className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
            Get this file every month?
          </h2>
          {saved ? (
            <div className="mt-2 space-y-2 text-sm text-[var(--ink-secondary)]" role="status">
              <p className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
                <CheckCircle2 className="size-4 text-[var(--accent-ink)]" aria-hidden="true" />
                Saved “{saved.name}” with {fixesLabel(saved.definition.recipe.length)}.
              </p>
              <p>
                Next time, open it from the home page and drop the new file. DataPilot re-applies your
                fixes and tells you what changed
                {saved.definition.monitored_kpi_columns.length > 0
                  ? `, including totals for ${saved.definition.monitored_kpi_columns.join(", ")}`
                  : ""}
                .
              </p>
              <Link
                href={`/monthly?check=${encodeURIComponent(saved.id)}`}
                className="inline-flex font-medium text-[var(--accent-ink)] hover:underline"
              >
                View this check
              </Link>
            </div>
          ) : (
            <>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-secondary)]">
                Save it as a monthly check. Next month, drop the new file: DataPilot re-applies the fixes
                you made here and tells you what changed and what broke. No prompts, same steps every
                time.
              </p>
              {open ? (
                <form onSubmit={handleSave} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="monthly-check-name" className="block text-xs font-medium text-[var(--ink-secondary)]">
                      Name
                    </label>
                    <input
                      id="monthly-check-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      required
                      maxLength={120}
                      className="mt-1 min-h-10 w-full rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy || !name.trim()}
                    aria-busy={busy}
                    className="inline-flex min-h-10 items-center justify-center rounded-full bg-[var(--accent)] px-5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {busy ? "Saving…" : "Save check"}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="mt-4 inline-flex min-h-10 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)]"
                >
                  Save as a monthly check
                </button>
              )}
              {datasetState.current_version === 0 ? (
                <p className="mt-3 text-xs text-[var(--ink-tertiary)]">
                  Tip: clean the file first, so the check can repeat your fixes. You can still save it now
                  to track what changes.
                </p>
              ) : null}
              {error ? (
                <p role="alert" className="mt-3 text-sm text-[var(--warn-ink)]">
                  {error}
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
