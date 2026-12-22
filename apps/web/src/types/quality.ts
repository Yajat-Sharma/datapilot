import type { CellValue } from "@/types/upload";

export type InferredColumnType = "numeric" | "categorical" | "boolean" | "datetime" | "text";

export interface CategoryFrequency {
  value: string;
  count: number;
  percentage: number;
}

export interface NumericStats {
  mean: number | null;
  median: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  skewness: number | null;
  outlier_lower_bound: number | null;
  outlier_upper_bound: number | null;
  outlier_count: number;
  outlier_percentage: number;
}

export interface FlaggedAnomalyRow {
  row_number: number;
  column: string;
  value: string;
  reason: string;
  row_preview: Record<string, CellValue>;
}

/** Spellings in one column that probably mean the same thing; nothing changes until the user picks one. */
export interface TextCluster {
  variants: CategoryFrequency[];
  suggested_value: string;
}

/** Rows that share a key (an ID or email) but differ elsewhere: listed for review, never deleted. */
export interface NearDuplicateGroup {
  key_column: string;
  key_value: string;
  row_numbers: number[];
  differing_columns: string[];
  rows: Record<string, CellValue>[];
}

export interface ColumnProfile {
  name: string;
  inferred_type: InferredColumnType;
  pandas_dtype: string;
  total_count: number;
  non_null_count: number;
  missing_count: number;
  missing_percentage: number;
  unique_count: number;
  whitespace_issue_count: number;
  case_collision_count?: number;
  case_collision_examples?: string[];
  quality_status: "good" | "warning" | "needs_attention";
  issues: string[];
  numeric_stats: NumericStats | null;
  top_categories: CategoryFrequency[];
  text_clusters?: TextCluster[];
}

export interface QualityScoreBreakdown {
  completeness_score: number;
  uniqueness_score: number;
  outlier_score: number;
  formatting_score: number;
  formula_summary: string;
}

export type CleaningOperationType =
  | "remove_duplicates"
  | "fill_missing_numeric"
  | "fill_missing_categorical"
  | "remove_columns"
  | "convert_dtype"
  | "trim_whitespace"
  | "standardize_text_case"
  | "standardize_dates"
  | "merge_text_values";

export interface CleaningRecommendation {
  id: string;
  operation_type: CleaningOperationType;
  title: string;
  description: string;
  impact_summary: string;
  priority: "high" | "medium" | "low";
  column: string | null;
  suggested_params: Record<string, unknown>;
  /** False when one-click cleaning skips this fix because some rows need a person's eye. */
  auto_apply?: boolean;
}

export interface DatasetProfileReport {
  dataset_id: string;
  filename: string;
  version: number;
  row_count: number;
  column_count: number;
  total_cells: number;
  missing_cell_count: number;
  missing_percentage: number;
  duplicate_row_count: number;
  duplicate_percentage: number;
  quality_score: number;
  quality_grade: "Excellent" | "Good" | "Fair" | "Poor";
  score_breakdown: QualityScoreBreakdown;
  columns: ColumnProfile[];
  recommendations: CleaningRecommendation[];
  flagged_rows?: FlaggedAnomalyRow[];
  near_duplicate_groups?: NearDuplicateGroup[];
  near_duplicate_group_count?: number;
}

export type TargetDtype = "integer" | "float" | "string" | "boolean" | "datetime";
export type TextCaseStyle = "most_frequent" | "title" | "lower" | "upper";
/** How numeric dates like 05/03/2026 are read: from the column's own values, day-first or month-first. */
export type DateOrder = "auto" | "DMY" | "MDY";

export interface CleaningOperation {
  operation_type: CleaningOperationType;
  columns: string[];
  strategy?: "mean" | "median" | "mode" | "custom" | null;
  custom_value?: string | null;
  target_dtype?: TargetDtype | null;
  case_style?: TextCaseStyle | null;
  date_order?: DateOrder | null;
  /** merge_text_values: exact spelling -> the value to keep. */
  value_map?: Record<string, string> | null;
}

export interface OperationChangeSummary {
  operation_type: string;
  description: string;
  cells_changed: number;
  rows_removed: number;
  columns_removed: number;
}

