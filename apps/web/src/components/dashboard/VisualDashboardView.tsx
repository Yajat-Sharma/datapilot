"use client";

import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Lightbulb, PieChart as PieChartIcon, Sparkles, TrendingUp } from "lucide-react";
import type {
  CategoricalEdaSummary,
  CorrelationPair,
  EdaReportResponse,
  GroupByResult,
  NumericEdaSummary,
} from "@/types/eda";

interface VisualDashboardViewProps {
  report: EdaReportResponse;
  selectedVersion: number;
  onVersionChange: (version: number) => void;
}

const CHART_PALETTE = [
  "#0071e3",
  "#34c759",
  "#ff9f0a",
  "#5e5ce6",
  "#ff375f",
  "#30b0c7",
  "#af52de",
  "#8e8e93",
];

function isLikelyIdentifierNumeric(col: NumericEdaSummary): boolean {
  const lower = col.column.toLowerCase();
  const matchesIdName = /(^id$|_id$|^code$|_code$|^index$)/.test(lower);
  return matchesIdName && col.count > 10 && col.unique_count === col.count;
}

function formatCompact(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: Math.abs(value) < 10 ? 2 : 1,
  }).format(value);
}

function describeRelationshipPlain(pair: CorrelationPair): string {
  const dir =
    pair.direction === "positive"
      ? "move up together"
      : pair.direction === "negative"
        ? "move in opposite directions"
        : "show no clear link";
  return `${pair.strength.charAt(0).toUpperCase() + pair.strength.slice(1)} link — they tend to ${dir}`;
}

