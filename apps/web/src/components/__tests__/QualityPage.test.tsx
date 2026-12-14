import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 };

const DUP_DIFF = {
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
};

const AUTO_CLEAN = {
  dataset_id: "ds-test-123",
  filename: "sales.csv",
  source_format: "csv",
  quality_score_before: 61.4,
  quality_score_after: 96.2,
  quality_grade_after: "Excellent",
  score_breakdown_after: {
    completeness_score: 40,
    uniqueness_score: 25,
    outlier_score: 16.2,
    formatting_score: 15,
    formula_summary: "",
  },
  diff: {
    ...DUP_DIFF,
    cells_changed: 3,
    missing_cells_after: 0,
    quality_score_before: 61.4,
    quality_score_after: 96.2,
  },
  fixes: ["Removed 1 duplicate row(s)", "Filled 1 missing cell(s) in revenue using median"],
  after_columns: ["region", "revenue"],
  after_preview_rows: [
    { region: "West", revenue: 100 },
    { region: "East", revenue: 125 },
  ],
};

const APPLIED = {
  dataset_id: "ds-test-123",
  filename: "sales.csv",
  is_preview: false,
  current_version: 1,
  can_undo: true,
  diff: DUP_DIFF,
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

function mockApi(overrides: { state?: object; autoClean?: object } = {}) {
  const state = overrides.state ?? MOCK_STATE;
  const autoClean = overrides.autoClean ?? AUTO_CLEAN;
  const undone = {
    ...APPLIED,
    current_version: 0,
    can_undo: false,
    after_profile: MOCK_STATE.profile,
    history: MOCK_STATE.history,
  };
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes("/health")) return json(HEALTH);
    if (url.includes("/rows?"))
      return json({
        dataset_id: "ds-test-123",
        columns: ["region", "revenue"],
        rows: [
          { region: "West", revenue: 100 },
          { region: "East", revenue: 125 },
        ],
        offset: 0,
        total_rows: 2,
      });
    if (url.includes("/auto-clean")) return json(autoClean);
    if (url.includes("/clean/preview")) return json({ ...APPLIED, is_preview: true, current_version: 0 });
    if (url.includes("/clean/apply")) return json(APPLIED);
    if (url.includes("/undo") || url.includes("/reset")) return json(undone);
    if (url.includes("/recipe"))
      return json({
        dataset_id: "ds-test-123",
        filename: "sales.csv",
        current_version: 1,
        operations: [],
        python_script: "",
        summary: "",
      });
    return json(state);
  });
}

describe("Clean My Data page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("leads with the cleaned file download, then a simple health score", async () => {
    mockApi();
    render(<QualityPage />);

    const download = await screen.findByRole("link", { name: /Download cleaned CSV/i });
    expect(download).toHaveAttribute(
      "href",
      expect.stringContaining("/api/datasets/ds-test-123/auto-clean/export")
    );
    expect(screen.getByText(/Removed 1 repeated row · Filled 1 empty cell · Tidied 2 values/i)).toBeInTheDocument();
    expect(screen.getByText("96")).toBeInTheDocument();
    expect(screen.getByText(/Up from 61 before cleaning/i)).toBeInTheDocument();
    expect(screen.getByText(/ready to use for reports/i)).toBeInTheDocument();
    expect(screen.getByText("No empty cells")).toBeInTheDocument();
    expect(screen.getByText(/A few numbers are much higher or lower/i)).toBeInTheDocument();

    // The download comes before the score on the page.
    const score = screen.getByRole("heading", { name: /Overall health score/i });
    expect(download.compareDocumentPosition(score) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The old detail panels are gone.
    expect(screen.queryByText(/Quick Fixes/i)).not.toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).queryByRole("link", { name: /Quality Checks/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Score Breakdown/i)).not.toBeInTheDocument();

    // The whole cleaned file can be looked through before downloading it.
    fireEvent.click(screen.getByRole("button", { name: /Preview cleaned file/i }));
    expect(await screen.findByRole("columnheader", { name: "revenue" })).toBeInTheDocument();
    expect(screen.getByText("East")).toBeInTheDocument();
    expect(screen.getByText(/Showing 2 of 2 rows/i)).toBeInTheDocument();
    expect(screen.getByText(/Filled 1 missing cell\(s\) in revenue using median/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Close preview/i }));
    expect(screen.queryByRole("columnheader", { name: "revenue" })).not.toBeInTheDocument();
  });

  it("offers a cleaned PDF when the upload was a PDF", async () => {
    mockApi({
      state: { ...MOCK_STATE, filename: "report.pdf" },
      autoClean: { ...AUTO_CLEAN, filename: "report.pdf", source_format: "pdf" },
    });
    render(<QualityPage />);

    expect(await screen.findByRole("link", { name: /Download cleaned PDF/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/auto-clean/export?format=pdf")
    );
  });

  it("applies only the chosen custom fix and shows the custom cleaned file below", async () => {
    mockApi();
    render(<QualityPage />);

    await screen.findByRole("link", { name: /Download cleaned CSV/i });
    expect(screen.queryByText(/Custom cleaned file/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add Operation/i }));
    expect(screen.getByText(/Queued Operations \(1\)/i)).toBeInTheDocument();
    // Nothing can be committed until the exact queue has been previewed.
    expect(screen.getByRole("button", { name: /Apply Cleaning/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Preview Changes/i }));
    expect(await screen.findByText(/Dry-Run Preview: Before vs After/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Apply Cleaning/i })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Apply Cleaning/i }));

    expect(await screen.findByRole("heading", { name: /Custom cleaned file/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download custom CSV/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/api/datasets/ds-test-123/export?version=1")
    );
    const customCard = screen.getByRole("heading", { name: /Custom cleaned file/i }).closest("section");
    expect(customCard).toHaveTextContent(/What changed: Removed 1 duplicate row\(s\)/);
    // The one-click file stays the same download.
    expect(screen.getByRole("link", { name: /Download cleaned CSV/i })).toBeInTheDocument();

    // Reset is destructive, so it asks first and can be backed out of.
    fireEvent.click(screen.getByRole("button", { name: /Reset to Original/i }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/can.t be undone/i);
    fireEvent.click(screen.getByRole("button", { name: /Keep versions/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /Custom cleaned file/i })).not.toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: /^Undo$/i })).toBeDisabled();
  });

  it("only offers columns that fit the chosen fix and shows errors inside the custom section", async () => {
    const spy = mockApi();
    render(<QualityPage />);
    await screen.findByRole("link", { name: /Download cleaned CSV/i });

    fireEvent.change(screen.getByLabelText("Operation"), { target: { value: "fill_missing_numeric" } });
    const columnSelect = screen.getByLabelText("Target Column");
    const options = within(columnSelect).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["revenue (1 empty)"]);

    fireEvent.change(screen.getByLabelText("Operation"), { target: { value: "trim_whitespace" } });
    fireEvent.click(screen.getByLabelText(/Apply to all text columns/i));
    expect(within(screen.getByLabelText("Target Column")).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "region",
    ]);

    spy.mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/clean/preview")) {
        return new Response(JSON.stringify({ detail: "Something went wrong with that column." }), {
          status: 422,
        });
      }
      return new Response(JSON.stringify(MOCK_STATE), { status: 200 });
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Operation/i }));
    fireEvent.click(screen.getByRole("button", { name: /Preview Changes/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/That change couldn.t be made/);
    const workbench = screen.getByRole("heading", { name: /Custom Cleaning/i }).closest("section");
    expect(workbench).toContainElement(alert);
  });
});
