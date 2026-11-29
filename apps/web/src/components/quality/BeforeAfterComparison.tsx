import { useState } from "react";
import { ArrowRight, CheckCircle2, Eye } from "lucide-react";
import type { CleaningResponse } from "@/types/quality";
import type { CellValue } from "@/types/upload";

interface BeforeAfterComparisonProps {
  comparison: CleaningResponse;
}

function renderCell(val: CellValue) {
  if (val === null || val === undefined || val === "") {
    return <span className="italic text-[#86868b]">null</span>;
  }
  if (typeof val === "boolean") {
    return <span className="font-mono text-xs">{val ? "true" : "false"}</span>;
  }
  return String(val);
}

export function BeforeAfterComparison({ comparison }: BeforeAfterComparisonProps) {
  const [viewMode, setViewMode] = useState<"after" | "before">("after");
  const { diff } = comparison;

  const activeColumns = viewMode === "after" ? comparison.after_columns : comparison.before_columns;
  const activeRows =
    viewMode === "after" ? comparison.after_preview_rows : comparison.before_preview_rows;

  const deltaPrefix = diff.quality_score_delta > 0 ? "+" : "";

  return (
    <section
      aria-labelledby="comparison-heading"
      className="space-y-5 rounded-3xl border border-[#0071e3]/25 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {comparison.is_preview ? (
            <Eye className="size-5 text-[#0071e3]" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-5 text-emerald-600" aria-hidden="true" />
          )}
          <div>
            <h2 id="comparison-heading" className="text-lg font-semibold text-[#1d1d1f]">
              {comparison.is_preview
                ? "Dry-Run Preview: Before vs After"
                : `Applied Snapshot (v${comparison.current_version})`}
            </h2>
            <p className="text-xs text-[#6e6e73]">
              {comparison.is_preview
                ? "Original and active dataset snapshots have NOT been modified yet."
                : "Changes committed as a reversible snapshot."}
            </p>
          </div>
        </div>

        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            comparison.is_preview
              ? "bg-blue-50 text-[#0071e3]"
              : "bg-emerald-50 text-emerald-700"
          }`}
        >
          {comparison.is_preview ? "Preview Only" : "Committed"}
        </span>
      </div>

      {/* Exact Change Metrics */}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="text-xs font-medium text-[#6e6e73]">Cells Changed</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
            {diff.cells_changed.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="text-xs font-medium text-[#6e6e73]">Rows Removed</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
            {diff.rows_removed.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="text-xs font-medium text-[#6e6e73]">Columns Removed</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
            {diff.columns_removed.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="text-xs font-medium text-[#6e6e73]">Quality Score</dt>
          <dd className="mt-1 flex items-center gap-1.5 text-lg font-semibold tabular-nums text-[#1d1d1f]">
            <span>{diff.quality_score_before}</span>
            <ArrowRight className="size-4 text-[#6e6e73]" aria-hidden="true" />
            <span>{diff.quality_score_after}</span>
            <span className="text-xs font-medium text-[#0071e3]">
              ({deltaPrefix}
              {diff.quality_score_delta})
            </span>
          </dd>
        </div>
      </dl>

      {/* Before / After Metric Summary & Operations */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-[#fbfbfd] p-4 text-xs">
          <h3 className="font-semibold text-[#1d1d1f]">Metric Comparison</h3>
          <dl className="mt-2.5 space-y-1.5 text-[#6e6e73]">
            <div className="flex justify-between">
              <dt>Rows</dt>
              <dd className="font-mono text-[#1d1d1f]">
                {diff.rows_before} → {diff.rows_after}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Missing cells</dt>
              <dd className="font-mono text-[#1d1d1f]">
                {diff.missing_cells_before} → {diff.missing_cells_after}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Duplicate rows</dt>
              <dd className="font-mono text-[#1d1d1f]">
                {diff.duplicate_rows_before} → {diff.duplicate_rows_after}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl bg-[#fbfbfd] p-4 text-xs">
          <h3 className="font-semibold text-[#1d1d1f]">Operation Breakdown</h3>
          <ul className="mt-2.5 space-y-1 text-[#6e6e73]">
            {diff.operations_applied.map((op, i) => (
              <li key={i}>• {op.description}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Statistical Distortion / Distribution Drift Guard */}
      {diff.column_drift && diff.column_drift.length > 0 && (
        <div
          aria-label="Statistical Distortion Guard"
          className="mt-4 rounded-2xl border border-black/8 bg-[#fbfbfd] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#1d1d1f]">
                Statistical Distortion Guard
              </h3>
              <p className="text-[11px] text-[#6e6e73]">
                Measures how numeric imputation or type conversion shifts column mean, median, and spread.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {diff.column_drift.map((drift) => {
              const badgeClass =
                drift.distortion_level === "high"
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : drift.distortion_level === "moderate"
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-emerald-50 text-emerald-700 border-emerald-200";
              return (
                <div
                  key={drift.column}
                  className="rounded-xl border border-black/6 bg-white p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-[#1d1d1f]">
                      {drift.column}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}
                    >
                      {drift.distortion_level} drift
                    </span>
                  </div>
                  <dl className="mt-2 space-y-1 text-[11px] text-[#6e6e73]">
                    <div className="flex justify-between gap-2">
                      <dt>Mean</dt>
                      <dd className="font-medium text-[#1d1d1f]">
                        {drift.mean_before ?? "—"} → {drift.mean_after ?? "—"}
                        {drift.mean_shift_pct !== null && (
                          <span className="ml-1 text-[#6e6e73]">
                            ({drift.mean_shift_pct > 0 ? "+" : ""}
                            {drift.mean_shift_pct}%)
                          </span>
                        )}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Median</dt>
                      <dd className="font-medium text-[#1d1d1f]">
                        {drift.median_before ?? "—"} → {drift.median_after ?? "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Std shift</dt>
                      <dd className="font-medium text-[#1d1d1f]">
                        {drift.std_shift_pct !== null
                          ? `${drift.std_shift_pct > 0 ? "+" : ""}${drift.std_shift_pct}%`
                          : "—"}
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Before vs After Table Toggle */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#1d1d1f]">Row Preview Comparison</h3>
          <div className="inline-flex rounded-full border border-black/10 bg-[#f5f5f7] p-0.5 text-xs">
            <button
              type="button"
              aria-pressed={viewMode === "before"}
              onClick={() => setViewMode("before")}
              className={`rounded-full px-3.5 py-1 font-medium transition ${
                viewMode === "before" ? "bg-white text-[#1d1d1f] shadow-2xs" : "text-[#6e6e73]"
              }`}
            >
              Before ({comparison.before_preview_rows.length} rows)
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "after"}
              onClick={() => setViewMode("after")}
              className={`rounded-full px-3.5 py-1 font-medium transition ${
                viewMode === "after" ? "bg-white text-[#1d1d1f] shadow-2xs" : "text-[#6e6e73]"
              }`}
            >
              After ({comparison.after_preview_rows.length} rows)
            </button>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="comparison-table-caption"
          className="table-wrapper"
        >
          <table className="csv-preview-table">
            <caption id="comparison-table-caption" className="visually-hidden">
              {viewMode === "after" ? "After cleaning" : "Before cleaning"} row preview for{" "}
              {comparison.filename}
            </caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                {activeColumns.map((col) => (
                  <th key={col} scope="col">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  <th scope="row">Row {rIdx + 1}</th>
                  {activeColumns.map((col) => (
                    <td key={col} data-label={col}>
                      {renderCell(row[col])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
