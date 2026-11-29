import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EdaPage from "@/app/eda/page";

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

describe("Explore Insights Page — Phase 4 Three-Level Experience", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows Executive Summary by default and keeps Explore & Advanced collapsed until expanded", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(MOCK_EDA_V1), { status: 200 }));

    render(<EdaPage />);

    // Level 1 (DEFAULT): Executive Summary visible immediately
    expect(await screen.findByRole("heading", { name: /^Executive Summary$/i })).toBeInTheDocument();
    expect(screen.getByText("Sales Dataset")).toBeInTheDocument();
    expect(screen.getByText("725")).toBeInTheDocument();
    expect(screen.getByText(/units and revenue move together/i)).toBeInTheDocument();
    expect(screen.getByText(/Technical explanation/i)).toBeInTheDocument();

    // Level 2 & Level 3 hidden by default
    expect(screen.queryByRole("heading", { name: /^Smart Visualizations$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Statistical Summary$/i })).not.toBeInTheDocument();

    // Expand Level 2 (EXPLORE)
    fireEvent.click(screen.getByRole("button", { name: /Explore Visuals & Groups/i }));
    expect(screen.getByRole("heading", { name: /^Smart Visualizations$/i })).toBeInTheDocument();
    expect(screen.getByText(/Category Share \(Frequency Bar Chart\)/i)).toBeInTheDocument();
    expect(screen.getByText(/'Pro' is the most common value at 60%/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Observed difference only — does not prove causation/i)
    ).toBeInTheDocument();

    // Expand Level 3 (ADVANCED)
    fireEvent.click(screen.getByRole("button", { name: /Show Advanced Statistics/i }));
    expect(screen.getByRole("heading", { name: /^Statistical Summary$/i })).toBeInTheDocument();

    const spearmanTab = screen.getByRole("tab", { name: /Spearman/i });
    fireEvent.click(spearmanTab);
    expect(spearmanTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText("0.985").length).toBeGreaterThanOrEqual(1);
  });

  it("switches analyzed snapshot version when user selects an earlier version", async () => {
    const mockV0 = {
      ...MOCK_EDA_V1,
      overview: {
        ...MOCK_EDA_V1.overview,
        version: 0,
        version_label: "Original Upload",
        row_count: 11,
      },
      executive_summary: {
        ...MOCK_EDA_V1.executive_summary,
        dataset_overview:
          "This sales dataset ('sales_metrics.csv', version v0) contains 11 records across 3 columns.",
      },
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(MOCK_EDA_V1), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(mockV0), { status: 200 }));

    render(<EdaPage />);

    const versionSelect = (await screen.findByLabelText(/^Version$/i)) as HTMLSelectElement;
    fireEvent.change(versionSelect, { target: { value: "0" } });

    await waitFor(() => {
      expect(screen.getByText(/version v0\) contains 11 records/i)).toBeInTheDocument();
    });
    expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes("version=0"))).toBe(true);
  });

  it("skips identifier-like and constant columns in Smart Visualizations and supports operational datasets", async () => {
    const operationalReport = {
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

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(operationalReport), { status: 200 }));

    render(<EdaPage />);

    expect(await screen.findByText("Operational Dataset")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Explore Visuals & Groups/i }));
    expect(screen.getByText(/Skipped 2 ID\/constant column\(s\): constant_flag, ticket_id/i)).toBeInTheDocument();
  });
});
