import { Lightbulb } from "lucide-react";
import type { EdaReportResponse } from "@/types/eda";

interface KeyInsightsPanelProps {
  report: EdaReportResponse;
}

function buildDeterministicInsights(report: EdaReportResponse): string[] {
  const insights: string[] = [];
  const { overview, numeric_analysis, categorical_analysis, correlations } = report;

  insights.push(
    `Version v${overview.version} contains ${overview.row_count.toLocaleString()} rows across ${overview.column_count} columns (${overview.missing_percentage}% missing cells, ${overview.duplicate_row_count} duplicate row(s)).`
  );

  const strongestPair = correlations.top_relationships.find(
    (p) => p.pearson_r !== null || p.spearman_rho !== null
  );
  if (strongestPair) {
    const metricVal = strongestPair.pearson_r ?? strongestPair.spearman_rho ?? 0;
    const label = strongestPair.pearson_r !== null ? "Pearson r" : "Spearman ρ";
    insights.push(
      `Strongest numerical association: '${strongestPair.column_a}' and '${strongestPair.column_b}' (${strongestPair.strength} ${strongestPair.direction}, ${label} = ${metricVal}). Association does not imply causation.`
    );
  }

  const flaggedOutliers = numeric_analysis.filter((n) => n.outliers.classification !== "none");
  if (flaggedOutliers.length > 0) {
    const first = flaggedOutliers[0];
    const kind =
      first.outliers.classification === "potential_data_error"
        ? "potential data errors"
        : "statistical anomalies";
    insights.push(
      `'${first.column}' shows ${first.outliers.iqr_outlier_count} IQR outlier(s) classified as ${kind}.`
    );
  }

  const dominantCat = categorical_analysis.find((c) => c.mode !== null && c.count > 0);
  if (dominantCat) {
    insights.push(
      `In '${dominantCat.column}' (${dominantCat.unique_count} unique values), '${dominantCat.mode}' is the most frequent category at ${dominantCat.mode_percentage}%.`
    );
  }

  return insights;
}

export function KeyInsightsPanel({ report }: KeyInsightsPanelProps) {
  const insights = buildDeterministicInsights(report);

  return (
    <section
      aria-labelledby="key-insights-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#0071e3]"
        >
          <Lightbulb className="size-4" />
        </span>
        <div>
          <h2 id="key-insights-heading" className="text-base font-semibold text-[#1d1d1f]">
            Key Insights
          </h2>
          <p className="text-xs text-[#6e6e73]">
            Deterministic highlights computed directly from your dataset statistics.
          </p>
        </div>
      </div>

      <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {insights.map((text, idx) => (
          <li
            key={idx}
            className="rounded-2xl border border-black/6 bg-[#fbfbfd] px-4 py-3 text-xs leading-relaxed text-[#1d1d1f]"
          >
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
