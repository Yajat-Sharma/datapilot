import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActionChoiceView } from "@/components/ActionChoiceView";

const SAMPLE_STATE = {
  dataset_id: "ds-choice-1",
  filename: "orders.csv",
  file_size_bytes: 2048,
  current_version: 0,
  can_undo: false,
  row_count: 100,
  column_count: 3,
  columns: ["order_id", "region", "total"],
  preview_rows: [{ order_id: 1, region: "West", total: 49.5 }],
  profile: {
    dataset_id: "ds-choice-1",
    filename: "orders.csv",
    version: 0,
    row_count: 100,
    column_count: 3,
    total_cells: 300,
    missing_cell_count: 4,
    missing_percentage: 1.33,
    duplicate_row_count: 2,
    duplicate_percentage: 2.0,
    quality_score: 94.0,
    quality_grade: "Excellent" as const,
    score_breakdown: {
      completeness_score: 39.4,
      uniqueness_score: 24.5,
      outlier_score: 20.0,
      formatting_score: 15.0,
      formula_summary: "40+25+20+15",
    },
    columns: [],
    recommendations: [
      {
        id: "rec-dup",
        operation_type: "remove_duplicates" as const,
        title: "Remove 2 duplicate row(s)",
        description: "Duplicates detected",
        impact_summary: "Removes 2 rows",
        priority: "high" as const,
        column: null,
        suggested_params: {},
      },
    ],
  },
  history: [],
};

describe("Screen 3 — Choose Your Action", () => {
  it("renders Clean My Data and Explore Insights options with links and optional row preview", () => {
    render(<ActionChoiceView datasetState={SAMPLE_STATE} pdfOnlyResult={null} />);

    expect(
      screen.getByRole("heading", { name: /What would you like to do with your data\?/i })
    ).toBeInTheDocument();

    const cleanLink = screen.getByRole("link", { name: /Clean My Data/i });
    const exploreLink = screen.getByRole("link", { name: /Explore Insights/i });
    const dashboardLink = screen.getByRole("link", { name: /Graphs & Insights Dashboard/i });

    expect(cleanLink).toHaveAttribute("href", "/quality?datasetId=ds-choice-1");
    expect(exploreLink).toHaveAttribute("href", "/eda?datasetId=ds-choice-1");
    expect(dashboardLink).toHaveAttribute("href", "/dashboard?datasetId=ds-choice-1");

    // Expandable 10-row preview preserves Phase 1 inspection without cluttering Screen 3
    fireEvent.click(screen.getByRole("button", { name: /Preview rows/i }));
    expect(screen.getByText("West")).toBeInTheDocument();
  });

  it("says how the file was read, without opening the preview", () => {
    const notes = [
      "Skipped 1 title line above the column names.",
      "Left out 1 total/subtotal row so sums and averages aren't counted twice.",
    ];
    render(<ActionChoiceView datasetState={{ ...SAMPLE_STATE, notes }} pdfOnlyResult={null} />);
    for (const note of notes) expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("renders extracted text view cleanly when a text-only PDF has no tables", () => {
    render(
      <ActionChoiceView
        datasetState={null}
        pdfOnlyResult={{
          source_type: "pdf",
          dataset_id: null,
          filename: "memo.pdf",
          file_size_bytes: 4096,
          page_count: 2,
          table_count: 0,
          has_tables: false,
          is_scanned: false,
          word_count: 42,
          extracted_text_preview: "Executive summary of annual product metrics.",
          row_count: 0,
          column_count: 0,
          columns: [],
          preview_rows: [],
        }}
      />
    );

    expect(screen.getByText("memo.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Executive summary of annual product metrics/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download Extracted Text/i })).toBeInTheDocument();
  });
});
