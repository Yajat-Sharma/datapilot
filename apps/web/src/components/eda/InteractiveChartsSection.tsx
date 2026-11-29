"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CategoricalEdaSummary, GroupByResult, NumericEdaSummary } from "@/types/eda";

interface InteractiveChartsSectionProps {
  numericAnalysis: NumericEdaSummary[];
  categoricalAnalysis?: CategoricalEdaSummary[];
  groupbySummaries: GroupByResult[];
}

function isLikelyIdentifierNumeric(col: NumericEdaSummary): boolean {
  const lower = col.column.toLowerCase();
  const matchesIdName = /(^id$|_id$|^code$|_code$|^index$)/.test(lower);
  return matchesIdName && col.count > 10 && col.unique_count === col.count;
}

function describeNumericDistribution(col: NumericEdaSummary): string {
  const shape = col.distribution.shape;
  if (shape === "approximately_symmetric") {
    return `Balanced spread around the typical value (${col.median ?? "—"}), meaning high and low values occur evenly.`;
  }
  if (shape === "moderately_skewed" || shape === "highly_skewed") {
    const tail =
      col.distribution.direction === "right"
        ? "a few unusually high values pull the average above the middle"
        : "a few unusually low values pull the average below the middle";
    return `Skewed distribution: most rows sit together while ${tail}.`;
  }
  return `Shows observed frequency ranges across ${col.count.toLocaleString()} valid values.`;
}

function describeCategoryDistribution(col: CategoricalEdaSummary): string {
  if (!col.mode) {
    return `${col.unique_count} unique categories observed across ${col.count.toLocaleString()} non-missing entries.`;
  }
  return `'${col.mode}' is the most common value at ${col.mode_percentage}% (${col.mode_count.toLocaleString()} rows) across ${col.unique_count} distinct categories.`;
}

function describeGroupComparison(groupBy: GroupByResult): string {
  if (groupBy.groups.length < 2) {
    return `Average ${groupBy.metric_column} grouped by ${groupBy.group_column}.`;
  }
  const sorted = [...groupBy.groups].sort((a, b) => (b.mean ?? -Infinity) - (a.mean ?? -Infinity));
  const highest = sorted[0];
  const lowest = sorted[sorted.length - 1];
  return `'${highest.group_value}' averages ${highest.mean ?? "—"} compared to ${lowest.mean ?? "—"} for '${lowest.group_value}'. Observed difference only — does not prove causation.`;
}

