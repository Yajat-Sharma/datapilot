"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Link2, Table2 } from "lucide-react";
import { fetchDatasetGroupBy, type EdaSource } from "@/lib/api";
import { DashboardReview } from "@/components/dashboard/DashboardReview";
import { presentHeadlineMetric } from "@/lib/insightPresentation";
import type {
  CategoricalEdaSummary,
  EdaReportResponse,
  GroupByResult,
  NumericEdaSummary,
} from "@/types/eda";

interface VisualDashboardViewProps {
  report: EdaReportResponse;
  source: EdaSource;
}

type Measure = "total" | "average" | "count";

const ACCENT = "#0071e3";
const ACCENT_SOFT = "rgba(0, 113, 227, 0.32)";

const MEASURE_LABEL: Record<Measure, string> = {
  total: "Total",
  average: "Average",
  count: "Nonblank rows",
};

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: abs < 10 ? 2 : abs < 1000 ? 1 : 0 }).format(value);
}

/** Short axis labels: 7,200 → "7.2K", 1,380,000 → "1.4M". */
function formatAxis(value: number): string {
  return Math.abs(value) >= 10_000
    ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)
    : formatNumber(value);
}

function isChartableNumber(col: NumericEdaSummary): boolean {
  return (
    !col.is_identifier &&
    !col.is_constant &&
    col.count > 0 &&
    col.distribution.shape !== "constant" &&
    col.distribution.shape !== "insufficient_data" &&
    col.distribution.bins.length > 0
  );
}

function isGroupable(col: CategoricalEdaSummary): boolean {
  return (
    !["identifier_like", "constant", "empty"].includes(col.cardinality_level) &&
    col.frequencies.length >= 2 &&
    col.unique_count <= 50
  );
}

interface RankedRow {
  label: string;
  value: number;
  detail: string;
  count: number;
  mean: number | null;
  total: number;
}

