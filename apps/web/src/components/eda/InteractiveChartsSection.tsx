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
import type { GroupByResult, NumericEdaSummary } from "@/types/eda";

interface InteractiveChartsSectionProps {
  numericAnalysis: NumericEdaSummary[];
  groupbySummaries: GroupByResult[];
}

export function InteractiveChartsSection({
  numericAnalysis,
  groupbySummaries,
}: InteractiveChartsSectionProps) {
  const [selectedNumCol, setSelectedNumCol] = useState<string>(numericAnalysis[0]?.column ?? "");
  const [selectedGroupIdx, setSelectedGroupIdx] = useState<number>(0);

  const activeNumeric =
    numericAnalysis.find((n) => n.column === selectedNumCol) ?? numericAnalysis[0] ?? null;
  const activeGroupBy = groupbySummaries[selectedGroupIdx] ?? groupbySummaries[0] ?? null;

  if (!activeNumeric && !activeGroupBy) {
    return null;
  }

  return (
    <section
      aria-labelledby="visualizations-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div>
        <h2 id="visualizations-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Interactive Visualizations
        </h2>
        <p className="mt-1 text-sm text-[#6e6e73]">
          Visual distributions and group comparisons rendered directly from backend calculations.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {activeNumeric && (
          <div className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1d1d1f]">Value Distribution</h3>
              <select
                aria-label="Select numeric column for distribution chart"
                value={activeNumeric.column}
                onChange={(e) => setSelectedNumCol(e.target.value)}
                className="rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {numericAnalysis.map((col) => (
                  <option key={col.column} value={col.column}>
                    {col.column}
                  </option>
                ))}
              </select>
            </div>

            {activeNumeric.distribution.bins.length > 0 ? (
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
            ) : (
              <p className="py-12 text-center text-xs text-[#86868b]">
                Insufficient observations to plot distribution bins.
              </p>
            )}
          </div>
        )}

        {activeGroupBy && (
          <div className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1d1d1f]">Group Mean Comparison</h3>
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
          </div>
        )}
      </div>
    </section>
  );
}
