"use client";

import { useState } from "react";
import { GitCompare, Info } from "lucide-react";
import { ApiError, fetchDatasetGroupBy, type EdaSource } from "@/lib/api";
import type {
  CategoricalEdaSummary,
  GroupByResult,
  NumericEdaSummary,
  RelationshipAnalysis,
} from "@/types/eda";

interface RelationshipsSectionProps {
  datasetId: string;
  version: EdaSource;
  numericColumns: NumericEdaSummary[];
  categoricalColumns: CategoricalEdaSummary[];
  relationships: RelationshipAnalysis;
}

export function RelationshipsSection({
  datasetId,
  version,
  numericColumns,
  categoricalColumns,
  relationships,
}: RelationshipsSectionProps) {
  const defaultGroup = categoricalColumns[0]?.column ?? "";
  const defaultMetric = numericColumns[0]?.column ?? "";

  const [groupCol, setGroupCol] = useState<string>(defaultGroup);
  const [metricCol, setMetricCol] = useState<string>(defaultMetric);
  const [customGroupBy, setCustomGroupBy] = useState<GroupByResult | null>(null);
  const [isLoadingGroupBy, setIsLoadingGroupBy] = useState<boolean>(false);
  const [groupByError, setGroupByError] = useState<string | null>(null);

  const effectiveGroup = categoricalColumns.some((c) => c.column === groupCol)
    ? groupCol
    : defaultGroup;
  const effectiveMetric = numericColumns.some((n) => n.column === metricCol)
    ? metricCol
    : defaultMetric;

  const activeGroupBy = customGroupBy ?? relationships.groupby_summaries[0] ?? null;

  const handleComputeGroupBy = async () => {
    if (!effectiveGroup || !effectiveMetric) return;
    setIsLoadingGroupBy(true);
    setGroupByError(null);
    try {
      const result = await fetchDatasetGroupBy(datasetId, effectiveGroup, effectiveMetric, version);
      setCustomGroupBy(result);
    } catch (error) {
      setGroupByError(
        error instanceof ApiError ? error.message : "Failed to compute GroupBy aggregation."
      );
    } finally {
      setIsLoadingGroupBy(false);
    }
  };

  return (
    <section
      aria-labelledby="relationships-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#0071e3]"
        >
          <GitCompare className="size-4" />
        </span>
        <div>
          <h2 id="relationships-heading" className="text-lg font-semibold text-[#1d1d1f]">
            Relationship Analysis &amp; GroupBy Aggregations
          </h2>
          <p className="text-sm text-[#6e6e73]">
            Compare numeric metrics across categorical groups and inspect categorical associations.
          </p>
        </div>
      </div>

      {categoricalColumns.length > 0 && numericColumns.length > 0 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-black/6 bg-[#fbfbfd] p-4 sm:grid-cols-3">
            <div>
              <label htmlFor="eda-group-col" className="block text-xs font-medium text-[#6e6e73]">
                Group By Column
              </label>
              <select
                id="eda-group-col"
                value={effectiveGroup}
                onChange={(e) => setGroupCol(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
              >
                {categoricalColumns.map((col) => (
                  <option key={col.column} value={col.column}>
                    {col.column} ({col.unique_count} unique)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="eda-metric-col" className="block text-xs font-medium text-[#6e6e73]">
                Numeric Metric
              </label>
              <select
                id="eda-metric-col"
                value={effectiveMetric}
                onChange={(e) => setMetricCol(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
              >
                {numericColumns.map((col) => (
                  <option key={col.column} value={col.column}>
                    {col.column}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                disabled={isLoadingGroupBy}
                onClick={handleComputeGroupBy}
                className="w-full rounded-xl bg-[#0071e3] px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#0077ed] disabled:opacity-50"
              >
                {isLoadingGroupBy ? "Computing..." : "Run GroupBy"}
              </button>
            </div>
          </div>

          {groupByError && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {groupByError}
            </p>
          )}

          {activeGroupBy && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <h3 className="font-semibold text-[#1d1d1f]">
                  {activeGroupBy.metric_column} grouped by {activeGroupBy.group_column}
                </h3>
                <span className="text-[#6e6e73]">{activeGroupBy.note}</span>
              </div>

              <div tabIndex={0} role="region" aria-label="GroupBy aggregation table" className="table-wrapper">
                <table className="csv-preview-table">
                  <thead>
                    <tr>
                      <th scope="col">Group</th>
                      <th scope="col">Count</th>
                      <th scope="col">Mean</th>
                      <th scope="col">Median</th>
                      <th scope="col">Std Dev</th>
                      <th scope="col">Min</th>
                      <th scope="col">Max</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeGroupBy.groups.map((row) => (
                      <tr key={row.group_value}>
                        <th scope="row">{row.group_value}</th>
                        <td data-label="Count" className="tabular-nums">{row.count}</td>
                        <td data-label="Mean" className="tabular-nums">{row.mean ?? "—"}</td>
                        <td data-label="Median" className="tabular-nums">{row.median ?? "—"}</td>
                        <td data-label="Std Dev" className="tabular-nums">{row.std ?? "—"}</td>
                        <td data-label="Min" className="tabular-nums">{row.min ?? "—"}</td>
                        <td data-label="Max" className="tabular-nums">{row.max ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-5 text-xs text-[#6e6e73]">
          GroupBy aggregations require at least one categorical column and one numeric column.
        </p>
      )}

      {relationships.categorical_comparisons.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-[#1d1d1f]">Categorical Comparisons</h3>
          <ul className="space-y-2">
            {relationships.categorical_comparisons.map((comp) => (
              <li
                key={`${comp.column_a}-${comp.column_b}`}
                className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#1d1d1f]">
                  <span className="font-mono">
                    {comp.column_a} vs {comp.column_b}
                  </span>
                  <span className="tabular-nums text-[#6e6e73]">
                    n={comp.sample_size}
                    {comp.chi2_statistic !== null && ` · χ²=${comp.chi2_statistic}`}
                    {comp.p_value !== null && ` · p=${comp.p_value}`}
                  </span>
                </div>
                <p className="mt-1 text-[#6e6e73]">{comp.association_note}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-start gap-2.5 rounded-2xl bg-[#f5f5f7] px-4 py-3 text-xs text-[#6e6e73]">
        <Info className="mt-0.5 size-4 shrink-0 text-[#0071e3]" aria-hidden="true" />
        <p>{relationships.methodology_note}</p>
      </div>
    </section>
  );
}
