import type {
  ContractRule,
  RegressionReport,
  RuleEvaluationResult,
  RunDatasetStatsSnapshot,
  SchemaDriftReport,
  SchemaExpectationColumn,
} from "@/types/contracts";
import type { CleaningOperation } from "@/types/quality";

export type CheckStatus = "all_good" | "worth_a_look" | "broken";
export type HighlightLevel = "broken" | "warning" | "info";

export interface MonthlyCheckDefinition {
  name: string;
  rules: ContractRule[];
  expected_schema: SchemaExpectationColumn[];
  monitored_kpi_columns: string[];
  recipe: CleaningOperation[];
}

export interface CreateMonthlyCheckResponse {
  definition: MonthlyCheckDefinition;
  baseline: RunDatasetStatsSnapshot;
  baseline_label: string;
}

export interface RecipeStepResult {
  description: string;
  applied: boolean;
  note: string | null;
}

export interface Highlight {
  level: HighlightLevel;
  text: string;
}

export interface MonthlyCheckReport {
  dataset_id: string;
  filename: string;
  status: CheckStatus;
  headline: string;
  highlights: Highlight[];
  recipe_steps: RecipeStepResult[];
  dataset_version: number;
  row_count: number;
  column_count: number;
  rule_results: RuleEvaluationResult[];
  schema_drift: SchemaDriftReport;
  regression: RegressionReport;
  snapshot: RunDatasetStatsSnapshot;
  snapshot_label: string;
}

/** Where the check's file comes from, so next month's intake can offer the same thing. */
export interface MonthlyCheckSource {
  kind: "csv" | "xlsx" | "gsheet";
  sheet_name?: string | null;
  url?: string | null;
}

export interface MonthlyCheckRun {
  ran_at: string;
  filename: string;
  status: CheckStatus;
  headline: string;
}

export interface SavedMonthlyCheck {
  id: string;
  name: string;
  definition: MonthlyCheckDefinition;
  source: MonthlyCheckSource;
  baseline: RunDatasetStatsSnapshot;
  baseline_label: string;
  baseline_at: string;
  history: MonthlyCheckRun[];
  created_at: string;
  updated_at: string;
}
