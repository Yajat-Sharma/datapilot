import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QualityPage from "@/app/quality/page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/quality",
  useSearchParams: () => new URLSearchParams("datasetId=ds-test-123"),
}));

const MOCK_STATE = {
  dataset_id: "ds-test-123",
  filename: "sales.csv",
  file_size_bytes: 1024,
  current_version: 0,
  can_undo: false,
  row_count: 5,
  column_count: 2,
  columns: ["region", "revenue"],
  preview_rows: [
    { region: " West ", revenue: 100 },
    { region: " West ", revenue: 100 },
    { region: "East", revenue: null },
    { region: "North", revenue: 150 },
    { region: "South", revenue: 200 },
  ],
  profile: {
    dataset_id: "ds-test-123",
    filename: "sales.csv",
    version: 0,
    row_count: 5,
    column_count: 2,
    total_cells: 10,
    missing_cell_count: 1,
    missing_percentage: 10.0,
    duplicate_row_count: 1,
    duplicate_percentage: 20.0,
    quality_score: 86.0,
    quality_grade: "Good" as const,
    score_breakdown: {
      completeness_score: 36.0,
      uniqueness_score: 20.0,
      outlier_score: 20.0,
      formatting_score: 10.0,
      formula_summary: "40 completeness + 25 uniqueness + 20 outliers + 15 formatting",
    },
    columns: [
      {
        name: "region",
        inferred_type: "categorical" as const,
        pandas_dtype: "object",
        total_count: 5,
        non_null_count: 5,
        missing_count: 0,
        missing_percentage: 0.0,
        unique_count: 4,
        whitespace_issue_count: 2,
        quality_status: "warning" as const,
        issues: ["2 value(s) with leading/trailing whitespace"],
        numeric_stats: null,
        top_categories: [{ value: " West ", count: 2, percentage: 40.0 }],
      },
      {
        name: "revenue",
        inferred_type: "numeric" as const,
        pandas_dtype: "float64",
        total_count: 5,
        non_null_count: 4,
        missing_count: 1,
        missing_percentage: 20.0,
        unique_count: 3,
        whitespace_issue_count: 0,
        quality_status: "needs_attention" as const,
        issues: ["1 missing value(s) (20.0%)"],
        numeric_stats: {
          mean: 137.5,
          median: 125.0,
          std: 47.87,
          min: 100.0,
          max: 200.0,
          q1: 100.0,
          q3: 162.5,
          iqr: 62.5,
          skewness: 0.9,
          outlier_lower_bound: 6.25,
          outlier_upper_bound: 256.25,
          outlier_count: 0,
          outlier_percentage: 0.0,
        },
        top_categories: [],
      },
    ],
    recommendations: [
      {
        id: "rec-remove-duplicates",
        operation_type: "remove_duplicates" as const,
        title: "Remove 1 duplicate row(s)",
        description: "Detected 1 duplicate row.",
        impact_summary: "Removes 1 duplicate row(s)",
        priority: "high" as const,
        column: null,
        suggested_params: {},
      },
    ],
  },
  history: [
    {
      version: 0,
      label: "Original Upload",
      created_at: "2026-11-28T10:00:00Z",
      row_count: 5,
      column_count: 2,
      quality_score: 86.0,
    },
  ],
};