export interface ColumnDriftMetric {
  column: string;
  mean_before: number | null;
  mean_after: number | null;
  mean_shift_pct: number | null;
  median_before: number | null;
  median_after: number | null;
  std_shift_pct: number | null;
  distortion_level: "minimal" | "moderate" | "high";
}

export interface CleaningDiffSummary {
  rows_before: number;
  rows_after: number;
  rows_removed: number;
  columns_before: number;
  columns_after: number;
  columns_removed: number;
  cells_changed: number;
  total_affected_cells: number;
  missing_cells_before: number;
  missing_cells_after: number;
  duplicate_rows_before: number;
  duplicate_rows_after: number;
  quality_score_before: number;
  quality_score_after: number;
  quality_score_delta: number;
  operations_applied: OperationChangeSummary[];
  column_drift?: ColumnDriftMetric[];
}

/** One page of a file's rows, for the "Preview cleaned file" window. */
export interface DatasetRowsResponse {
  dataset_id: string;
  columns: string[];
  rows: Record<string, CellValue>[];
  offset: number;
  total_rows: number;
  /** Rows left after search and the changed-rows filter. */
  matched_rows?: number;
  /** 1-based position of each returned row in the cleaned file (survives sorting). */
  row_numbers?: number[];
  /** Per returned row: what each changed cell was in the original upload. */
  changes?: Record<string, CellValue>[];
  diff_available?: boolean;
  changed_row_count?: number;
  changed_cell_count?: number;
}

/** Server-side sort, search and filter for a page of preview rows. */
export interface DatasetRowsQuery {
  sortBy?: string | null;
  sortDir?: "asc" | "desc";
  search?: string;
  changedOnly?: boolean;
}

/** One suggested fix from the one-click clean, as a step that can be committed. */
export interface AutoCleanStep {
  index: number;
  operation: CleaningOperation;
  description: string;
  cells_changed: number;
  rows_removed: number;
  columns_removed: number;
}

export interface AutoCleanResponse {
  dataset_id: string;
  filename: string;
  source_format: "csv" | "pdf" | "xlsx";
  quality_score_before: number;
  quality_score_after: number;
  quality_grade_after: string;
  score_breakdown_after: QualityScoreBreakdown;
  diff: CleaningDiffSummary;
  fixes: string[];
  /** The same fixes as committable steps (older servers may omit this). */
  steps?: AutoCleanStep[];
  after_columns: string[];
  after_preview_rows: Record<string, CellValue>[];
}

export interface SnapshotMeta {
  version: number;
  label: string;
  created_at: string;
  row_count: number;
  column_count: number;
  quality_score: number;
}

export interface DatasetStateResponse {
  dataset_id: string;
  filename: string;
  file_size_bytes: number;
  current_version: number;
  can_undo: boolean;
  row_count: number;
  column_count: number;
  columns: string[];
  preview_rows: Record<string, CellValue>[];
  profile: DatasetProfileReport;
  history: SnapshotMeta[];
  /** How the file was read: title lines skipped, total rows left out. */
  notes?: string[];
}

export interface CleaningResponse {
  dataset_id: string;
  filename: string;
  is_preview: boolean;
  current_version: number;
  can_undo: boolean;
  diff: CleaningDiffSummary;
  before_columns: string[];
  before_preview_rows: Record<string, CellValue>[];
  after_columns: string[];
  after_preview_rows: Record<string, CellValue>[];
  after_profile: DatasetProfileReport;
  history: SnapshotMeta[];
}

/** Result of committing the one-click fixes as a version. */
export interface AutoCleanApplyResponse extends CleaningResponse {
  applied_steps: number[];
  /** Chosen fixes that no longer fit the current version, so were left out. */
  skipped_steps: number[];
}

export interface CleaningRecipeResponse {
  dataset_id: string;
  filename: string;
  current_version: number;
  operations: CleaningOperation[];
  python_script: string;
  summary: string;
}

export interface SavedCleaningRecipe {
  id: string;
  name: string;
  source_filename: string;
  columns_signature: string[];
  operations: CleaningOperation[];
  created_at: string;
}
