import type { CleaningOperation } from "@/types/quality";

export type ContractRuleType =
  | "required_column"
  | "unique_column"
  | "numeric_range"
  | "allowed_values"
  | "expected_type"
  | "valid_datetime"
  | "row_count_bounds"
  | "no_duplicate_rows";

export type ExpectedColumnType =
  | "numeric"
  | "integer"
  | "float"
  | "categorical"
  | "boolean"
  | "datetime"
  | "text";

export interface ContractRule {
  id: string;
  name: string;
  rule_type: ContractRuleType;
  column?: string | null;
  severity: "error" | "warning";
  min_value?: number | null;
  max_value?: number | null;
  allowed_values?: string[];
  case_sensitive?: boolean;
  expected_type?: ExpectedColumnType | null;
  min_rows?: number | null;
  max_rows?: number | null;
}

export interface SchemaExpectationColumn {
  name: string;
  expected_type: string;
  required: boolean;
  baseline_missing_pct: number;
  sample_values: string[];
}

export interface DataContractBase {
  name: string;
  description: string;
  source_dataset_id?: string | null;
  source_filename?: string | null;
  rules: ContractRule[];
  expected_schema: SchemaExpectationColumn[];
  monitored_kpi_columns: string[];
  linked_recipe: CleaningOperation[];
}

export interface DataContract extends DataContractBase {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  run_count: number;
}

export interface ContractExportBundle {
  schema_version: string;
  exported_at: string;
  contract: DataContractBase;
}

export interface RuleEvaluationResult {
  rule_id: string;
  rule_name: string;
  rule_type: ContractRuleType;
  column: string | null;
  severity: "error" | "warning";
  passed: boolean;
  actual_result: string;
  expected_condition: string;
  affected_row_count: number;
  flagged_row_numbers: number[];
  flagged_rows_truncated: boolean;
  details: string;
}

export interface PotentialRenameCandidate {
  old_column: string;
  new_column: string;
  type_match: boolean;
  name_similarity: number;
  value_overlap_ratio: number;
  evidence_note: string;
}

export interface ColumnTypeChange {
  column: string;
  previous_type: string;
  current_type: string;
}

export interface MissingIncreaseAlert {
  column: string;
  previous_missing_pct: number;
  current_missing_pct: number;
  delta_pct: number;
}

export interface SchemaDriftReport {
  has_baseline: boolean;
  baseline_label: string | null;
  added_columns: string[];
  removed_columns: string[];
  potential_renames: PotentialRenameCandidate[];
  type_changes: ColumnTypeChange[];
  missing_rate_increases: MissingIncreaseAlert[];
  has_drift: boolean;
  summary: string;
}

export interface NumericDistributionDelta {
  column: string;
  mean_before: number | null;
  mean_after: number | null;
  mean_shift_pct: number | null;
  median_before: number | null;
  median_after: number | null;
  outlier_pct_before: number;
  outlier_pct_after: number;
  change_kind: "stable" | "statistical_shift" | "potential_data_error";
  explanation: string;
}

export interface KpiComparisonMetric {
  column: string;
  sum_before: number | null;
  sum_after: number | null;
  sum_delta_pct: number | null;
  mean_before: number | null;
  mean_after: number | null;
  mean_delta_pct: number | null;
  note: string;
}

export interface RegressionReport {
  has_previous_run: boolean;
  previous_run_id: string | null;
  previous_run_label: string | null;
  row_count_before: number | null;
  row_count_after: number;
  row_count_delta: number | null;
  row_count_delta_pct: number | null;
  missing_pct_before: number | null;
  missing_pct_after: number;
  missing_pct_delta: number | null;
  duplicate_count_before: number | null;
  duplicate_count_after: number;
  duplicate_count_delta: number | null;
  numeric_distribution_changes: NumericDistributionDelta[];
  kpi_changes: KpiComparisonMetric[];
  summary: string;
}

export interface RunDatasetStatsSnapshot {
  row_count: number;
  column_count: number;
  missing_percentage: number;
  duplicate_row_count: number;
  schema_columns: SchemaExpectationColumn[];
  numeric_stats: Record<string, Record<string, number | null>>;
}

export interface ContractRunRecord {
  run_id: string;
  contract_id: string;
  contract_name: string;
  contract_version: number;
  dataset_id: string;
  filename: string;
  dataset_version: number;
  executed_at: string;
  overall_status: "passed" | "failed" | "warning";
  passed_rules_count: number;
  failed_rules_count: number;
  warning_rules_count: number;
  total_rules_count: number;
  summary_headline: string;
  important_issues: string[];
  rule_results: RuleEvaluationResult[];
  schema_drift: SchemaDriftReport;
  regression: RegressionReport;
  row_count: number;
  column_count: number;
  missing_percentage: number;
  duplicate_row_count: number;
  linked_recipe_available: boolean;
}
