import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/",
}));

const HEALTH = { status: "ok", service: "DataPilot API", version: "0.1.0", max_upload_mb: 10 };
const UPLOAD = {
  dataset_id: "ds-cr-1",
  filename: "cities.csv",
  file_size_bytes: 120,
  row_count: 1,
  column_count: 2,
  columns: ["id", "city"],
  preview_rows: [{ id: 1, city: "Paris" }],
};

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
}

function stageCsv(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(["id,city\n1,Paris\n"], "cities.csv", { type: "text/csv" })] },
  });
}

describe("Analyze flow: cancel and retry", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    mockPush.mockReset();
    vi.restoreAllMocks();
    // Reduced motion skips the launch animation so the tests exercise the request flow only.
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

  it("aborts the in-flight upload on Cancel and never navigates afterwards", async () => {
    let uploadSignal: AbortSignal | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return Promise.resolve(new Response(JSON.stringify(HEALTH)));
      if (url.endsWith("/api/upload")) {
        uploadSignal = init?.signal ?? undefined;
        // Hangs until aborted, like a slow upload.
        return new Promise<Response>((_resolve, reject) => {
          uploadSignal?.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError"))
          );
        });
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });

    const { container } = render(<HomePage />);
    stageCsv(container);
    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));
    expect(await screen.findByText(/Reading dataset/i)).toBeInTheDocument();

    await waitFor(() => expect(uploadSignal).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    expect(uploadSignal?.aborted).toBe(true);
    expect(await screen.findByRole("button", { name: /Analyze my file/i })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByText(/couldn.t process this file/i)).not.toBeInTheDocument();
  });

  it("retries only the failed step without uploading the file again", async () => {
    let uploadCalls = 0;
    let stateCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/upload")) {
        uploadCalls += 1;
        return new Response(JSON.stringify(UPLOAD));
      }
      if (url.endsWith("/api/datasets/ds-cr-1")) {
        stateCalls += 1;
        return stateCalls === 1
          ? new Response(JSON.stringify({ detail: "Temporary failure" }), { status: 503 })
          : new Response(JSON.stringify({ dataset_id: "ds-cr-1" }));
      }
      if (url.endsWith("/profile")) return new Response(JSON.stringify({ dataset_id: "ds-cr-1" }));
      if (url.includes("/eda")) return new Response(JSON.stringify({ overview: { dataset_id: "ds-cr-1" } }));
      return new Response("{}", { status: 404 });
    });

    const { container } = render(<HomePage />);
    stageCsv(container);
    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));

    expect(await screen.findByText(/Temporary failure/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/workspace?datasetId=ds-cr-1"));
    expect(uploadCalls).toBe(1);
    expect(stateCalls).toBe(2);
  });
  it("blocks a width mismatch before scoring or saving to Recents", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith("/health")) return new Response(JSON.stringify(HEALTH));
      if (url.endsWith("/api/upload")) return new Response(JSON.stringify({ ...UPLOAD, column_count: 1 }));
      return new Response("{}");
    });
    const { container } = render(<HomePage />);
    stageCsv(container);
    fireEvent.click(screen.getByRole("button", { name: /Analyze my file/i }));
    expect(await screen.findByText(/Preview showed .*2 columns.*1 columns/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    expect(spy.mock.calls.some(([input]) => urlOf(input).includes("/profile"))).toBe(false);
    expect(localStorage.length).toBe(0);
  });
});
