import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/dashboard/page";
import { invalidateEdaCache } from "@/lib/api";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("datasetId=ds-dash"),
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;

const numeric = (column: string, extra: object = {}) => ({
  column,
  count: 6,
  missing_count: 0,
  missing_percentage: 0,
  unique_count: 6,
  is_constant: false,
  sample_sufficiency: "sufficient",
  notes: [],
  mean: 50,
  median: 45,
  mode: null,
  mode_frequency: 1,
  std: 10,
  variance: 100,
  min: 10,
  max: 90,
  value_range: 80,
  q1: 30,
  q3: 70,
  iqr: 40,
  skewness: 0,
  kurtosis: 0,
  distribution: {
    shape: "approximately_symmetric",
    direction: "none",
    bins: [
      { label: "10 – 50", lower: 10, upper: 50, count: 3, percentage: 50 },
      { label: "50 – 90", lower: 50, upper: 90, count: 3, percentage: 50 },
    ],
  },
  outliers: {
    iqr_lower_bound: -30,
    iqr_upper_bound: 130,
    iqr_outlier_count: 0,
    iqr_outlier_percentage: 0,
    zscore_outlier_count: 0,
    sample_outliers: [],
    classification: "none",
    rationale: "",
  },
  ...extra,
});

const category = (column: string, frequencies: { value: string; count: number; percentage: number }[]) => ({
  column,
  inferred_type: "categorical",
  count: 6,
  missing_count: 0,
  missing_percentage: 0,
  unique_count: frequencies.length,
  cardinality_ratio: 0.3,
  cardinality_level: "low",
  mode: frequencies[0].value,
  mode_count: frequencies[0].count,
  mode_percentage: frequencies[0].percentage,
  frequencies,
});

const REPORT = {
  overview: {
    dataset_id: "ds-dash",
    filename: "sales.csv",
    version: 0,
    version_label: "Cleaned file",
    row_count: 6,
    column_count: 4,
    numeric_column_count: 2,
    categorical_column_count: 2,
    missing_cell_count: 0,
    missing_percentage: 0,
    duplicate_row_count: 0,
    available_versions: [],
    is_cleaned_file: true,
    warnings: [],
  },
  executive_summary: {
    dataset_overview: "A sales file.",
    domain_context: { domain: "sales", domain_label: "Sales", confidence: "high", matched_columns: {}, rationale: "" },
    headline_metrics: [
      { id: "m-total", label: "Total (revenue)", value_formatted: "300", source_column: "revenue", context: "Sum across 6 records" },
    ],
    key_findings: [],
    quality_observations: [],
    trends_and_patterns: [],
    next_steps: [],
    narrative_source: "deterministic",
    ai_fallback_reason: null,
  },
  numeric_analysis: [numeric("revenue"), numeric("order_id", { is_identifier: true })],
  categorical_analysis: [
    category("region", [
      { value: "North", count: 4, percentage: 66.7 },
      { value: "South", count: 2, percentage: 33.3 },
    ]),
    category("product", [
      { value: "Pro", count: 3, percentage: 50 },
      { value: "Starter", count: 3, percentage: 50 },
    ]),
  ],
  correlations: {
    numeric_columns: ["revenue"],
    pearson_matrix: [[1]],
    spearman_matrix: [[1]],
    top_relationships: [],
    excluded_columns: [],
    methodology_note: "",
  },
  relationships: {
    groupby_summaries: [
      {
        group_column: "region",
        metric_column: "revenue",
        total_groups: 2,
        groups: [
          { group_value: "South", count: 2, mean: 90, median: 90, std: null, min: 80, max: 100 },
          { group_value: "North", count: 4, mean: 30, median: 30, std: null, min: 10, max: 50 },
        ],
        note: "",
      },
    ],
    categorical_comparisons: [],
    methodology_note: "",
  },
};

const PRODUCT_GROUPBY = {
  group_column: "product",
  metric_column: "revenue",
  total_groups: 2,
  groups: [
    { group_value: "Pro", count: 3, mean: 80, median: 80, std: null, min: 60, max: 100 },
    { group_value: "Starter", count: 3, mean: 20, median: 20, std: null, min: 10, max: 30 },
  ],
  note: "",
};

const REVIEW = {
  ai_status: "done",
  verdict: "worth_checking",
  summary: "The totals hold up, but South rests on only 2 rows.",
  points: [
    { kind: "ok", text: "Region totals add up to 300." },
    { kind: "check", text: "South's average comes from 2 rows." },
  ],
  checks: [
    { id: "group_totals", label: "Group totals add up to the column total", passed: true, detail: null },
    { id: "shares", label: "Shares add up to 100%", passed: true, detail: null },
  ],
  model: "review-model",
  note: null,
  shared_summary: { file: { rows: 6 } },
};