export function VisualDashboardView({
  report,
  selectedVersion,
  onVersionChange,
}: VisualDashboardViewProps) {
  const { overview, executive_summary: exec, numeric_analysis, categorical_analysis, relationships, correlations } =
    report;

  const plottableNumerics = numeric_analysis.filter(
    (col) =>
      col.distribution.shape !== "constant" &&
      col.distribution.shape !== "insufficient_data" &&
      col.distribution.bins.length > 0 &&
      !isLikelyIdentifierNumeric(col)
  );

  const plottableCategories = categorical_analysis.filter(
    (col) =>
      col.cardinality_level !== "identifier_like" &&
      col.cardinality_level !== "constant" &&
      col.cardinality_level !== "empty" &&
      col.frequencies.length >= 2
  );

  const [showAllNumericCharts, setShowAllNumericCharts] = useState(false);
  const [showAllCategoryCharts, setShowAllCategoryCharts] = useState(false);

  const visibleNumerics = showAllNumericCharts ? plottableNumerics : plottableNumerics.slice(0, 4);
  const visibleCategories = showAllCategoryCharts
    ? plottableCategories
    : plottableCategories.slice(0, 4);
  const visibleGroupBys: GroupByResult[] = relationships.groupby_summaries.slice(0, 4);
  const strongLinks = correlations.top_relationships
    .filter((p) => p.pearson_r !== null && p.strength !== "negligible" && p.strength !== "insufficient")
    .slice(0, 6);

  const completenessPct = Math.max(0, Math.round((100 - overview.missing_percentage) * 10) / 10);

  return (
    <div className="space-y-6">
      {/* Top KPI & Overview Strip */}
      <section
        aria-labelledby="dashboard-overview-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3]/10 px-3 py-1 text-xs font-semibold text-[#0071e3]">
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>{exec.domain_context.domain_label}</span>
            </span>
            <span className="rounded-full bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-medium text-[#6e6e73]">
              Visual Dashboard
            </span>
          </div>

          {overview.available_versions.length > 1 && (
            <div className="flex items-center gap-2">
              <label htmlFor="dash-version-select" className="text-xs font-medium text-[#6e6e73]">
                Version
              </label>
              <select
                id="dash-version-select"
                value={selectedVersion}
                onChange={(e) => onVersionChange(Number(e.target.value))}
                className="rounded-xl border border-black/10 bg-[#fbfbfd] px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {overview.available_versions.map((snap) => (
                  <option key={snap.version} value={snap.version}>
                    {snap.label} · v{snap.version} ({snap.row_count} rows)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <h2
          id="dashboard-overview-heading"
          className="mt-4 text-xl font-semibold tracking-tight text-[#1d1d1f] sm:text-2xl"
        >
          At a Glance
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[#424245]">
          {exec.dataset_overview}
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Total Rows</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
              {overview.row_count.toLocaleString()}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Columns</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
              {overview.column_count}
            </dd>
            <p className="mt-0.5 text-[11px] text-[#6e6e73]">
              {overview.numeric_column_count} numeric · {overview.categorical_column_count} category
            </p>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Completeness</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
              {completenessPct}%
            </dd>
            <p className="mt-0.5 text-[11px] text-[#6e6e73]">
              {overview.missing_cell_count.toLocaleString()} empty cells
            </p>
          </div>
          {exec.headline_metrics[0] ? (
            <div className="rounded-2xl bg-[#f0f7ff] p-4">
              <dt className="text-xs font-medium text-[#0071e3]">{exec.headline_metrics[0].label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
                {exec.headline_metrics[0].value_formatted}
              </dd>
              <p className="mt-0.5 truncate text-[11px] text-[#6e6e73]">
                {exec.headline_metrics[0].context}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#f5f5f7] p-4">
              <dt className="text-xs font-medium text-[#6e6e73]">Duplicate Rows</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-[#1d1d1f]">
                {overview.duplicate_row_count.toLocaleString()}
              </dd>
            </div>
          )}
        </dl>
      </section>

      {/* Key Insights */}
      {exec.key_findings.length > 0 && (
        <section
          aria-labelledby="dashboard-insights-heading"
          className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex size-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600"
            >
              <Lightbulb className="size-4" />
            </span>
            <div>
              <h2 id="dashboard-insights-heading" className="text-lg font-semibold text-[#1d1d1f]">
                Key Insights
              </h2>
              <p className="text-xs text-[#6e6e73]">
                The most important patterns spotted in your spreadsheet.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {exec.key_findings.slice(0, 6).map((finding) => (
              <div
                key={finding.id}
                className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-4"
              >
                <p className="text-sm font-semibold text-[#1d1d1f]">{finding.headline}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#424245]">
                  {finding.plain_explanation}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Numeric Distributions Dashboard Grid */}
      {visibleNumerics.length > 0 && (
        <section
          aria-labelledby="dashboard-numeric-heading"
          className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f0f7ff] text-[#0071e3]"
              >
                <BarChart3 className="size-4" />
              </span>
              <div>
                <h2 id="dashboard-numeric-heading" className="text-lg font-semibold text-[#1d1d1f]">
                  Number Spreads ({plottableNumerics.length})
                </h2>
                <p className="text-xs text-[#6e6e73]">
                  How values are distributed across your main numeric columns.
                </p>
              </div>
            </div>

            {plottableNumerics.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllNumericCharts((prev) => !prev)}
                className="rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
              >
                {showAllNumericCharts
                  ? "Show Top 4"
                  : `Show All ${plottableNumerics.length} Charts`}
              </button>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            {visibleNumerics.map((col, index) => {
              const color = CHART_PALETTE[index % CHART_PALETTE.length];
              return (
                <div
                  key={col.column}
                  className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#1d1d1f]">{col.column}</h3>
                    <span className="text-[11px] tabular-nums text-[#6e6e73]">
                      Avg {formatCompact(col.mean)} · Mid {formatCompact(col.median)} · Range{" "}
                      {formatCompact(col.min)}–{formatCompact(col.max)}
                    </span>
                  </div>

                  <div className="mt-3 h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={col.distribution.bins}
                        margin={{ top: 8, right: 8, left: -16, bottom: 18 }}
                      >
                        <defs>
                          <linearGradient id={`grad-${index}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={color} stopOpacity={0.3} />
                            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e5ea" />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 10, fill: "#6e6e73" }}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                          height={40}
                        />
                        <YAxis tick={{ fontSize: 10, fill: "#6e6e73" }} allowDecimals={false} />
                        <Tooltip
                          formatter={(value) => [`${value} rows`, "Count"]}
                          contentStyle={{ borderRadius: 12, fontSize: 12 }}
                        />
                        <Area
                          type="monotone"
                          dataKey="count"
                          stroke={color}
                          strokeWidth={2}
                          fill={`url(#grad-${index})`}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Category Breakdown Grid */}
      {visibleCategories.length > 0 && (
        <section
          aria-labelledby="dashboard-categories-heading"
          className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-flex size-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"
              >
                <PieChartIcon className="size-4" />
              </span>
              <div>
                <h2 id="dashboard-categories-heading" className="text-lg font-semibold text-[#1d1d1f]">
                  Category Breakdowns ({plottableCategories.length})
                </h2>
                <p className="text-xs text-[#6e6e73]">
                  Most frequent labels and share across your categorical columns.
                </p>
              </div>
            </div>

            {plottableCategories.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllCategoryCharts((prev) => !prev)}
                className="rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
              >
                {showAllCategoryCharts
                  ? "Show Top 4"
                  : `Show All ${plottableCategories.length} Charts`}
              </button>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            {visibleCategories.map((col: CategoricalEdaSummary) => {
              const topItems = col.frequencies.slice(0, 6);
              return (
                <div
                  key={col.column}
                  className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#1d1d1f]">{col.column}</h3>
                    <span className="text-[11px] text-[#6e6e73]">
                      {col.unique_count} unique · Top:{" "}
                      <strong className="font-medium text-[#1d1d1f]">{col.mode ?? "—"}</strong> (
                      {col.mode_percentage}%)
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-1 items-center gap-3 sm:grid-cols-5">
                    <div className="h-48 sm:col-span-2">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={topItems}
                            dataKey="count"
                            nameKey="value"
                            innerRadius={36}
                            outerRadius={66}
                            paddingAngle={2}
                          >
                            {topItems.map((entry, idx) => (
                              <Cell
                                key={`${entry.value}-${idx}`}
                                fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(val, _name, props) => [
                              `${val} rows (${props?.payload?.percentage ?? 0}%)`,
                              String(props?.payload?.value ?? ""),
                            ]}
                            contentStyle={{ borderRadius: 12, fontSize: 12 }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="h-48 sm:col-span-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={topItems}
                          layout="vertical"
                          margin={{ top: 4, right: 12, left: 4, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e5ea" />
                          <XAxis type="number" tick={{ fontSize: 10, fill: "#6e6e73" }} />
                          <YAxis
                            type="category"
                            dataKey="value"
                            width={84}
                            tick={{ fontSize: 10, fill: "#1d1d1f" }}
                          />
                          <Tooltip
                            formatter={(val) => [`${val} rows`, "Count"]}
                            contentStyle={{ borderRadius: 12, fontSize: 12 }}
                          />
                          <Bar dataKey="count" radius={[0, 6, 6, 0]}>
                            {topItems.map((entry, idx) => (
                              <Cell
                                key={`${entry.value}-bar-${idx}`}
                                fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Group Comparisons & Top Links */}
      {(visibleGroupBys.length > 0 || strongLinks.length > 0) && (
        <section
          aria-labelledby="dashboard-comparisons-heading"
          className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex size-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"
            >
              <TrendingUp className="size-4" />
            </span>
            <div>
              <h2 id="dashboard-comparisons-heading" className="text-lg font-semibold text-[#1d1d1f]">
                Group Comparisons &amp; Connections
              </h2>
              <p className="text-xs text-[#6e6e73]">
                How averages differ by category and which numbers move together.
              </p>
            </div>
          </div>

          {visibleGroupBys.length > 0 && (
            <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
              {visibleGroupBys.map((gb) => (
                <div
                  key={`${gb.group_column}-${gb.metric_column}`}
                  className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-4"
                >
                  <h3 className="text-sm font-semibold text-[#1d1d1f]">
                    Average {gb.metric_column} by {gb.group_column}
                  </h3>
                  <div className="mt-3 h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={gb.groups.slice(0, 8)}
                        margin={{ top: 8, right: 8, left: -12, bottom: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e5ea" />
                        <XAxis
                          dataKey="group_value"
                          tick={{ fontSize: 10, fill: "#6e6e73" }}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                          height={44}
                        />
                        <YAxis tick={{ fontSize: 10, fill: "#6e6e73" }} />
                        <Tooltip
                          formatter={(val) => [formatCompact(Number(val)), `Avg ${gb.metric_column}`]}
                          contentStyle={{ borderRadius: 12, fontSize: 12 }}
                        />
                        <Bar dataKey="mean" fill="#5e5ce6" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ))}
            </div>
          )}

          {strongLinks.length > 0 && (
            <div className="mt-5 rounded-2xl border border-black/8 bg-[#fbfbfd] p-4">
              <h3 className="text-sm font-semibold text-[#1d1d1f]">
                Strongest Connected Columns
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {strongLinks.map((pair) => {
                  const pct = Math.round(Math.abs(pair.pearson_r ?? 0) * 100);
                  const isPos = pair.direction === "positive";
                  return (
                    <div
                      key={`${pair.column_a}-${pair.column_b}`}
                      className="rounded-xl border border-black/6 bg-white p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#1d1d1f]">
                        <span className="truncate">
                          {pair.column_a} &amp; {pair.column_b}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isPos
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {pct}% {isPos ? "together" : "opposite"}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#6e6e73]">
                        {describeRelationshipPlain(pair)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
