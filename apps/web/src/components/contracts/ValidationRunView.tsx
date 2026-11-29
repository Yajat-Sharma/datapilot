"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompareArrows,
  Wrench,
  XCircle,
} from "lucide-react";
import type { ContractRunRecord } from "@/types/contracts";

interface ValidationRunViewProps {
  run: ContractRunRecord;
}

export function ValidationRunView({ run }: ValidationRunViewProps) {
  const [expandedRuleIds, setExpandedRuleIds] = useState<Record<string, boolean>>({});

  const toggleRows = (ruleId: string) => {
    setExpandedRuleIds((prev) => ({ ...prev, [ruleId]: !prev[ruleId] }));
  };

  const statusConfig =
    run.overall_status === "passed"
      ? {
          badge: "PASSED",
          pillClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
          Icon: CheckCircle2,
        }
      : run.overall_status === "warning"
      ? {
          badge: "WARNING",
          pillClass: "bg-amber-50 text-amber-800 border-amber-200",
          Icon: AlertTriangle,
        }
      : {
          badge: "FAILED",
          pillClass: "bg-rose-50 text-rose-700 border-rose-200",
          Icon: XCircle,
        };

  const StatusIcon = statusConfig.Icon;

  return (
    <div className="space-y-6">
      {/* Overall Status Summary Card */}
      <section
        aria-labelledby="validation-status-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span
              className={`inline-flex size-10 items-center justify-center rounded-2xl border ${statusConfig.pillClass}`}
            >
              <StatusIcon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="validation-status-heading" className="text-lg font-semibold text-[#1d1d1f]">
                  {run.summary_headline}
                </h2>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${statusConfig.pillClass}`}
                >
                  {statusConfig.badge}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#6e6e73]">
                Contract: <strong>{run.contract_name}</strong> (v{run.contract_version}) • Dataset:{" "}
                <strong>{run.filename}</strong> (v{run.dataset_version})
              </p>
            </div>
          </div>

          {run.linked_recipe_available && run.overall_status !== "passed" && (
            <Link
              href={`/quality?datasetId=${encodeURIComponent(run.dataset_id)}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-[#0077ed]"
            >
              <Wrench className="size-3.5" aria-hidden="true" />
              <span>Fix in Clean My Data</span>
            </Link>
          )}
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs text-[#6e6e73]">Passed Rules</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">
              {run.passed_rules_count}/{run.total_rules_count}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs text-[#6e6e73]">Failed Rules</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-rose-700">
              {run.failed_rules_count}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs text-[#6e6e73]">Warnings</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-amber-700">
              {run.warning_rules_count}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs text-[#6e6e73]">Rows Checked</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
              {run.row_count.toLocaleString()}
            </dd>
          </div>
        </dl>

        {run.important_issues.length > 0 && (
          <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-800">
              Important Issues Detected
            </h3>
            <ul className="mt-2 space-y-1 text-xs text-rose-900">
              {run.important_issues.map((issue, idx) => (
                <li key={idx}>• {issue}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Rule-by-Rule Results & Exact Flagged Row Numbers */}
      <section
        aria-labelledby="rule-results-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
      >
        <h3 id="rule-results-heading" className="text-base font-semibold text-[#1d1d1f]">
          Validation Rules ({run.rule_results.length})
        </h3>
        <ul className="mt-4 space-y-3">
          {run.rule_results.map((res) => {
            const isExpanded = Boolean(expandedRuleIds[res.rule_id]);
            return (
              <li
                key={res.rule_id}
                className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          res.passed
                            ? "bg-emerald-50 text-emerald-700"
                            : res.severity === "warning"
                            ? "bg-amber-50 text-amber-800"
                            : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {res.passed ? "Pass" : res.severity === "warning" ? "Warn" : "Fail"}
                      </span>
                      <span className="text-sm font-semibold text-[#1d1d1f]">{res.rule_name}</span>
                      {res.column && (
                        <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#0071e3]">
                          {res.column}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[#424245]">{res.details}</p>
                    <p className="mt-1 text-[11px] text-[#6e6e73]">
                      Expected: <strong>{res.expected_condition}</strong> • Actual:{" "}
                      <strong>{res.actual_result}</strong> • Affected rows:{" "}
                      <strong>{res.affected_row_count.toLocaleString()}</strong>
                    </p>
                  </div>

                  {res.flagged_row_numbers.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleRows(res.rule_id)}
                      className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1 text-[11px] font-medium text-[#1d1d1f]"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="size-3" aria-hidden="true" />
                          <span>Hide Rows</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="size-3" aria-hidden="true" />
                          <span>
                            View {res.flagged_row_numbers.length} Flagged Row(s)
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {isExpanded && res.flagged_row_numbers.length > 0 && (
                  <div className="mt-3 rounded-xl border border-black/8 bg-white p-3 font-mono text-[11px] text-[#1d1d1f]">
                    Affected CSV row numbers: {res.flagged_row_numbers.map((n) => `#${n}`).join(", ")}
                    {res.flagged_rows_truncated && " (showing first 200 affected rows)"}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* Schema Drift Detection */}
      <section
        aria-labelledby="schema-drift-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
      >
        <div className="flex items-center gap-2.5">
          <GitCompareArrows className="size-4 text-[#0071e3]" aria-hidden="true" />
          <h3 id="schema-drift-heading" className="text-base font-semibold text-[#1d1d1f]">
            Schema Changes &amp; Drift Detection
          </h3>
        </div>
        <p className="mt-1 text-xs text-[#6e6e73]">{run.schema_drift.summary}</p>

        {run.schema_drift.has_drift && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {run.schema_drift.added_columns.length > 0 && (
              <div className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4 text-xs">
                <p className="font-semibold text-[#1d1d1f]">Added Columns</p>
                <p className="mt-1 font-mono text-[#0071e3]">
                  {run.schema_drift.added_columns.join(", ")}
                </p>
              </div>
            )}
            {run.schema_drift.removed_columns.length > 0 && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 text-xs">
                <p className="font-semibold text-rose-800">Removed Columns</p>
                <p className="mt-1 font-mono text-rose-900">
                  {run.schema_drift.removed_columns.join(", ")}
                </p>
              </div>
            )}
            {run.schema_drift.type_changes.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-xs">
                <p className="font-semibold text-amber-900">Changed Data Types</p>
                <ul className="mt-1 space-y-1 text-amber-950">
                  {run.schema_drift.type_changes.map((tc) => (
                    <li key={tc.column}>
                      <strong>{tc.column}</strong>: {tc.previous_type} → {tc.current_type}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {run.schema_drift.missing_rate_increases.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-xs">
                <p className="font-semibold text-amber-900">Unexpected Missing-Value Increases</p>
                <ul className="mt-1 space-y-1 text-amber-950">
                  {run.schema_drift.missing_rate_increases.map((mi) => (
                    <li key={mi.column}>
                      <strong>{mi.column}</strong>: {mi.previous_missing_pct}% →{" "}
                      {mi.current_missing_pct}% (+{mi.delta_pct}%)
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {run.schema_drift.potential_renames.length > 0 && (
              <div className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4 text-xs sm:col-span-2">
                <p className="font-semibold text-[#1d1d1f]">
                  Potential Renamed Columns (Candidate Only — Review Needed)
                </p>
                <ul className="mt-2 space-y-1.5 text-[#424245]">
                  {run.schema_drift.potential_renames.map((cand) => (
                    <li key={`${cand.old_column}-${cand.new_column}`}>
                      <code>{cand.old_column}</code> → <code>{cand.new_column}</code>:{" "}
                      {cand.evidence_note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Regression Monitoring vs Previous Run */}
      <section
        aria-labelledby="regression-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
      >
        <div className="flex items-center gap-2.5">
          <Activity className="size-4 text-[#0071e3]" aria-hidden="true" />
          <h3 id="regression-heading" className="text-base font-semibold text-[#1d1d1f]">
            Comparison with Previous Run
          </h3>
        </div>
        <p className="mt-1 text-xs text-[#6e6e73]">{run.regression.summary}</p>

        {run.regression.has_previous_run && (
          <div className="mt-4 space-y-4">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl bg-[#fbfbfd] p-4 text-xs">
                <dt className="text-[#6e6e73]">Row Count Change</dt>
                <dd className="mt-1 text-base font-semibold text-[#1d1d1f]">
                  {run.regression.row_count_before} → {run.regression.row_count_after} (
                  {(run.regression.row_count_delta ?? 0) >= 0 ? "+" : ""}
                  {run.regression.row_count_delta})
                </dd>
              </div>
              <div className="rounded-2xl bg-[#fbfbfd] p-4 text-xs">
                <dt className="text-[#6e6e73]">Missing Values Change</dt>
                <dd className="mt-1 text-base font-semibold text-[#1d1d1f]">
                  {run.regression.missing_pct_before}% → {run.regression.missing_pct_after}% (
                  {(run.regression.missing_pct_delta ?? 0) >= 0 ? "+" : ""}
                  {run.regression.missing_pct_delta}%)
                </dd>
              </div>
              <div className="rounded-2xl bg-[#fbfbfd] p-4 text-xs">
                <dt className="text-[#6e6e73]">Duplicate Rows Change</dt>
                <dd className="mt-1 text-base font-semibold text-[#1d1d1f]">
                  {run.regression.duplicate_count_before} → {run.regression.duplicate_count_after} (
                  {(run.regression.duplicate_count_delta ?? 0) >= 0 ? "+" : ""}
                  {run.regression.duplicate_count_delta})
                </dd>
              </div>
            </dl>

            {run.regression.kpi_changes.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[#6e6e73]">
                  Monitored KPI Changes
                </h4>
                <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                  {run.regression.kpi_changes.map((kpi) => (
                    <div
                      key={kpi.column}
                      className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-3.5 text-xs"
                    >
                      <p className="font-semibold text-[#1d1d1f]">{kpi.column}</p>
                      <p className="mt-1 text-[#424245]">{kpi.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {run.regression.numeric_distribution_changes.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[#6e6e73]">
                  Distribution Shift vs Data Error Check
                </h4>
                <ul className="mt-2 space-y-2">
                  {run.regression.numeric_distribution_changes.map((d) => (
                    <li
                      key={d.column}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/8 bg-[#fbfbfd] px-4 py-3 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#1d1d1f]">{d.column}</span>
                        <p className="mt-0.5 text-[#424245]">{d.explanation}</p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          d.change_kind === "potential_data_error"
                            ? "bg-rose-50 text-rose-700"
                            : d.change_kind === "statistical_shift"
                            ? "bg-amber-50 text-amber-800"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {d.change_kind.replace(/_/g, " ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
