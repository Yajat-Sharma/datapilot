import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Navbar } from "@/components/Navbar";

const nav = vi.hoisted(() => ({ pathname: "/eda" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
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
  beforeEach(() => {
    nav.pathname = "/eda";
  });

  it("shows the app as four labelled steps and marks where the person is", () => {
    render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);

    const steps = screen.getByRole("navigation", { name: "Steps" });
    const links = Array.from(steps.querySelectorAll("a")).map((a) => a.textContent);
    // Steps before the current one show a tick instead of a number; every step keeps its name.
    expect(links).toEqual([
      "Your file, step 1 of 4",
      "Clean, step 2 of 4",
      "3Insights, step 3 of 4",
      "4Dashboard, step 4 of 4",
    ]);
    expect(within(steps).getByRole("link", { name: /Insights/ })).toHaveAttribute("aria-current", "step");
    expect(within(steps).getByRole("link", { name: /Insights/ })).toHaveAttribute("href", "/eda?datasetId=ds-1");
    expect(within(steps).getByRole("link", { name: /Your file/ })).toHaveAttribute("href", "/workspace?datasetId=ds-1");
    // The steps are always on the page, never hidden behind a menu button.
    expect(screen.queryByRole("button", { name: /Step \d\/4/ })).not.toBeInTheDocument();

    expect(screen.queryByText(/Session Active/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Quality Checks/i)).not.toBeInTheDocument();
  });

  it("keeps New file and the theme switch in the bar and in the ⋯ menu for phones", () => {
    render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);

    const bar = document.querySelector<HTMLElement>(".header-actions-full")!;
    expect(within(bar).getByRole("link", { name: "New file" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("button", { name: "More options" })).toHaveAttribute("popovertarget", "header-more");
    const more = document.getElementById("header-more")!;
    expect(within(more).getByRole("link", { name: /New file/ })).toHaveAttribute("href", "/");
    expect(within(more).getByRole("button", { name: /Dark theme/ })).toBeInTheDocument();
  });

  it("puts the next step at the bottom for phones", () => {
    render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);

    const bar = screen.getByRole("navigation", { name: "Next step" });
    expect(within(bar).getByRole("link", { name: "Back to Clean" })).toHaveAttribute("href", "/quality?datasetId=ds-1");
    expect(within(bar).getByRole("link", { name: /Next\s*Dashboard/ })).toHaveAttribute(
      "href",
      "/dashboard?datasetId=ds-1"
    );
  });

  it("keeps the next step out of the way until the person nears the end of the page", async () => {
    const doc = document.documentElement;
    Object.defineProperty(doc, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: 0 });
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    try {
      render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);
      const bar = document.querySelector(".next-step-bar")!;
      expect(bar).toHaveAttribute("data-visible", "false");
      expect(bar).toHaveAttribute("inert");

      // 300px from the bottom: still hidden.
      act(() => {
        (window as { scrollY: number }).scrollY = 1900;
        fireEvent.scroll(window);
      });
      expect(bar).toHaveAttribute("data-visible", "false");

      // Close to the end: it slides in and can be used.
      act(() => {
        (window as { scrollY: number }).scrollY = 2000;
        fireEvent.scroll(window);
      });
      expect(bar).toHaveAttribute("data-visible", "true");
      expect(bar).not.toHaveAttribute("inert");
    } finally {
      frame.mockRestore();
      delete (doc as { scrollHeight?: number }).scrollHeight;
    }
  });

  it("does not pin the floating next step open on laptops, where the top steps stay in view", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const doc = document.documentElement;
    Object.defineProperty(doc, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: 0 });
    try {
      render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);
      expect(document.querySelector(".next-step-bar")).toHaveAttribute("data-visible", "false");
    } finally {
      window.matchMedia = originalMatchMedia;
      delete (doc as { scrollHeight?: number }).scrollHeight;
    }
  });

  it("offers a new file once the last step is reached", () => {
    nav.pathname = "/dashboard";
    render(<Navbar apiHealth="online" maxUploadMb={25} activeDatasetId="ds-1" />);

    const bar = screen.getByRole("navigation", { name: "Next step" });
    expect(within(bar).getByRole("link", { name: /All done\s*New file/ })).toHaveAttribute("href", "/");
    expect(within(bar).getByRole("link", { name: "Back to Insights" })).toBeInTheDocument();
  });

  it("has no bottom bar before a file is picked, and only mentions the connection when it's down", () => {
    nav.pathname = "/";
    render(<Navbar apiHealth="offline" maxUploadMb={25} activeDatasetId={null} />);

    expect(screen.queryByRole("navigation", { name: "Next step" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Can't reach DataPilot");
    expect(screen.getByRole("link", { name: /Your file/ })).toHaveAttribute("href", "/");
    // Steps that need a file aren't links until one is picked.
    expect(screen.queryByRole("link", { name: /Clean/ })).not.toBeInTheDocument();
    expect(screen.getByText("Clean").closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
  });
});
