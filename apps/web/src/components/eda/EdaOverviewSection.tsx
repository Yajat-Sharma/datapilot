import { AlertTriangle, BarChart3, Columns3, Copy, Layers, Rows3 } from "lucide-react";
import type { EdaOverview } from "@/types/eda";

interface EdaOverviewSectionProps {
  overview: EdaOverview;
  selectedVersion: number | null;
  onVersionChange: (version: number) => void;
}

export function EdaOverviewSection({
  overview,
  selectedVersion,
  onVersionChange,
}: EdaOverviewSectionProps) {
  return (
    <section
      aria-labelledby="eda-overview-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#0071e3]">
            Dataset Overview
          </p>
          <h2 id="eda-overview-heading" className="mt-1 text-lg font-semibold text-[#1d1d1f]">
            {overview.filename} · v{overview.version} ({overview.version_label})
          </h2>
        </div>

        {overview.available_versions.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="eda-version-select" className="text-xs font-medium text-[#6e6e73]">
              Analyzed Version
            </label>
            <select
              id="eda-version-select"
              value={selectedVersion ?? overview.version}
              onChange={(e) => onVersionChange(Number(e.target.value))}
              className="rounded-xl border border-black/10 bg-[#fbfbfd] px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
            >
              {overview.available_versions.map((snap) => (
                <option key={snap.version} value={snap.version}>
                  v{snap.version} — {snap.label} ({snap.row_count} rows)
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Rows3 className="size-3.5" aria-hidden="true" />
            <span>Rows</span>
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {overview.row_count.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Columns3 className="size-3.5" aria-hidden="true" />
            <span>Columns</span>
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {overview.column_count}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <BarChart3 className="size-3.5" aria-hidden="true" />
            <span>Numeric / Cat</span>
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {overview.numeric_column_count} / {overview.categorical_column_count}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Layers className="size-3.5" aria-hidden="true" />
            <span>Missing Cells</span>
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {overview.missing_cell_count}{" "}
            <span className="text-xs font-normal text-[#6e6e73]">
              ({overview.missing_percentage}%)
            </span>
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Copy className="size-3.5" aria-hidden="true" />
            <span>Duplicate Rows</span>
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {overview.duplicate_row_count}
          </dd>
        </div>
      </dl>

      {overview.warnings.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>Sample &amp; Scope Notes</span>
          </div>
          <ul className="mt-1.5 space-y-1 pl-6 list-disc">
            {overview.warnings.map((warning, idx) => (
              <li key={idx}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