describe("Data Quality Page (Phase 2)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders quality score, missing/duplicate metrics, recommendations, and preview comparison", async () => {
    const previewResponse = {
      dataset_id: "ds-test-123",
      filename: "sales.csv",
      is_preview: true,
      current_version: 0,
      can_undo: false,
      diff: {
        rows_before: 5,
        rows_after: 4,
        rows_removed: 1,
        columns_before: 2,
        columns_after: 2,
        columns_removed: 0,
        cells_changed: 0,
        total_affected_cells: 2,
        missing_cells_before: 1,
        missing_cells_after: 1,
        duplicate_rows_before: 1,
        duplicate_rows_after: 0,
        quality_score_before: 86.0,
        quality_score_after: 91.0,
        quality_score_delta: 5.0,
        operations_applied: [
          {
            operation_type: "remove_duplicates",
            description: "Removed 1 duplicate row(s)",
            cells_changed: 0,
            rows_removed: 1,
            columns_removed: 0,
          },
        ],
      },
      before_columns: ["region", "revenue"],
      before_preview_rows: MOCK_STATE.preview_rows,
      after_columns: ["region", "revenue"],
      after_preview_rows: MOCK_STATE.preview_rows.slice(1),
      after_profile: { ...MOCK_STATE.profile, row_count: 4, quality_score: 91.0 },
      history: MOCK_STATE.history,
    };

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(MOCK_STATE), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(previewResponse), { status: 200 }));

    render(<QualityPage />);

    expect(await screen.findByText(/Overall Health & Score Breakdown/i)).toBeInTheDocument();
    expect(screen.getByText("86")).toBeInTheDocument();
    expect(screen.getByText(/Remove 1 duplicate row\(s\)/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download Cleaned CSV/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/api/datasets/ds-test-123/export?version=0")
    );

    fireEvent.click(screen.getByRole("button", { name: /Queue Fix/i }));
    expect(screen.getByText(/Queued Operations \(1\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Preview Changes/i }));

    await waitFor(() => {
      expect(screen.getByText(/Dry-Run Preview: Before vs After/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/\(\+5\)/i)).toBeInTheDocument();
  });

  it("applies cleaning changes and enables undo back to the previous snapshot", async () => {
    const appliedResponse = {
      dataset_id: "ds-test-123",
      filename: "sales.csv",
      is_preview: false,
      current_version: 1,
      can_undo: true,
      diff: {
        rows_before: 5,
        rows_after: 4,
        rows_removed: 1,
        columns_before: 2,
        columns_after: 2,
        columns_removed: 0,
        cells_changed: 0,
        total_affected_cells: 2,
        missing_cells_before: 1,
        missing_cells_after: 1,
        duplicate_rows_before: 1,
        duplicate_rows_after: 0,
        quality_score_before: 86.0,
        quality_score_after: 91.0,
        quality_score_delta: 5.0,
        operations_applied: [
          {
            operation_type: "remove_duplicates",
            description: "Removed 1 duplicate row(s)",
            cells_changed: 0,
            rows_removed: 1,
            columns_removed: 0,
          },
        ],
      },
      before_columns: ["region", "revenue"],
      before_preview_rows: MOCK_STATE.preview_rows,
      after_columns: ["region", "revenue"],
      after_preview_rows: MOCK_STATE.preview_rows.slice(1),
      after_profile: { ...MOCK_STATE.profile, version: 1, row_count: 4, quality_score: 91.0 },
      history: [
        ...MOCK_STATE.history,
        {
          version: 1,
          label: "Removed 1 duplicate row(s)",
          created_at: "2026-11-28T10:01:00Z",
          row_count: 4,
          column_count: 2,
          quality_score: 91.0,
        },
      ],
    };

    const undoResponse = {
      ...appliedResponse,
      current_version: 0,
      can_undo: false,
      after_profile: MOCK_STATE.profile,
      history: MOCK_STATE.history,
    };

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(MOCK_STATE), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(appliedResponse), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(undoResponse), { status: 200 }));

    render(<QualityPage />);

    expect(await screen.findByText(/Overall Health & Score Breakdown/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Queue Fix/i }));
    fireEvent.click(screen.getByRole("button", { name: /Apply Cleaning/i }));

    expect(await screen.findByText(/Applied Snapshot \(v1\)/i)).toBeInTheDocument();
    const undoBtn = screen.getByRole("button", { name: /^Undo$/i });
    expect(undoBtn).toBeEnabled();

    fireEvent.click(undoBtn);
    expect(await screen.findByText(/Applied Snapshot \(v0\)/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Undo$/i })).toBeDisabled();
  });
});
