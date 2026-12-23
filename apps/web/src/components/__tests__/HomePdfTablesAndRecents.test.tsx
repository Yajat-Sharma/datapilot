import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";
import { RecentAnalysesSection } from "@/components/RecentAnalysesSection";
import { loadRecentAnalyses, saveRecentAnalysis } from "@/lib/recentAnalyses";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/",
}));

const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 25 };
const TABLES = {
  tables: [
    {
      index: 0,
      name: "Table 1 (page 1)",
      first_page: 1,
      last_page: 1,
      row_count_estimate: 2,
      column_count: 2,
      columns: ["City", "Sales"],
    },
    {
      index: 1,
      name: "Table 2 (pages 1-2)",
      first_page: 1,
      last_page: 2,
      row_count_estimate: 6,
      column_count: 4,
      columns: ["Code", "Qty", "Price", "Total"],
    },
  ],
  default_table: 1,
};

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
}

function pdfResponse(id: string, tableName: string | null) {
  return {
    source_type: "pdf",
    dataset_id: id,
    filename: "statement.pdf",
    file_size_bytes: 8,
    page_count: 2,
    table_count: 2,
    has_tables: true,
    is_scanned: false,
    word_count: 10,
    extracted_text_preview: "",
    row_count: 2,
    column_count: 2,
    columns: ["City", "Sales"],
    preview_rows: [],
    table_index: 0,
    table_name: tableName,
  };
}

function followUps(url: string, id: string): Response | null {
  if (url.includes("/rows?")) return new Response(JSON.stringify({ rows: [{ City: "Paris", Sales: 1 }] }));
  if (url.endsWith(`/api/datasets/${id}`)) return new Response(JSON.stringify({ dataset_id: id }));
  if (url.endsWith("/profile")) return new Response(JSON.stringify({ dataset_id: id }));
  if (url.includes("/eda")) return new Response(JSON.stringify({ overview: { dataset_id: id } }));
  return null;
}

function pickPdf(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(["%PDF-1.4"], "statement.pdf", { type: "application/pdf" })] },
  });
}

describe("PDF table picker", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    mockPush.mockReset();
    vi.restoreAllMocks();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("lists a PDF's tables, defaults to the largest, and uploads the chosen one", async () => {
    let uploadedTable: FormDataEntryValue | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/upload/pdf/tables")) return new Response(JSON.stringify(TABLES));
      if (url.endsWith("/api/upload/pdf")) {
        uploadedTable = (init?.body as FormData).get("table");
        return new Response(JSON.stringify(pdfResponse("ds-p", "Table 1 (page 1)")));
      }
      return followUps(url, "ds-p") ?? new Response("{}", { status: 404 });
    });

    const { container } = render(<HomePage />);
    pickPdf(container);

    const select = (await screen.findByLabelText(/Table to analyze/i)) as HTMLSelectElement;
    expect(select.value).toBe("1");
    expect(screen.getByRole("option", { name: /Table 2 \(pages 1-2\) · Code, Qty, Price, …/ })).toBeInTheDocument();
    expect(screen.getByText(/This PDF has 2 tables/i)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "0" } });

    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-p"));
    expect(uploadedTable).toBe("0");
    expect(loadRecentAnalyses()[0].table_name).toBe("Table 1 (page 1)");
  });

  it("shows no picker for a one-table PDF, and still analyzes when listing fails", async () => {
    let uploadedTable: FormDataEntryValue | null = "unset";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/upload/pdf/tables"))
        return new Response(JSON.stringify({ detail: "boom" }), { status: 500 });
      if (url.endsWith("/api/upload/pdf")) {
        uploadedTable = (init?.body as FormData).get("table");
        return new Response(JSON.stringify(pdfResponse("ds-q", null)));
      }
      return followUps(url, "ds-q") ?? new Response("{}", { status: 404 });
    });

    const { container } = render(<HomePage />);
    pickPdf(container);

    const analyze = screen.getByRole("button", { name: /Analyze my file/i });
    await waitFor(() => expect(screen.queryByText(/Looking for tables/i)).not.toBeInTheDocument());
    expect(screen.queryByLabelText(/Table to analyze/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(analyze);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-q"));
    expect(uploadedTable).toBeNull(); // the server picks the largest table
  });
});

describe("Recent analyses keep sheets and tables apart", () => {
  beforeEach(() => window.localStorage.clear());

  const upload = (sheet: string | null, id: string) => ({
    dataset_id: id,
    filename: "pack.xlsx",
    file_size_bytes: 2048,
    row_count: 10,
    column_count: 3,
    columns: ["a", "b", "c"],
    preview_rows: [],
    sheet_name: sheet,
  });

  it("stores two sheets of one workbook as two entries, each labelled with its sheet", () => {
    saveRecentAnalysis(upload("Orders", "ds-1"));
    saveRecentAnalysis(upload("Returns", "ds-2"));
    // Re-analyzing the same sheet replaces its entry instead of adding another.
    saveRecentAnalysis(upload("Orders", "ds-3"));

    const items = loadRecentAnalyses();
    expect(items.map((item) => [item.sheet_name, item.dataset_id])).toEqual([
      ["Orders", "ds-3"],
      ["Returns", "ds-2"],
    ]);

    render(<RecentAnalysesSection items={items} onSelect={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("Sheet: Orders")).toBeInTheDocument();
    expect(screen.getByText("Sheet: Returns")).toBeInTheDocument();
  });

  it("labels a PDF entry with its table and leaves single-part files unlabelled", () => {
    saveRecentAnalysis({ ...upload(null, "ds-4"), filename: "statement.pdf", table_name: "Table 2 (page 3)" });
    saveRecentAnalysis({ ...upload(null, "ds-5"), filename: "plain.csv" });

    render(<RecentAnalysesSection items={loadRecentAnalyses()} onSelect={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("Table 2 (page 3)")).toBeInTheDocument();
    expect(screen.queryByText(/^Sheet:/)).not.toBeInTheDocument();
  });
});
