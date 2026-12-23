import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/",
}));

const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 };

/** Stands in for the backend: replies with the given upload result and records what was sent. */
function mockBackend(upload: { row_count: number; notes?: string[] }) {
  const sent: FormData[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
    if (url.endsWith("/api/upload")) {
      sent.push(init?.body as FormData);
      return new Response(JSON.stringify({
        dataset_id: "ds-1", filename: "sales.csv", file_size_bytes: 60, column_count: 2,
        columns: ["Item", "Price"], preview_rows: [], ...upload,
      }));
    }
    return new Response(JSON.stringify({ dataset_id: "ds-1", overview: { dataset_id: "ds-1" } }));
  });
  return sent;
}

async function openReview(data: string) {
  const { container } = render(<HomePage />);
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File([data], "sales.csv", { type: "text/csv" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));
  await screen.findByRole("heading", { name: "Review your import" });
}

describe("Importing after the review", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    mockPush.mockReset();
    vi.restoreAllMocks();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("tells the backend to keep total rows when the user keeps one", async () => {
    const sent = mockBackend({ row_count: 3 });
    await openReview("Item,Price\nA,1\nB,2\nTotal,3\nGrand Total,3\n");
    fireEvent.click(screen.getByRole("checkbox", { name: /^Total/ }));
    fireEvent.click(screen.getByRole("button", { name: "Analyze 3 rows" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-1"));
    expect(sent).toHaveLength(1);
    expect(sent[0].get("keep_total_rows")).toBe("true");
  });

  it("goes on when the backend leaves out further subtotals and says so", async () => {
    const sent = mockBackend({ row_count: 2, notes: ["Left out 1 total/subtotal row."] });
    await openReview("Item,Price\nA,1\nB,2\nSubtotal North,3\nGrand Total,3\n");
    fireEvent.click(screen.getByRole("button", { name: "Analyze 3 rows" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-1"));
    expect(sent[0].get("keep_total_rows")).toBeNull();
  });

  it("still stops when rows go missing without an explanation", async () => {
    mockBackend({ row_count: 1 });
    await openReview("Item,Price\nA,1\nB,2\nGrand Total,3\n");
    fireEvent.click(screen.getByRole("button", { name: "Analyze 2 rows" }));

    expect(await screen.findByText(/Preview showed 2 rows/)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
