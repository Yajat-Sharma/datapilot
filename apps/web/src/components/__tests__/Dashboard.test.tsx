import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/",
}));

describe("DataPilot Redesigned Intake & Processing Journey (Screens 1 & 2)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockPush.mockReset();
    vi.restoreAllMocks();
  });

  it("renders Screen 1 with minimal branding, headline, privacy strip, and staged file actions", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ok",
          service: "DataPilot API",
          version: "0.1.0",
          max_upload_mb: 10,
        }),
        { status: 200 }
      )
    );

    const { container } = render(<HomePage />);

    expect(
      screen.getByRole("heading", { name: /Clean up a messy spreadsheet. No prompts needed./i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Your rows are never sent to an AI/i)).toBeInTheDocument();
    expect(screen.getByText("No account required")).toBeInTheDocument();

    // Stage a valid CSV file without auto-uploading
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(["id,name\n1,Alice\n"], "customers.csv", { type: "text/csv" });
    fireEvent.change(input, { target: { files: [csvFile] } });

    expect(screen.getByText(/CSV Dataset/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open CSV preview/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Replace/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Analyze my file/i })).toBeInTheDocument();

    // Clicking Open CSV expands inline quick preview
    fireEvent.click(screen.getByRole("button", { name: /Open CSV preview/i }));
    expect(await screen.findByText("Alice")).toBeInTheDocument();

    // Remove clears the staged file
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
    expect(screen.getByText(/Drop a CSV, Excel or PDF file here/i)).toBeInTheDocument();
  });

  it("rejects unsupported extensions client-side before sending any upload request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
        { status: 200 }
      )
    );

    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [badFile] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/Please choose a \.csv, \.xlsx or \.pdf file/i);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("runs Screen 2 real multi-stage processing and navigates to Screen 3 (/workspace)", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dataset_id: "ds-flow-1",
            filename: "cities.csv",
            file_size_bytes: 120,
            row_count: 5,
            column_count: 2,
            columns: ["id", "city"],
            preview_rows: [{ id: 1, city: "Paris" }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-flow-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-flow-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ overview: { dataset_id: "ds-flow-1" } }), { status: 200 }));

    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(["id,city\n1,Paris\n"], "cities.csv", { type: "text/csv" });
    fireEvent.change(input, { target: { files: [csvFile] } });

    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));

    expect(container.querySelector('[data-launching="true"]')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Analyzing/i })).toBeDisabled();

    expect(await screen.findByText(/Reading dataset/i)).toBeInTheDocument();
    expect(screen.getByText(/Profiling columns/i)).toBeInTheDocument();
    expect(screen.getByText(/Checking data quality/i)).toBeInTheDocument();
    expect(screen.getByText(/Preparing insights/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-flow-1");
    });
  });

  it("prevents duplicate API submissions on rapid repeated clicks", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dataset_id: "ds-dup-1",
            filename: "cities.csv",
            file_size_bytes: 120,
            row_count: 5,
            column_count: 2,
            columns: ["id", "city"],
            preview_rows: [{ id: 1, city: "Paris" }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-dup-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-dup-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ overview: { dataset_id: "ds-dup-1" } }), { status: 200 }));

    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(["id,city\n1,Paris\n"], "cities.csv", { type: "text/csv" });
    fireEvent.change(input, { target: { files: [csvFile] } });

    const analyzeBtn = screen.getByRole("button", { name: /Analyze my file/i });
    fireEvent.click(analyzeBtn);
    fireEvent.click(analyzeBtn);
    fireEvent.click(analyzeBtn);

    await waitFor(
      () => {
        expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-dup-1");
      },
      { timeout: 2000 }
    );

    // 1 health check + 4 pipeline calls = 5 total (no duplicate upload)
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("transitions immediately without launch delay when prefers-reduced-motion is enabled", async () => {
    const originalMatchMedia = window.matchMedia;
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

    try {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              dataset_id: "ds-rm-1",
              filename: "cities.csv",
              file_size_bytes: 120,
              row_count: 5,
              column_count: 2,
              columns: ["id", "city"],
              preview_rows: [{ id: 1, city: "Paris" }],
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-rm-1" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ dataset_id: "ds-rm-1" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ overview: { dataset_id: "ds-rm-1" } }), { status: 200 }));

      const { container } = render(<HomePage />);
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const csvFile = new File(["id,city\n1,Paris\n"], "cities.csv", { type: "text/csv" });
      fireEvent.change(input, { target: { files: [csvFile] } });

      fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));

      expect(container.querySelector('[data-launching="true"]')).not.toBeInTheDocument();
      expect(screen.getByText(/Reading dataset/i)).toBeInTheDocument();

      await waitFor(() => {
        expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-rm-1");
      });
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("shows a recoverable error on Screen 2 if backend validation fails", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 }),
          { status: 200 }
        )
      )
      // Picking a PDF first lists its tables; a scanned PDF has none.
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ tables: [], default_table: null }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            detail: "This PDF appears to be a scanned image document without selectable text.",
          }),
          { status: 422 }
        )
      );

    const { container } = render(<HomePage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const pdfFile = new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [pdfFile] } });

    const analyze = screen.getByRole("button", { name: /Analyze my file/i });
    await waitFor(() => expect(analyze).toBeEnabled());
    fireEvent.click(analyze);

    expect(await screen.findByRole("alert")).toHaveTextContent(/scanned image document/i);
    expect(screen.getByRole("button", { name: /Choose another file/i })).toBeInTheDocument();
  });
});