export function InteractiveChartsSection({
  numericAnalysis,
  categoricalAnalysis = [],
  groupbySummaries,
}: InteractiveChartsSectionProps) {
  const plottableNumerics = numericAnalysis.filter(
    (col) =>
      col.distribution.shape !== "constant" &&
      col.distribution.shape !== "insufficient_data" &&
      col.distribution.bins.length > 0 &&
      !isLikelyIdentifierNumeric(col)
  );
  const skippedNumericNames = numericAnalysis
    .filter((col) => !plottableNumerics.some((p) => p.column === col.column))
    .map((col) => col.column);

  const plottableCategories = categoricalAnalysis.filter(
    (col) =>
      col.cardinality_level !== "identifier_like" &&
      col.cardinality_level !== "constant" &&
      col.cardinality_level !== "empty" &&
      col.frequencies.length >= 2
  );
  const skippedCatNames = categoricalAnalysis
    .filter((col) => !plottableCategories.some((p) => p.column === col.column))
    .map((col) => col.column);

  const [selectedNumCol, setSelectedNumCol] = useState<string>(plottableNumerics[0]?.column ?? "");
  const [selectedCatCol, setSelectedCatCol] = useState<string>(plottableCategories[0]?.column ?? "");
  const [selectedGroupIdx, setSelectedGroupIdx] = useState<number>(0);

  const activeNumeric =
    plottableNumerics.find((n) => n.column === selectedNumCol) ?? plottableNumerics[0] ?? null;
  const activeCategory =
    plottableCategories.find((c) => c.column === selectedCatCol) ?? plottableCategories[0] ?? null;
  const activeGroupBy = groupbySummaries[selectedGroupIdx] ?? groupbySummaries[0] ?? null;

  const skippedAll = [...skippedNumericNames, ...skippedCatNames];

  if (!activeNumeric && !activeCategory && !activeGroupBy) {
    return (
      <section
        aria-labelledby="visualizations-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
      >
        <h2 id="visualizations-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Smart Visualizations
        </h2>
        <p className="mt-2 text-sm text-[#6e6e73]">
          No suitable charts were generated because the available columns are either constant,
          unique identifiers, or have too few observations to plot meaningfully.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="visualizations-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="visualizations-heading" className="text-lg font-semibold text-[#1d1d1f]">
            Smart Visualizations
          </h2>
          <p className="mt-1 text-sm text-[#6e6e73]">
            Chart types selected automatically from verified column types—omitting constant or
            identifier columns that produce misleading visuals.
          </p>
        </div>

        {skippedAll.length > 0 && (
          <p className="rounded-full bg-[#f5f5f7] px-3 py-1 text-[11px] font-medium text-[#6e6e73]">
            Skipped {skippedAll.length} ID/constant column(s): {skippedAll.slice(0, 3).join(", ")}
            {skippedAll.length > 3 ? "…" : ""}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {activeNumeric && (
          <div className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1d1d1f]">
                  Value Distribution (Histogram)
                </h3>
                <p className="text-[11px] text-[#6e6e73]">Row counts grouped across value ranges</p>
              </div>
              <select
                aria-label="Select numeric column for distribution chart"
                value={activeNumeric.column}
                onChange={(e) => setSelectedNumCol(e.target.value)}
                className="rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {plottableNumerics.map((col) => (
                  <option key={col.column} value={col.column}>
                    {col.column}
                  </option>
                ))}
              </select>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height={240} minWidth={220}>
                <BarChart
                  data={activeNumeric.distribution.bins}
                  margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#6e6e73" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#6e6e73" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: "12px",
                      border: "1px solid rgba(0,0,0,0.08)",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Rows" fill="#0071e3" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#424245]">
              {describeNumericDistribution(activeNumeric)}
            </p>
          </div>
        )}

        {activeCategory && (
          <div className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1d1d1f]">
                  Category Share (Frequency Bar Chart)
                </h3>
                <p className="text-[11px] text-[#6e6e73]">Top recurring categories by record count</p>
              </div>
              <select
                aria-label="Select categorical column for frequency chart"
                value={activeCategory.column}
                onChange={(e) => setSelectedCatCol(e.target.value)}
                className="rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {plottableCategories.map((col) => (
                  <option key={col.column} value={col.column}>
                    {col.column}
                  </option>
                ))}
              </select>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height={240} minWidth={220}>
                <BarChart
                  data={activeCategory.frequencies.slice(0, 8)}
                  margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                  <XAxis dataKey="value" tick={{ fontSize: 11, fill: "#6e6e73" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#6e6e73" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: "12px",
                      border: "1px solid rgba(0,0,0,0.08)",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Records" fill="#0f766e" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#424245]">
              {describeCategoryDistribution(activeCategory)}
            </p>
          </div>
        )}

        {activeGroupBy && (
          <div className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5 lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#1d1d1f]">
                  Group Mean Comparison ({activeGroupBy.metric_column} by {activeGroupBy.group_column})
                </h3>
                <p className="text-[11px] text-[#6e6e73]">
                  Compares average metric values across categories
                </p>
              </div>
              <select
                aria-label="Select GroupBy comparison"
                value={selectedGroupIdx}
                onChange={(e) => setSelectedGroupIdx(Number(e.target.value))}
                className="rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {groupbySummaries.map((gb, idx) => (
                  <option key={`${gb.group_column}-${gb.metric_column}`} value={idx}>
                    {gb.metric_column} by {gb.group_column}
                  </option>
                ))}
              </select>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height={240} minWidth={220}>
                <BarChart
                  data={activeGroupBy.groups}
                  margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                  <XAxis dataKey="group_value" tick={{ fontSize: 11, fill: "#6e6e73" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#6e6e73" }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: "12px",
                      border: "1px solid rgba(0,0,0,0.08)",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="mean" name="Mean" fill="#1d1d1f" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#424245]">
              {describeGroupComparison(activeGroupBy)}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