/** Ranked horizontal bars: one colour, the leader in full strength, values at the bar ends. */
function RankedBars({ rows, valueLabel, caption }: { rows: RankedRow[]; valueLabel: string; caption: string }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0) || 1;
  const shown = active === null ? null : rows[active];

  return (
    <div>
      <ol className="space-y-1" aria-label={caption}>
        {rows.map((row, idx) => (
          <li key={row.label}>
            <button
              type="button"
              onClick={() => setActive(idx)}
              onMouseEnter={() => setActive(idx)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(idx)}
              onBlur={() => setActive(null)}
              aria-label={`${row.label}: ${formatNumber(row.value)} ${valueLabel}. ${row.detail}`}
              className="grid w-full grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-lg px-1.5 py-1.5 text-left transition hover:bg-[#f5f5f7] sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_5rem]"
            >
              <span className={`truncate text-sm ${idx === 0 ? "font-semibold text-[#1d1d1f]" : "text-[#424245]"}`}>
                {row.label}
                <span className="block text-xs font-normal text-[#6e6e73]">{row.count.toLocaleString()} {row.count === 1 ? "value" : "values"}</span>
              </span>
              <span className="relative h-3 rounded-r bg-transparent">
                <span
                  className="absolute inset-y-0 left-0 rounded-r-[4px] transition-[width] duration-500"
                  style={{
                    width: `${Math.max((Math.abs(row.value) / max) * 100, 1.5)}%`,
                    background: idx === 0 ? ACCENT : ACCENT_SOFT,
                  }}
                />
              </span>
              <span className="text-right text-sm tabular-nums text-[#1d1d1f]">{formatNumber(row.value)}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-2 min-h-5 px-1.5 text-xs text-[#6e6e73]" aria-live="polite">
        {shown ? `${shown.label}: ${shown.detail}` : "Tap or hover over a bar for details."}
      </p>
    </div>
  );
}

function Card({
  title,
  subtitle,
  action,
  className = "",
  children,
  labelId,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  labelId: string;
}) {
  return (
    <section
      aria-labelledby={labelId}
      className={`rounded-3xl border border-black/8 bg-white p-5 shadow-[var(--shadow-card)] sm:p-6 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={labelId} className="text-base font-semibold tracking-tight text-[#1d1d1f]">
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-[#6e6e73]">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Select({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:max-w-full">
      <label htmlFor={id} className="text-[11px] font-medium text-[#6e6e73]">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 min-w-0 max-w-full rounded-xl border border-black/10 bg-white px-3 text-sm font-medium text-[#1d1d1f] shadow-2xs"
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </div>
  );
}

export function VisualDashboardView({ report, source }: VisualDashboardViewProps) {
  const { overview, executive_summary: exec, numeric_analysis, categorical_analysis, relationships, correlations } =
    report;

  const numbers = useMemo(() => numeric_analysis.filter(isChartableNumber), [numeric_analysis]);
  const groups = useMemo(() => categorical_analysis.filter(isGroupable), [categorical_analysis]);

  // Start on the column the headline numbers are about, and the first comparison we already have.
  const defaultNumber =
    exec.headline_metrics.map((m) => m.source_column).find((c) => c && numbers.some((n) => n.column === c)) ??
    relationships.groupby_summaries[0]?.metric_column ??
    numbers[0]?.column ??
    "";
  const orderDiscount = numbers.length === 1 && /discount/i.test(defaultNumber) &&
    categorical_analysis.some((column) => /\border[\s_-]*id\b/i.test(column.column));
  const defaultGroup =
    (orderDiscount ? groups.find((group) => /\border[\s_-]*status\b/i.test(group.column))?.column : null) ??
    relationships.groupby_summaries.find((g) => g.metric_column === defaultNumber)?.group_column ??
    relationships.groupby_summaries[0]?.group_column ??
    groups[0]?.column ??
    "";

  const [numberCol, setNumberCol] = useState(defaultNumber);
  const [groupCol, setGroupCol] = useState(defaultGroup);
  const [measure, setMeasure] = useState<Measure>(
    /\b(rating|satisfaction|satisfied)\b|\b1\s*[-–]\s*5\b/i.test(defaultNumber) ||
      (numbers.length === 1 && /discount|percent|rate/i.test(defaultNumber)) ? "average" : "total"
  );
  const [showTable, setShowTable] = useState(false);
  const [fetched, setFetched] = useState<Record<string, GroupByResult>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [comparisonError, setComparisonError] = useState<string | null>(null);

  const comparisonKey = `${groupCol}::${numberCol}`;
  const comparison =
    relationships.groupby_summaries.find((g) => g.group_column === groupCol && g.metric_column === numberCol) ??
    fetched[comparisonKey] ??
    null;

  useEffect(() => {
    if (!groupCol || !numberCol || comparison) return;
    const controller = new AbortController();
    setLoadingKey(comparisonKey);
    setComparisonError(null);
    fetchDatasetGroupBy(overview.dataset_id, groupCol, numberCol, source, controller.signal)
      .then((result) => setFetched((prev) => ({ ...prev, [comparisonKey]: result })))
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setComparisonError("We couldn't build this comparison. Try another pair of columns.");
      })
      .finally(() => setLoadingKey((key) => (key === comparisonKey ? null : key)));
    return () => controller.abort();
  }, [comparison, comparisonKey, groupCol, numberCol, overview.dataset_id, source]);

  const selectedNumber = numbers.find((n) => n.column === numberCol) ?? null;
  const spreadBins = useMemo(
    () =>
      (selectedNumber?.distribution.bins ?? []).map((bin) => ({
        ...bin,
        label: `${formatAxis(bin.lower)}–${formatAxis(bin.upper)}`,
      })),
    [selectedNumber]
  );
  const selectedGroup = groups.find((g) => g.column === groupCol) ?? null;

  const rankedRows: RankedRow[] = useMemo(() => {
    if (!comparison) return [];
    return comparison.groups
      .map((g) => {
        const total = (g.mean ?? 0) * g.count;
        const value = measure === "total" ? total : measure === "average" ? (g.mean ?? 0) : g.count;
        return {
          label: g.group_value,
          count: g.count,
          mean: g.mean,
          total,
          value,
          detail: `${g.count.toLocaleString()} nonblank · average ${formatNumber(g.mean)} · total ${formatNumber(total)}`,
        };
      })
      .sort((a, b) => b.value - a.value);
  }, [comparison, measure]);

  // Only call out missing groups when the API returned the entire comparison.
  const unscored = comparison && comparison.groups.length === comparison.total_groups
    ? selectedGroup?.frequencies.filter((f) => !comparison.groups.some((g) => g.group_value === f.value))
    : [];
  const grandTotal = rankedRows.reduce((sum, r) => sum + r.value, 0);
  const leader = rankedRows[0];
  const leaderShare = leader && grandTotal > 0 && measure !== "average" ? (leader.value / grandTotal) * 100 : null;
  const strongLinks = correlations.top_relationships
    .filter((p) => p.pearson_r !== null && (p.strength === "strong" || p.strength === "moderate"))
    .slice(0, 3);

  const kpis =
    exec.headline_metrics.length > 0
      ? exec.headline_metrics.slice(0, 4).map(presentHeadlineMetric).map((m) => ({ id: m.id, label: m.label, value: m.value_formatted, context: m.context }))
      : [
          { id: "rows", label: "Rows", value: overview.row_count.toLocaleString(), context: "In this file" },
          { id: "cols", label: "Columns", value: String(overview.column_count), context: "In this file" },
        ];

  const insightsHref = `/eda?datasetId=${encodeURIComponent(overview.dataset_id)}${
    typeof source === "number" ? `&version=${source}` : ""
  }`;
  const canCompare = numbers.length > 0 && groups.length > 0;
  const textAmount = categorical_analysis.find((column) =>
    /(?:^|[\s_-])(?:amount|revenue|sales|price)(?:$|[\s_(-])/i.test(column.column)
  );
  const isLoadingComparison = loadingKey === comparisonKey && !comparison;
  const heroTitle =
    measure === "count" ? `Rows with ${numberCol} by ${groupCol}` : `${MEASURE_LABEL[measure]} ${numberCol} by ${groupCol}`;

  return (
    <div className="space-y-5">
      {/* Headline numbers */}
      <section aria-label="Key numbers">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1">
          {kpis.map((kpi) => (
            <div key={kpi.id} className="rounded-3xl border border-black/8 bg-white p-5 shadow-[var(--shadow-card)]">
              <dt className="text-xs font-medium text-[#6e6e73]">{kpi.label}</dt>
              <dd className="mt-2 text-3xl font-semibold tracking-tight text-[#1d1d1f]">{kpi.value}</dd>
              <p className="mt-1 text-xs text-[#6e6e73]">{kpi.context}</p>
            </div>
          ))}
        </dl>
      </section>

      {canCompare && (
        <>
          {/* One control row for the charts below it. */}
          {textAmount && (
            <details className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <summary className="cursor-pointer font-medium">
                {textAmount.column} is stored as text. Review values before comparing amounts.
              </summary>
              <p className="mt-2 break-words">Examples from this column · {textAmount.frequencies.slice(0, 5).map((f) => f.value).join(" · ")}</p>
              <p className="mt-2">Check currency symbols, parentheses and decimal separators. Use a consistent number format in your spreadsheet, then <a href="/" className="font-semibold underline">upload the corrected copy</a>.</p>
            </details>
          )}
          <div
            role="group"
            aria-label="Chart settings"
            className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-3xl border border-black/8 bg-white px-5 py-4 shadow-2xs"
          >
            <Select id="dash-number" label="Number to look at" value={numberCol} options={numbers.map((n) => n.column)} onChange={setNumberCol} />
            <Select id="dash-group" label="Split by" value={groupCol} options={groups.map((g) => g.column)} onChange={setGroupCol} />
            <div className="flex flex-col gap-1">
              <span id="dash-measure-label" className="text-[11px] font-medium text-[#6e6e73]">
                Show
              </span>
              <div
                role="radiogroup"
                aria-labelledby="dash-measure-label"
                className="inline-flex h-9 items-center rounded-xl bg-[#f5f5f7] p-1"
              >
                {(Object.keys(MEASURE_LABEL) as Measure[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={measure === m}
                    onClick={() => setMeasure(m)}
                    className={`h-7 rounded-lg px-3 text-xs font-medium transition ${
                      measure === m ? "bg-white text-[#1d1d1f] shadow-2xs" : "text-[#6e6e73] hover:text-[#1d1d1f]"
                    }`}
                  >
                    {MEASURE_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card
              labelId="dash-hero-heading"
              title={heroTitle}
              subtitle={
                comparison
                  ? `${comparison.groups.length < comparison.total_groups ? `Top ${comparison.groups.length} of ${comparison.total_groups} groups` : `${comparison.total_groups} groups`}, highest first`
                  : undefined
              }
              className="lg:col-span-2"
              action={
                rankedRows.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={showTable}
                    onClick={() => setShowTable((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
                  >
                    <Table2 className="size-3.5" aria-hidden="true" />
                    {showTable ? "Show chart" : "Show table"}
                  </button>
                )
              }
            >
              <div className={`transition-opacity ${isLoadingComparison ? "opacity-50" : ""}`}>
                {comparisonError ? (
                  <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{comparisonError}</p>
                ) : rankedRows.length === 0 ? (
                  <p className="text-sm text-[#6e6e73]">{isLoadingComparison ? "Building the comparison…" : "No groups to compare."}</p>
                ) : showTable ? (
                  <table className="w-full table-fixed text-sm [overflow-wrap:anywhere] [&_td]:px-1 [&_th]:px-1">
                    <caption className="pb-2 text-left text-xs text-[#6e6e73]">Count includes only rows with a value.</caption>
                    <thead>
                      <tr className="border-b border-black/8 text-left text-xs text-[#6e6e73]">
                        <th className="w-[37%] py-2 font-medium">{groupCol}</th>
                        <th className="py-2 text-right font-medium" aria-sort={measure === "count" ? "descending" : undefined}>Count</th>
                        <th className="py-2 text-right font-medium" aria-sort={measure === "average" ? "descending" : undefined}><abbr title="Average" className="no-underline">Avg</abbr></th>
                        <th className="py-2 text-right font-medium" aria-sort={measure === "total" ? "descending" : undefined}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rankedRows.map((g) => (
                        <tr key={g.label} className="border-b border-black/5 last:border-0">
                          <td className="py-2 text-[#1d1d1f]">{g.label}</td>
                          <td className="py-2 text-right tabular-nums">{g.count.toLocaleString()}</td>
                          <td className="py-2 text-right tabular-nums">{formatNumber(g.mean)}</td>
                          <td className="py-2 text-right tabular-nums">{formatNumber(g.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <RankedBars
                    rows={rankedRows}
                    valueLabel={measure === "count" ? "rows with a value" : `${MEASURE_LABEL[measure].toLowerCase()} ${numberCol}`}
                    caption={heroTitle}
                  />
                )}
              </div>
              {!!unscored?.length && (
                <p className="mt-3 break-words text-xs text-[#6e6e73]">No values in this comparison for {unscored.map((f) => f.value).join(", ")}.</p>
              )}
            </Card>

            <Card labelId="dash-leader-heading" title={`Top ${groupCol}`} subtitle="Who leads on the chart">
              {leader ? (
                <div>
                  <p className="text-3xl font-semibold tracking-tight text-[#1d1d1f]">{leader.label}</p>
                  <p className="mt-2 text-sm leading-relaxed text-[#424245]">
                    {measure === "average"
                      ? `Highest average ${numberCol}: ${formatNumber(leader.value)}.`
                      : `${formatNumber(leader.value)} ${measure === "count" ? "rows with a value" : numberCol}${
                          leaderShare !== null ? `, which is ${leaderShare.toFixed(0)}% of the total` : ""
                        }.`}
                  </p>
                  {measure === "average" && (
                    <p className="mt-2 text-sm text-[#6e6e73]">
                      {leader.count === 1 ? "Based on just one value. Review the group before drawing conclusions." : `Based on ${leader.count.toLocaleString()} values.`}
                    </p>
                  )}
                  {leaderShare !== null && (
                    <div
                      className="mt-4 h-2.5 overflow-hidden rounded-full bg-[#f5f5f7]"
                      role="img"
                      aria-label={`${leader.label} is ${leaderShare.toFixed(0)}% of the total`}
                    >
                      <div className="h-full rounded-full" style={{ width: `${leaderShare}%`, background: ACCENT }} />
                    </div>
                  )}
                  {rankedRows.length > 1 && (
                    <p className="mt-4 border-t border-black/6 pt-3 text-xs text-[#6e6e73]">
                      Lowest: <span className="font-medium text-[#1d1d1f]">{rankedRows[rankedRows.length - 1].label}</span> (
                      {formatNumber(rankedRows[rankedRows.length - 1].value)})
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[#6e6e73]">Pick a column to split by.</p>
              )}
            </Card>

            {selectedNumber && (
              <Card
                labelId="dash-spread-heading"
                title={`How ${numberCol} is spread`}
                subtitle="How many rows fall in each range"
                className="lg:col-span-2"
              >
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={spreadBins} barCategoryGap={2} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="rgba(0,0,0,0.06)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#6e6e73" }} tickLine={false} axisLine={{ stroke: "rgba(0,0,0,0.12)" }} height={36} interval="preserveStartEnd" />
                      <YAxis tick={{ fontSize: 11, fill: "#6e6e73" }} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip
                        cursor={{ fill: "rgba(0,0,0,0.04)" }}
                        formatter={(value) => [`${value} rows`, numberCol]}
                        contentStyle={{ borderRadius: 12, fontSize: 12, border: "1px solid rgba(0,0,0,0.08)" }}
                      />
                      <Bar dataKey="count" name="Rows" fill={ACCENT} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Typical (middle)", selectedNumber.median],
                    ["Average", selectedNumber.mean],
                    ["Lowest", selectedNumber.min],
                    ["Highest", selectedNumber.max],
                  ].map(([label, value]) => (
                    <div key={label as string} className="rounded-2xl bg-[#f5f5f7] px-3 py-2">
                      <dt className="text-[11px] text-[#6e6e73]">{label}</dt>
                      <dd className="text-sm font-semibold tabular-nums text-[#1d1d1f]">{formatNumber(value as number | null)}</dd>
                    </div>
                  ))}
                </dl>
                {selectedNumber.outliers.iqr_outlier_count > 0 && (
                  <p className="mt-3 text-xs text-[#6e6e73]">
                    {selectedNumber.outliers.iqr_outlier_count} unusually high or low{" "}
                    {selectedNumber.outliers.iqr_outlier_count === 1 ? "value" : "values"} included.
                  </p>
                )}
              </Card>
            )}

            {selectedGroup && (
              <Card labelId="dash-share-heading" title={`Rows by ${groupCol}`} subtitle="Share of all rows">
                <ul className="space-y-2.5">
                  {selectedGroup.frequencies.slice(0, 6).map((item, idx) => (
                    <li key={item.value} className="text-sm">
                      <div className="flex justify-between gap-3">
                        <span className={`truncate ${idx === 0 ? "font-semibold text-[#1d1d1f]" : "text-[#424245]"}`}>{item.value}</span>
                        <span className="tabular-nums text-[#6e6e73]">{item.percentage.toFixed(0)}%</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-[#f5f5f7]">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.max(item.percentage, 2)}%`, background: idx === 0 ? ACCENT : ACCENT_SOFT }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                {selectedGroup.frequencies.length > 6 && (
                  <p className="mt-3 text-xs text-[#6e6e73]">
                    +{selectedGroup.frequencies.length - 6} more {selectedGroup.frequencies.length - 6 === 1 ? "value" : "values"}
                  </p>
                )}
              </Card>
            )}
          </div>
        </>
      )}

      {!canCompare && (
        <section className="rounded-3xl border border-black/8 bg-white p-6 text-sm text-[#6e6e73] shadow-[var(--shadow-card)]">
          This file needs at least one number column and one category column (like Region or Product) to build
          comparison charts.
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        {strongLinks.length > 0 && (
          <Card labelId="dash-links-heading" title="Numbers that move together" subtitle="When one goes up, does the other?" className="lg:col-span-2">
            <ul className="grid gap-2 sm:grid-cols-2">
              {strongLinks.map((pair) => (
                <li key={`${pair.column_a}-${pair.column_b}`} className="flex items-start gap-3 rounded-2xl bg-[#f5f5f7] p-3">
                  <Link2 className="mt-0.5 size-4 shrink-0 text-[#0071e3]" aria-hidden="true" />
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-[#1d1d1f]">
                      {pair.column_a} &amp; {pair.column_b}
                    </p>
                    <p className="text-xs text-[#6e6e73]">
                      {pair.strength === "strong" ? "Strong" : "Moderate"} link,{" "}
                      {pair.direction === "negative" ? "they move in opposite directions" : "they rise and fall together"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Link
          href={insightsHref}
          className={`print-hidden group flex flex-col justify-between rounded-3xl bg-[#1d1d1f] p-6 text-white shadow-[var(--shadow-card)] transition hover:bg-black ${
            strongLinks.length > 0 ? "" : "lg:col-span-3"
          }`}
        >
          <div>
            <p className="text-xs font-medium text-white/60">Want the story behind the charts?</p>
            <p className="mt-1 text-lg font-semibold">Read what we found</p>
          </div>
          <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium">
            Open Insights
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </span>
        </Link>
      </div>

      <div className="print-hidden">
        <DashboardReview
          datasetId={overview.dataset_id}
          source={source}
          metric={canCompare ? numberCol : null}
          groupBy={canCompare ? groupCol : null}
        />
      </div>
    </div>
  );
}
