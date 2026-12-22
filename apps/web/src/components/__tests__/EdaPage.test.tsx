import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EdaPage from "@/app/eda/page";
import { invalidateEdaCache } from "@/lib/api";

vi.mock("next/navigation", () => ({
  usePathname: () => "/eda",
  useSearchParams: () => new URLSearchParams("datasetId=ds-eda-123"),
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;

const MOCK_EDA_V1 = {
  overview: {
    dataset_id: "ds-eda-123",
    filename: "sales_metrics.csv",
    version: 1,
    version_label: "Removed 1 duplicate row(s)",
    row_count: 10,
    column_count: 3,
    numeric_column_count: 2,
    categorical_column_count: 1,
    missing_cell_count: 0,
    missing_percentage: 0.0,
    duplicate_row_count: 0,
    available_versions: [
      {
        version: 0,
        label: "Original Upload",
        created_at: "2026-11-28T10:00:00Z",
        row_count: 11,
        column_count: 3,
        quality_score: 90.0,
      },
      {
        version: 1,
        label: "Removed 1 duplicate row(s)",
        created_at: "2026-11-28T10:02:00Z",
        row_count: 10,
        column_count: 3,
        quality_score: 98.0,
      },
    ],
    warnings: [],
  },
  executive_summary: {
    dataset_overview:
      "This sales dataset ('sales_metrics.csv', version v1) contains 10 records across 3 columns (2 numeric and 1 text/category columns).",
    domain_context: {
      domain: "sales" as const,
      domain_label: "Sales Dataset",
      confidence: "high" as const,
      matched_columns: { revenue: "revenue", product: "product" },
      rationale: "Identified sales and product columns.",
    },
    headline_metrics: [
      {
        id: "metric-total-revenue",
        label: "Total (revenue)",
        value_formatted: "725",
        source_column: "revenue",
        context: "Sum across 10 records",
      },
      {
        id: "metric-avg-order",
        label: "Average (revenue)",
        value_formatted: "72.5",
        source_column: "revenue",
        context: "Mean value per record",
      },
    ],
    key_findings: [
      {
        id: "finding-relationship",
        category: "relationship" as const,
        confidence_type: "possible_interpretation" as const,
        headline: "units and revenue move together",
        plain_explanation:
          "These two columns show a strong link moving in the same direction. Moving together does not prove causation.",
        supporting_values: ["Correlation: 0.992", "Paired rows: 10"],
        technical_explanation: "Pearson r = 0.992, Spearman ρ = 0.985 (n = 10).",
      },
    ],
    quality_observations: ["No missing or blank values were detected in any column."],
    trends_and_patterns: ["'units' and 'revenue' show a strong positive association."],
    next_steps: ["Export the Insights Report (.md or .json) to share your findings."],
    narrative_source: "deterministic" as const,
    ai_fallback_reason: null,
  },
  numeric_analysis: [
    {
      column: "units",
      count: 10,
      missing_count: 0,
      missing_percentage: 0.0,
      unique_count: 10,
      is_constant: false,
      sample_sufficiency: "sufficient" as const,
      notes: ["All non-null values appear once (no dominant mode)."],
      mean: 5.5,
      median: 5.5,
      mode: 1.0,
      mode_frequency: 1,
      std: 3.0277,
      variance: 9.1667,
      min: 1.0,
      max: 10.0,
      value_range: 9.0,
      q1: 3.25,
      q3: 7.75,
      iqr: 4.5,
      skewness: 0.0,
      kurtosis: -1.2,
      distribution: {
        shape: "approximately_symmetric" as const,
        direction: "none" as const,
        bins: [
          { label: "1 – 5.5", lower: 1.0, upper: 5.5, count: 5, percentage: 50.0 },
          { label: "5.5 – 10", lower: 5.5, upper: 10.0, count: 5, percentage: 50.0 },
        ],
      },
      outliers: {
        iqr_lower_bound: -3.5,
        iqr_upper_bound: 14.5,
        iqr_outlier_count: 0,
        iqr_outlier_percentage: 0.0,
        zscore_outlier_count: 0,
        sample_outliers: [],
        classification: "none" as const,
        rationale: "No observations fell outside the 1.5×IQR fence.",
      },
    },
    {
      column: "revenue",
      count: 10,
      missing_count: 0,
      missing_percentage: 0.0,
      unique_count: 10,
      is_constant: false,
      sample_sufficiency: "sufficient" as const,
      notes: [],
      mean: 72.5,
      median: 72.5,
      mode: 50.0,
      mode_frequency: 1,
      std: 15.14,
      variance: 229.17,
      min: 50.0,
      max: 95.0,
      value_range: 45.0,
      q1: 61.25,
      q3: 83.75,
      iqr: 22.5,
      skewness: 0.0,
      kurtosis: -1.2,
      distribution: {
        shape: "approximately_symmetric" as const,
        direction: "none" as const,
        bins: [{ label: "50 – 95", lower: 50.0, upper: 95.0, count: 10, percentage: 100.0 }],
      },
      outliers: {
        iqr_lower_bound: 27.5,
        iqr_upper_bound: 117.5,
        iqr_outlier_count: 0,
        iqr_outlier_percentage: 0.0,
        zscore_outlier_count: 0,
        sample_outliers: [],
        classification: "none" as const,
        rationale: "No outliers.",
      },
    },
  ],
  categorical_analysis: [
    {
      column: "product",
      inferred_type: "categorical",
      count: 10,
      missing_count: 0,
      missing_percentage: 0.0,
      unique_count: 2,
      cardinality_ratio: 0.2,
      cardinality_level: "binary" as const,
      mode: "Pro",
      mode_count: 6,
      mode_percentage: 60.0,
      frequencies: [
        { value: "Pro", count: 6, percentage: 60.0 },
        { value: "Starter", count: 4, percentage: 40.0 },
      ],
    },
  ],
  correlations: {
    numeric_columns: ["units", "revenue"],
    pearson_matrix: [
      [1.0, 0.992],
      [0.992, 1.0],
    ],
    spearman_matrix: [
      [1.0, 0.985],
      [0.985, 1.0],
    ],
    top_relationships: [
      {
        column_a: "units",
        column_b: "revenue",
        pearson_r: 0.992,
        spearman_rho: 0.985,
        pair_count: 10,
        strength: "strong" as const,
        direction: "positive" as const,
      },
    ],
    excluded_columns: [],
    methodology_note: "Correlation measures statistical association only and never proves causation.",
  },
  relationships: {
    groupby_summaries: [
      {
        group_column: "product",
        metric_column: "revenue",
        total_groups: 2,
        groups: [
          { group_value: "Pro", count: 6, mean: 80.0, median: 80.0, std: 10.0, min: 65.0, max: 95.0 },
          { group_value: "Starter", count: 4, mean: 60.0, median: 60.0, std: 8.0, min: 50.0, max: 70.0 },
        ],
        note: "Showing all 2 group(s).",
      },
    ],
    categorical_comparisons: [],
    methodology_note: "GroupBy aggregations describe observed associations only.",
  },
};

const OPERATIONAL_REPORT = {
  ...MOCK_EDA_V1,
  executive_summary: {
    ...MOCK_EDA_V1.executive_summary,
    domain_context: {
      domain: "operational" as const,
      domain_label: "Operational Dataset",
      confidence: "high" as const,
      matched_columns: { work_item: "ticket_id", timing: "resolution_hours", status: "status" },
      rationale: "Identified operational workflow columns.",
    },
    headline_metrics: [
      {
        id: "metric-op-timing",
        label: "Average (resolution_hours)",
        value_formatted: "7",
        source_column: "resolution_hours",
        context: "Median 7 (max 12)",
      },
    ],
  },
  numeric_analysis: [
    ...MOCK_EDA_V1.numeric_analysis,
    {
      ...MOCK_EDA_V1.numeric_analysis[0],
      column: "constant_flag",
      is_constant: true,
      unique_count: 1,
      distribution: { shape: "constant" as const, direction: "none" as const, bins: [] },
    },
  ],
  categorical_analysis: [
    ...MOCK_EDA_V1.categorical_analysis,
    {
      column: "ticket_id",
      inferred_type: "text",
      count: 10,
      missing_count: 0,
      missing_percentage: 0,
      unique_count: 10,
      cardinality_ratio: 1.0,
      cardinality_level: "identifier_like" as const,
      mode: "T-1",
      mode_count: 1,
      mode_percentage: 10.0,
      frequencies: [{ value: "T-1", count: 1, percentage: 10.0 }],
    },
  ],
};


const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 };
const CLEANED_REPORT = {
  ...MOCK_EDA_V1,
  overview: { ...MOCK_EDA_V1.overview, version: 0, version_label: "Cleaned file", is_cleaned_file: true },
};

function mockApi(report: object = CLEANED_REPORT, byVersion: Record<string, object> = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes("/health")) return json(HEALTH);
    const version = /version=(\d+)/.exec(url)?.[1];
    if (version && byVersion[version]) return json(byVersion[version]);
    return json(report);
  });
}

