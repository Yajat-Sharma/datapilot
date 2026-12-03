"use client";

import Link from "next/link";
import { Check, Download, Minus } from "lucide-react";
import { getExportCsvUrl } from "@/lib/api";
import type { MonthlyCheckReport } from "@/types/monthly";
import { LevelIcon, StatusIcon, StatusBadge } from "@/components/monthly/status";

const card =
  "rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-7";

function fmt(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

interface MonthlyReportProps {
  report: MonthlyCheckReport;
  comparedWith: string | null;
  baselineKept: boolean;
  onUseAsBaseline: () => void;
  onCheckAnother: () => void;
}

export function MonthlyReport({ report, comparedWith, baselineKept, onUseAsBaseline, onCheckAnother }: MonthlyReportProps) {
  const applied = report.recipe_steps.filter((s) => s.applied).length;
  const { regression, schema_drift: drift } = report;
  const failedRules = report.rule_results.filter((r) => !r.passed);

  return (
    <div className="space-y-6">
      <section className={card} aria-labelledby="report-headline">
        <div className="flex items-start gap-4">
          <StatusIcon status={report.status} className="size-8 shrink-0" />
          <div className="min-w-0">
            <StatusBadge status={report.status} />
            <h2 id="report-headline" className="mt-2 text-xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-2xl">
              {report.headline}
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              {report.filename} · {fmt(report.row_count)} rows · {report.column_count} columns
              {comparedWith ? ` · compared with ${comparedWith}` : ""}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={getExportCsvUrl(report.dataset_id, report.dataset_version)}
            className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[var(--accent)] px-5 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Download className="size-4" aria-hidden="true" />
            Download cleaned CSV
          </a>
          <Link
            href={`/workspace?datasetId=${encodeURIComponent(report.dataset_id)}`}
            className="inline-flex min-h-10 items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-medium text-[var(--ink-primary)] hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)]"
          >
            Open in workspace
          </Link>
          <button
            type="button"
            onClick={onCheckAnother}
            className="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-medium text-[var(--accent-ink)] hover:underline"
          >
            Check another file
          </button>
        </div>
      </section>

      {baselineKept ? (
        <section className={card} aria-labelledby="baseline-heading">
          <h3 id="baseline-heading" className="font-semibold text-[var(--ink-primary)]">
            Next time is still compared with {comparedWith ?? "the previous file"}
          </h3>
          <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
            Because something broke, this file didn’t replace the comparison point. If the changes are
            expected (for example, a column was renamed on purpose), use this file from now on.
          </p>
          <button
            type="button"
            onClick={onUseAsBaseline}
            className="mt-4 inline-flex min-h-10 items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-medium text-[var(--ink-primary)] hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)]"
          >
            Use this file as next month’s baseline
          </button>
        </section>
      ) : null}

      <section className={card} aria-labelledby="highlights-heading">
        <h3 id="highlights-heading" className="text-lg font-semibold text-[var(--ink-primary)]">
          What changed
        </h3>
        <ul className="mt-4 space-y-3">
          {report.highlights.map((h, i) => (
            <li key={i} className="flex gap-3 text-sm leading-relaxed text-[var(--ink-primary)]">
              <LevelIcon level={h.level} />
              <span>{h.text}</span>
            </li>
          ))}
        </ul>
      </section>

      {report.recipe_steps.length > 0 ? (
        <section className={card} aria-labelledby="fixes-heading">
          <h3 id="fixes-heading" className="text-lg font-semibold text-[var(--ink-primary)]">
            Your saved fixes
          </h3>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Re-applied {applied} of {report.recipe_steps.length} automatically.
          </p>
          <ul className="mt-4 space-y-2.5">
            {report.recipe_steps.map((step, i) => (
              <li key={i} className="flex gap-3 text-sm">
                {step.applied ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-[var(--accent-ink)]" aria-label="Applied" />
                ) : (
                  <Minus className="mt-0.5 size-4 shrink-0 text-[var(--ink-tertiary)]" aria-label="Skipped" />
                )}
                <span className={step.applied ? "text-[var(--ink-primary)]" : "text-[var(--ink-secondary)]"}>
                  {step.description}
                  {step.note ? <span className="block text-xs text-[var(--ink-tertiary)]">{step.note}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <details className={`${card} group`}>
        <summary className="cursor-pointer text-sm font-semibold text-[var(--ink-primary)]">Details</summary>
        <div className="mt-5 space-y-6 text-sm text-[var(--ink-secondary)]">
          {regression.kpi_changes.length > 0 ? (
            <div>
              <h4 className="font-medium text-[var(--ink-primary)]">Tracked totals</h4>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[24rem] text-left tabular-nums">
                  <thead className="text-xs text-[var(--ink-tertiary)]">
                    <tr>
                      <th className="py-1.5 pr-4 font-medium">Column</th>
                      <th className="py-1.5 pr-4 font-medium">Last time</th>
                      <th className="py-1.5 pr-4 font-medium">This time</th>
                      <th className="py-1.5 font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regression.kpi_changes.map((k) => (
                      <tr key={k.column} className="border-t border-[var(--border-hairline)]">
                        <td className="py-1.5 pr-4 text-[var(--ink-primary)]">{k.column}</td>
                        <td className="py-1.5 pr-4">{fmt(k.sum_before)}</td>
                        <td className="py-1.5 pr-4">{fmt(k.sum_after)}</td>
                        <td className="py-1.5">{pct(k.sum_delta_pct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div>
            <h4 className="font-medium text-[var(--ink-primary)]">Columns</h4>
            <ul className="mt-2 space-y-1">
              <li>Missing: {drift.removed_columns.length ? drift.removed_columns.join(", ") : "none"}</li>
              <li>New: {drift.added_columns.length ? drift.added_columns.join(", ") : "none"}</li>
              {drift.potential_renames.map((r) => (
                <li key={r.old_column}>
                  Possibly renamed: {r.old_column} → {r.new_column}
                </li>
              ))}
              {drift.type_changes.map((t) => (
                <li key={t.column}>
                  Type changed: {t.column} ({t.previous_type} → {t.current_type})
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-medium text-[var(--ink-primary)]">
              Rules: {report.rule_results.length - failedRules.length} of {report.rule_results.length} passed
            </h4>
            {failedRules.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {failedRules.map((r) => (
                  <li key={r.rule_id}>
                    {r.rule_name}: {r.actual_result}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}
