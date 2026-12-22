import type { EdaOverview, EdaReportResponse, ExecutiveSummary, KeyMetricHighlight } from "@/types/eda";

/** Leave the source report intact for exports. A unique identifier has no useful top category. */
export function presentSummary(report: EdaReportResponse): ExecutiveSummary {
  const summary = report.executive_summary;
  const omit = new Set(
    report.categorical_analysis
      .filter((column) =>
        column.cardinality_level === "identifier_like" ||
        column.mode_count <= 1 ||
        /(?:^|[\s_-])(?:id|uuid|identifier)$/i.test(column.column.trim())
      )
      .map((column) => `finding-cat-${column.column}`)
  );
  return { ...summary, key_findings: summary.key_findings.filter((finding) => !omit.has(finding.id)) };
}

/** Keep the reported value, but distinguish repeat people from duplicate records. */
export function presentHeadlineMetric(metric: KeyMetricHighlight): KeyMetricHighlight {
  if (metric.id !== "metric-repeat" || !metric.source_column) return metric;
  return {
    ...metric,
    label: "Rows with a repeated value",
    context: `Counts rows after the first occurrence of each ${metric.source_column} value.`,
  };
}

/** An orders file can contain customer names without being a customer master list. */
export function presentDatasetOverview(
  summary: ExecutiveSummary,
  overview: EdaOverview,
  columns: string[]
): string {
  if (summary.domain_context.domain !== "customer" || !columns.some((column) => /\border[\s_-]*id\b/i.test(column))) {
    return summary.dataset_overview;
  }
  return `This file contains ${overview.row_count.toLocaleString()} records across ${overview.column_count.toLocaleString()} columns (${overview.numeric_column_count} numeric and ${overview.categorical_column_count} text/category columns).`;
}
