import type { CategoryFrequency, SnapshotMeta } from "@/types/quality";

export interface HistogramBin {
  label: string;
  lower: number;
  upper: number;
  count: number;
  percentage: number;
}

export interface DistributionSummary {
  shape:
    | "constant"
    | "insufficient_data"
    | "approximately_symmetric"
    | "moderately_skewed"
    | "highly_skewed";
  direction: "none" | "right" | "left";
  bins: HistogramBin[];
}

export interface OutlierAnalysis {
  iqr_lower_bound: number | null;
  iqr_upper_bound: number | null;
  iqr_outlier_count: number;
  iqr_outlier_percentage: number;
  zscore_outlier_count: number;
  sample_outliers: number[];
  classification: "none" | "statistical_anomaly" | "potential_data_error";
  rationale: string;
}

export interface NumericEdaSummary {
  column: string;
  /** Number column that labels rows (Order ID, Zip) rather than measuring something. */
  is_identifier?: boolean;
  count: number;
  missing_count: number;
  missing_percentage: number;
  unique_count: number;
  is_constant: boolean;
  sample_sufficiency: "sufficient" | "limited" | "insufficient";
  notes: string[];
  mean: number | null;
  median: number | null;
  mode: number | null;
  mode_frequency: number;
  std: number | null;
  variance: number | null;
  min: number | null;
  max: number | null;
  value_range: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  skewness: number | null;
  kurtosis: number | null;
  distribution: DistributionSummary;
  outliers: OutlierAnalysis;
}

export interface CategoricalEdaSummary {
  column: string;
  inferred_type: string;
  count: number;
  missing_count: number;
  missing_percentage: number;
  unique_count: number;
  cardinality_ratio: number;
  cardinality_level:
    | "empty"
    | "constant"
    | "binary"
    | "low"
    | "medium"
    | "high"
    | "identifier_like";
  mode: string | null;
  mode_count: number;
  mode_percentage: number;
  frequencies: CategoryFrequency[];
}

export interface CorrelationPair {
  column_a: string;
  column_b: string;
  pearson_r: number | null;
  spearman_rho: number | null;
  pair_count: number;
  strength: "strong" | "moderate" | "weak" | "negligible" | "insufficient";
  direction: "positive" | "negative" | "none";
}

export interface CorrelationAnalysis {
  numeric_columns: string[];
  pearson_matrix: (number | null)[][];
  spearman_matrix: (number | null)[][];
  top_relationships: CorrelationPair[];
  excluded_columns: string[];
  methodology_note: string;
}

export interface GroupAggregationRow {
  group_value: string;
  count: number;
  mean: number | null;
  median: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
}

export interface GroupByResult {
  group_column: string;
  metric_column: string;
  total_groups: number;
  groups: GroupAggregationRow[];
  note: string;
}

export interface CategoricalComparison {
  column_a: string;
  column_b: string;
  sample_size: number;
  chi2_statistic: number | null;
  p_value: number | null;
  association_note: string;
}

export interface RelationshipAnalysis {
  groupby_summaries: GroupByResult[];
  categorical_comparisons: CategoricalComparison[];
  methodology_note: string;
}

export interface EdaOverview {
  dataset_id: string;
  filename: string;
  version: number;
  version_label: string;
  row_count: number;
  column_count: number;
  numeric_column_count: number;
  categorical_column_count: number;
  missing_cell_count: number;
  missing_percentage: number;
  duplicate_row_count: number;
  available_versions: SnapshotMeta[];
  is_cleaned_file?: boolean;
  warnings: string[];
}

export type DatasetDomainType = "sales" | "customer" | "financial" | "operational" | "generic";

export interface DomainDetectionResult {
  domain: DatasetDomainType;
  domain_label: string;
  confidence: "high" | "medium" | "low";
  matched_columns: Record<string, string>;
  rationale: string;
}

export interface KeyMetricHighlight {
  id: string;
  label: string;
  value_formatted: string;
  source_column: string | null;
  context: string;
}

export interface PlainFinding {
  id: string;
  category:
    | "overview"
    | "metric"
    | "relationship"
    | "distribution"
    | "outlier"
    | "quality"
    | "trend";
  confidence_type: "confirmed_fact" | "possible_interpretation";
  headline: string;
  plain_explanation: string;
  supporting_values: string[];
  technical_explanation: string | null;
}

export interface ExecutiveSummary {
  dataset_overview: string;
  domain_context: DomainDetectionResult;
  headline_metrics: KeyMetricHighlight[];
  key_findings: PlainFinding[];
  quality_observations: string[];
  trends_and_patterns: string[];
  next_steps: string[];
  narrative_source: "deterministic" | "ai_assisted";
  ai_fallback_reason: string | null;
}

export interface EdaReportResponse {
  overview: EdaOverview;
  executive_summary: ExecutiveSummary;
  numeric_analysis: NumericEdaSummary[];
  categorical_analysis: CategoricalEdaSummary[];
  correlations: CorrelationAnalysis;
  relationships: RelationshipAnalysis;
}

/** One automatic check DataPilot runs on its own numbers (no AI involved). */
export interface ReviewCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string | null;
}

export interface ReviewPoint {
  kind: "ok" | "check";
  text: string;
}

/** End-of-dashboard review: automatic checks, plus an AI read of the summaries when set up. */
export interface DashboardReviewResponse {
  ai_status: "done" | "not_configured" | "failed";
  verdict: "looks_right" | "worth_checking";
  summary: string;
  points: ReviewPoint[];
  checks: ReviewCheck[];
  model: string | null;
  note: string | null;
  /** Exactly what was (or would be) sent to the AI: computed summaries, never rows. */
  shared_summary: Record<string, unknown>;
}
