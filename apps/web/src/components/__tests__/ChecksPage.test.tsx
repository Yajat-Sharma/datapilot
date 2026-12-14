import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChecksPage from "@/app/checks/page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/checks",
  useSearchParams: () => new URLSearchParams("datasetId=ds-checks-1"),
}));

const MOCK_STATE = {
  dataset_id: "ds-checks-1",
  filename: "feb_sales.csv",
  file_size_bytes: 512,
  current_version: 0,
  can_undo: false,
  row_count: 4,
  column_count: 3,
  columns: ["order_id", "revenue", "status"],
  preview_rows: [],
  profile: {
    dataset_id: "ds-checks-1",
    filename: "feb_sales.csv",
    version: 0,
    row_count: 4,
    column_count: 3,
    total_cells: 12,
    missing_cell_count: 0,
    missing_percentage: 0,
    duplicate_row_count: 0,
    duplicate_percentage: 0,
    quality_score: 90,
    quality_grade: "Good",
    score_breakdown: {
      completeness_score: 40,
      uniqueness_score: 25,
      outlier_score: 15,
      formatting_score: 15,
      formula_summary: "40+25+15+15",
    },
    columns: [],
    recommendations: [],
  },
  history: [],
};

const MOCK_CONTRACT = {
  id: "ctr-1",
  name: "Monthly Sales Contract",
  description: "Checks sales schema and ranges",
  source_dataset_id: "ds-jan",
  source_filename: "jan_sales.csv",
  version: 1,
  created_at: "2026-11-28T10:00:00Z",
  updated_at: "2026-11-28T10:00:00Z",
  run_count: 1,
  rules: [
    {
      id: "r1",
      name: "revenue non-negative",
      rule_type: "numeric_range" as const,
      column: "revenue",
      severity: "error" as const,
      min_value: 0,
    },
  ],
  expected_schema: [],
  monitored_kpi_columns: ["revenue"],
  linked_recipe: [],
};

const MOCK_RUN = {
  run_id: "run-2",
  contract_id: "ctr-1",
  contract_name: "Monthly Sales Contract",
  contract_version: 1,
  dataset_id: "ds-checks-1",
  filename: "feb_sales.csv",
  dataset_version: 0,
  executed_at: "2026-11-28T11:00:00Z",
  overall_status: "failed" as const,
  passed_rules_count: 0,
  failed_rules_count: 1,
  warning_rules_count: 0,
  total_rules_count: 1,
  summary_headline: "Validation failed: 1 blocking rule(s) failed.",
  important_issues: ["[ERROR] revenue non-negative: Min -25, Max 500 (1 violation(s))"],
  rule_results: [
    {
      rule_id: "r1",
      rule_name: "revenue non-negative",
      rule_type: "numeric_range" as const,
      column: "revenue",
      severity: "error" as const,
      passed: false,
      actual_result: "Min -25, Max 500 (1 violation(s))",
      expected_condition: "'revenue' numeric >= 0",
      affected_row_count: 1,
      flagged_row_numbers: [2],
      flagged_rows_truncated: false,
      details: "1 row(s) in 'revenue' fell outside expected bounds.",
    },
  ],
  schema_drift: {
    has_baseline: true,
    baseline_label: "jan_sales.csv",
    added_columns: ["region"],
    removed_columns: [],
    potential_renames: [],
    type_changes: [],
    missing_rate_increases: [],
    has_drift: true,
    summary: "Schema drift detected: 1 added.",
  },
  regression: {
    has_previous_run: true,
    previous_run_id: "run-1",
    previous_run_label: "jan_sales.csv (v0)",
    row_count_before: 4,
    row_count_after: 4,
    row_count_delta: 0,
    row_count_delta_pct: 0,
    missing_pct_before: 0,
    missing_pct_after: 0,
    missing_pct_delta: 0,
    duplicate_count_before: 0,
    duplicate_count_after: 0,
    duplicate_count_delta: 0,
    numeric_distribution_changes: [
      {
        column: "revenue",
        mean_before: 80,
        mean_after: 156.25,
        mean_shift_pct: 95.31,
        median_before: 75,
        median_after: 100,
        outlier_pct_before: 0,
        outlier_pct_after: 0,
        change_kind: "potential_data_error" as const,
        explanation: "Potential data error: 1 negative value(s) appeared where previous run had 0.",
      },
    ],
    kpi_changes: [
      {
        column: "revenue",
        sum_before: 320,
        sum_after: 625,
        sum_delta_pct: 95.31,
        mean_before: 80,
        mean_after: 156.25,
        mean_delta_pct: 95.31,
        note: "Total 320 -> 625 (+95.3%)",
      },
    ],
    summary: "Compared to jan_sales.csv (v0): rows +0, 1 potential error alert(s).",
  },
  row_count: 4,
  column_count: 3,
  missing_percentage: 0,
  duplicate_row_count: 0,
  linked_recipe_available: false,
};

describe("Data Quality Checks Page (Phase 5)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("displays overall validation status, rule failures, flagged rows, schema drift, and regression delta", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/health")) {
        return new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        );
      }
      if (url.includes("/datasets/")) {
        return new Response(JSON.stringify(MOCK_STATE), { status: 200 });
      }
      if (url.includes("/validate/")) {
        return new Response(JSON.stringify(MOCK_RUN), { status: 200 });
      }
      if (url.includes("/runs")) {
        return new Response(JSON.stringify({ contract_id: "ctr-1", contract_name: "Monthly Sales Contract", runs: [] }), { status: 200 });
      }
      if (url.includes("/contracts")) {
        return new Response(JSON.stringify({ contracts: [MOCK_CONTRACT] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<ChecksPage />);

    expect(await screen.findByRole("heading", { name: /^Data Quality Checks$/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Run Checks/i })).toBeInTheDocument();
    // Generated rules come from the current version; an uncleaned file points to the safe fixes.
    expect(screen.getByTestId("contract-source-note")).toHaveTextContent(/describe your file as uploaded/i);
    expect(screen.getByRole("link", { name: /Apply the safe fixes first/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/quality?datasetId=")
    );

    fireEvent.click(screen.getByRole("button", { name: /Run Checks/i }));

    expect(await screen.findByText(/Validation failed: 1 blocking rule\(s\) failed\./i)).toBeInTheDocument();
    expect(screen.getByText(/Schema drift detected: 1 added\./i)).toBeInTheDocument();
    expect(screen.getByText(/Total 320 -> 625/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /View 1 Flagged Row\(s\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Affected CSV row numbers: #2/i)).toBeInTheDocument();
    });
  });
});
