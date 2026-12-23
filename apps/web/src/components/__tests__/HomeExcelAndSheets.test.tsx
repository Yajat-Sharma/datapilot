import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/",
}));

const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 25 };
const SHEETS = {
  sheets: [
    { name: "Cover", row_count_estimate: 0, column_count_estimate: 1 },
    { name: "Orders", row_count_estimate: 120, column_count_estimate: 6 },
  ],
  default_sheet: "Orders",
};

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
}

function datasetResponse(id: string, filename: string) {
  return {
    dataset_id: id,
    filename,
    file_size_bytes: 100,
    row_count: 2,
    column_count: 2,
    columns: ["a", "b"],
    preview_rows: [],
  };
}

/** Answers the follow-up requests every analysis makes after the upload. */
function followUps(url: string, id: string): Response | null {
  if (url.includes("/rows?")) return new Response(JSON.stringify({ rows: [{ City: "Paris", Sales: 1 }] }));
  if (url.endsWith(`/api/datasets/${id}`)) return new Response(JSON.stringify({ dataset_id: id }));
  if (url.endsWith("/profile")) return new Response(JSON.stringify({ dataset_id: id }));
  if (url.includes("/eda")) return new Response(JSON.stringify({ overview: { dataset_id: id } }));
  return null;
}

describe("Excel and Google Sheets intake", () => {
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

  it("lists sheets for a workbook and uploads the chosen one", async () => {
    let uploadedSheet: FormDataEntryValue | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/upload/excel/sheets")) return new Response(JSON.stringify(SHEETS));
      if (url.endsWith("/api/upload/excel")) {
        uploadedSheet = (init?.body as FormData).get("sheet");
        return new Response(JSON.stringify(datasetResponse("ds-x", "pack.xlsx")));
      }
      return followUps(url, "ds-x") ?? new Response("{}", { status: 404 });
    });

    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["PK"], "pack.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });

    expect(screen.getByText(/^Excel Workbook/)).toBeInTheDocument();
    const select = (await screen.findByLabelText(/Sheet to analyze/i)) as HTMLSelectElement;
    expect(select.value).toBe("Orders");
    fireEvent.change(select, { target: { value: "Cover" } });

    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-x"));
    expect(uploadedSheet).toBe("Cover");
  });

  it("rejects old .xls files with a save-as hint", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(HEALTH)));
    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "old.xls")] } });
    expect(screen.getByText(/save it as \.xlsx/i)).toBeInTheDocument();
  });

  it("imports a Google Sheets link", async () => {
    let body: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/import/google-sheet")) {
        body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(datasetResponse("ds-g", "Sales - Q3.csv")));
      }
      return followUps(url, "ds-g") ?? new Response("{}", { status: 404 });
    });

    render(<HomePage />);
    const link = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0";
    fireEvent.change(screen.getByLabelText(/paste a Google Sheets link/i), { target: { value: link } });
    fireEvent.click(screen.getByRole("button", { name: /^Import$/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-g"));
    expect(body).toEqual({ url: link });
  });

  it("explains what a valid Sheets link looks like", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(HEALTH)));
    render(<HomePage />);
    fireEvent.change(screen.getByLabelText(/paste a Google Sheets link/i), {
      target: { value: "https://example.com/sheet" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Import$/i }));
    expect(screen.getByText(/starts with https:\/\/docs\.google\.com\/spreadsheets/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