describe("Explore Insights page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // The page caches reports in memory for a couple of minutes; start each test fresh.
    invalidateEdaCache("ds-eda-123");
  });

  it("shows a simple summary, findings and charts, with technical detail closed in Advanced insights", async () => {
    const fetchSpy = mockApi();
    render(<EdaPage />);

    expect(await screen.findByRole("heading", { name: /Your data at a glance/i })).toBeInTheDocument();
    expect(screen.getByText("725")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /What we found/i })).toBeInTheDocument();
    expect(
      within(screen.getByRole("tabpanel")).getByRole("heading", { name: /units and revenue move together/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /See what we found/i })).toHaveTextContent("1 thing worth knowing");
    expect(screen.getByText("Worth checking")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /^Charts$/i }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/Most common values/i)).toBeInTheDocument();
    expect(screen.getByText(/'Pro' is the most common value at 60%/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download summary \(Word\)/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/api/datasets/ds-eda-123/eda/report.docx?cleaned=true")
    );
    expect(screen.getByText("Cleaned file")).toBeInTheDocument();

    // Insights describe the cleaned file by default.
    expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes("/eda?cleaned=true"))).toBe(true);

    // Technical things are hidden until Advanced insights is opened.
    expect(screen.queryByText(/Technical explanation/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pearson r = 0.992/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Statistical Summary$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\.json/i })).not.toBeInTheDocument();

    // Advanced insights is the last section on the page.
    const advanced = screen.getByRole("button", { name: /Advanced insights/i });
    const sections = screen.getByRole("main").querySelectorAll("section");
    expect(sections[sections.length - 1]).toContainElement(advanced);

    fireEvent.click(advanced);
    expect(
      await screen.findByRole("heading", { name: /^Statistical Summary$/i }, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByText(/Pearson r = 0.992/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download full data \(\.json\)/i })).toBeInTheDocument();
    const spearmanTab = await screen.findByRole("tab", { name: /Spearman/i }, { timeout: 5000 });
    fireEvent.click(spearmanTab);
    expect(spearmanTab).toHaveAttribute("aria-selected", "true");
  }, 15000);

  it("lets Advanced insights switch to the original upload", async () => {
    const original = {
      ...MOCK_EDA_V1,
      overview: { ...MOCK_EDA_V1.overview, version: 0, version_label: "Original Upload", row_count: 11 },
      executive_summary: {
        ...MOCK_EDA_V1.executive_summary,
        dataset_overview: "This sales dataset ('sales_metrics.csv') contains 11 records across 3 columns.",
      },
    };
    const fetchSpy = mockApi(CLEANED_REPORT, { "0": original });
    render(<EdaPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Advanced insights/i }));
    const select = screen.getByLabelText(/Which file to look at/i) as HTMLSelectElement;
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Cleaned file (recommended)",
      "Original upload (11 rows)",
      "Custom cleaned file, step 1: Removed 1 duplicate row(s)",
    ]);
    fireEvent.change(select, { target: { value: "0" } });

    await waitFor(() => expect(screen.getByText(/contains 11 records/i)).toBeInTheDocument());
    expect(screen.getByText("Original upload")).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes("version=0"))).toBe(true);
  });

  it("walks through findings one at a time with a picture of the data", async () => {
    const report = {
      ...CLEANED_REPORT,
      categorical_analysis: [
        ...CLEANED_REPORT.categorical_analysis,
        { ...MOCK_EDA_V1.categorical_analysis[0], column: "Order ID", cardinality_level: "identifier_like", mode_count: 1 },
      ],
      executive_summary: {
        ...CLEANED_REPORT.executive_summary,
        key_findings: [
          ...CLEANED_REPORT.executive_summary.key_findings,
          {
            ...CLEANED_REPORT.executive_summary.key_findings[0],
            id: "finding-cat-Order ID",
            headline: "Most common 'Order ID' is 'OD1'",
          },
          {
            id: "finding-cat-product",
            category: "trend" as const,
            confidence_type: "confirmed_fact" as const,
            headline: "Most common 'product' is 'Pro'",
            plain_explanation: "'Pro' accounts for 60% of rows.",
            supporting_values: ["Share: 60%"],
            technical_explanation: null,
          },
        ],
      },
    };
    mockApi(report);
    render(<EdaPage />);

    const tabs = await screen.findAllByRole("tab", { name: /units and revenue|Most common 'product'/i });
    expect(tabs).toHaveLength(2);
    expect(screen.queryByText(/Most common 'Order ID'/)).not.toBeInTheDocument();
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 read")).toBeInTheDocument();
    expect(screen.getByText("Start here")).toBeInTheDocument();
    expect(screen.getByText("1 finding left to read.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Next finding/i }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByRole("heading", { name: /Most common 'product' is 'Pro'/i })).toBeInTheDocument();
    expect(within(panel).getByRole("list", { name: /Most common values in 'product'/i })).toHaveTextContent("Starter");
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    // The path ticks off what has been read and points on to the charts.
    expect(screen.getByText("2 of 2 read")).toBeInTheDocument();
    expect(within(tabs[0]).getByLabelText("Read")).toBeInTheDocument();
    expect(screen.queryByText("Start here")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All read\. Next: explore the charts/i })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: /See the numbers/i }));
    expect(within(panel).getByText("Share: 60%")).toBeInTheDocument();

    fireEvent.click(tabs[0]);
    expect(within(screen.getByRole("tabpanel")).getByRole("heading", { name: /units and revenue/i })).toBeInTheDocument();
  });

  it("leaves ID and constant columns out of the charts", async () => {
    mockApi(OPERATIONAL_REPORT);
    render(<EdaPage />);
    await screen.findByRole("heading", { name: /^Charts$/i }, { timeout: 4000 });
    expect(screen.getByRole("main")).toHaveTextContent(
      "Not charted (IDs or same value everywhere): constant_flag, ticket_id"
    );
  });
});