function mockApi() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes("/health")) return json({ status: "ok", max_upload_mb: 25 });
    if (url.includes("/eda/groupby")) return json(PRODUCT_GROUPBY);
    if (url.includes("/eda/review")) return json(REVIEW);
    return json(REPORT);
  });
}

describe("Dashboard page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    invalidateEdaCache("ds-dash");
  });

  it("shows the cleaned file's key numbers and a ranked comparison driven by one control row", async () => {
    const fetchSpy = mockApi();
    render(<DashboardPage />);

    expect(await screen.findByText("Total (revenue)", {}, { timeout: 10000 })).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes("/eda?cleaned=true"))).toBe(true);
    expect(screen.getByText("Automatic copy")).toBeInTheDocument();

    // Totals are average × rows, ranked highest first: North 120, South 180 → South leads.
    const hero = screen.getByRole("region", { name: "Total revenue by region" });
    const bars = within(hero).getAllByRole("button", { name: /revenue/ });
    expect(bars[0]).toHaveAccessibleName(/^South: 180 total revenue/);
    expect(bars[1]).toHaveAccessibleName(/^North: 120 total revenue/);
    expect(screen.getByRole("region", { name: "Top region" })).toHaveTextContent("60% of the total");

    // ID columns are never offered as a number to chart.
    const numberSelect = screen.getByLabelText("Number to look at") as HTMLSelectElement;
    expect(Array.from(numberSelect.options).map((o) => o.value)).toEqual(["revenue"]);

    fireEvent.click(screen.getByRole("radio", { name: "Average" }));
    const averages = screen.getByRole("region", { name: "Average revenue by region" });
    expect(within(averages).getAllByRole("button", { name: /revenue/ })[0]).toHaveAccessibleName(/^South: 90/);

    fireEvent.click(screen.getByRole("button", { name: "Show table" }));
    expect(within(averages).getByRole("table")).toHaveTextContent("North");
    fireEvent.click(screen.getByRole("radio", { name: "Nonblank rows" }));
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("North");
    fireEvent.click(screen.getByRole("radio", { name: "Average" }));
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("South");
    expect(screen.getByRole("columnheader", { name: "Avg" })).toHaveAttribute("aria-sort", "descending");

    expect(screen.getByRole("link", { name: /Open Insights/ })).toHaveAttribute("href", "/eda?datasetId=ds-dash");
    expect(screen.queryByText(/v0/)).not.toBeInTheDocument();
  }, 15000);

  it("asks the server for a comparison it doesn't have yet", async () => {
    const fetchSpy = mockApi();
    render(<DashboardPage />);

    const split = (await screen.findByLabelText("Split by", {}, { timeout: 5000 })) as HTMLSelectElement;
    fireEvent.change(split, { target: { value: "product" } });

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Total revenue by product" })).toHaveTextContent("Pro")
    );
    const groupbyCall = fetchSpy.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/eda/groupby"));
    expect(groupbyCall).toContain("group_by=product");
    expect(groupbyCall).toContain("cleaned=true");
  }, 15000);

  it("runs the final check on request and only sends the chosen comparison, never rows", async () => {
    const fetchSpy = mockApi();
    render(<DashboardPage />);

    const review = await screen.findByRole("region", { name: "Double-check this page" }, { timeout: 5000 });
    expect(within(review).getByText(/never the rows of your file/)).toBeInTheDocument();
    // Nothing goes to the AI until the person asks.
    expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes("/eda/review"))).toBe(false);

    fireEvent.click(within(review).getByRole("button", { name: "Check with AI" }));
    expect(await within(review).findByText("Worth a look")).toBeInTheDocument();
    expect(within(review).getByText("South's average comes from 2 rows.")).toBeInTheDocument();
    expect(within(review).getByText("Automatic checks: 2 of 2 passed")).toBeInTheDocument();
    expect(within(review).getByText(/Reviewed by AI \(review-model\)/)).toBeInTheDocument();

    const call = fetchSpy.mock.calls.find((c) => String(c[0]).includes("/eda/review"))!;
    expect(String(call[0])).toContain("cleaned=true");
    expect((call[1] as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ metric: "revenue", group_by: "region" });

    // Changing the charts marks the old result as out of date.
    fireEvent.change(screen.getByLabelText("Split by"), { target: { value: "product" } });
    expect(within(review).getByText(/You changed the charts since this check/)).toBeInTheDocument();
    expect(within(review).getByRole("button", { name: "Check again" })).toBeInTheDocument();
  }, 15000);
});
