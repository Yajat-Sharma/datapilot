import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Navbar } from "@/components/Navbar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/eda",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;

describe("Navbar", () => {
  it("shows the app as four steps and marks where the person is", () => {
    render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);

    const steps = screen.getByRole("navigation", { name: "Steps" });
    const links = Array.from(steps.querySelectorAll("a")).map((a) => a.textContent);
    expect(links).toEqual([
      "Your file, step 1 of 4",
      "Clean, step 2 of 4",
      "3Insights, step 3 of 4",
      "4Dashboard, step 4 of 4",
    ]);
    // Steps before the current one show a tick instead of a number.
    expect(screen.getByRole("link", { name: /Insights/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("link", { name: /Insights/ })).toHaveAttribute("href", "/eda?datasetId=ds-1");
    expect(screen.getByRole("link", { name: /Your file/ })).toHaveAttribute("href", "/workspace?datasetId=ds-1");

    expect(screen.getByRole("link", { name: "New file" })).toHaveAttribute("href", "/");
    expect(screen.queryByText(/Session Active/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Quality Checks/i)).not.toBeInTheDocument();
  });

  it("only mentions the connection when the server can't be reached", () => {
    render(<Navbar apiHealth="offline" maxUploadMb={25} activeDatasetId={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("Can't reach DataPilot");
    expect(screen.getByRole("link", { name: /Your file/ })).toHaveAttribute("href", "/");
  });
});
