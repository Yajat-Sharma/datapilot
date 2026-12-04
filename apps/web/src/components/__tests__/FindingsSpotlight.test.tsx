import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindingsSpotlight } from "@/components/eda/FindingsSpotlight";
import type { EdaOverview, PlainFinding } from "@/types/eda";

const finding = (id: string, headline: string): PlainFinding => ({
  id,
  category: "overview",
  confidence_type: "confirmed_fact",
  headline,
  plain_explanation: `${headline} explained.`,
  supporting_values: [],
  technical_explanation: null,
});

const FINDINGS = [finding("f-1", "First finding"), finding("f-2", "Second finding"), finding("f-3", "Third finding")];
const OVERVIEW = { dataset_id: "ds", row_count: 10, column_count: 3 } as EdaOverview;

const ITEM_WIDTH = 248;

/** Lay the steps out as a sideways strip, like a phone, with the strip scrolled to `scrollLeft`. */
function fakePhoneStrip(strip: HTMLElement, scrollLeft: number) {
  Object.defineProperty(strip, "scrollWidth", { configurable: true, value: ITEM_WIDTH * FINDINGS.length });
  Object.defineProperty(strip, "clientWidth", { configurable: true, value: 300 });
  strip.scrollLeft = scrollLeft;
  strip.getBoundingClientRect = () => ({ left: 0 }) as DOMRect;
  Array.from(strip.children).forEach((item, idx) => {
    (item as HTMLElement).getBoundingClientRect = () => ({ left: idx * ITEM_WIDTH - strip.scrollLeft }) as DOMRect;
  });
}

function renderSpotlight() {
  render(<FindingsSpotlight findings={FINDINGS} overview={OVERVIEW} numericAnalysis={[]} categoricalAnalysis={[]} />);
  return screen.getByRole("tablist", { name: "Findings" });
}

const openHeadline = () => screen.getByRole("tabpanel").querySelector("h3, h4, h2")?.textContent;

describe("Reading path on phones", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens the step someone swipes to once they stay on it for 2 seconds", () => {
    const strip = renderSpotlight();
    expect(openHeadline()).toBe("First finding");

    fakePhoneStrip(strip, ITEM_WIDTH);
    fireEvent.touchStart(strip);
    fireEvent.scroll(strip);
    act(() => vi.advanceTimersByTime(150));

    // Waiting: the step shows it is about to open, the finding below hasn't changed yet.
    expect(screen.getByTestId("finding-opening")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1900));
    expect(openHeadline()).toBe("First finding");

    act(() => vi.advanceTimersByTime(100));
    expect(openHeadline()).toBe("Second finding");
    expect(screen.getByRole("tab", { name: /Second finding/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("finding-opening")).not.toBeInTheDocument();
  });

  it("waits again if they keep swiping, and opens the last step at the end of the strip", () => {
    const strip = renderSpotlight();

    fakePhoneStrip(strip, ITEM_WIDTH);
    fireEvent.touchStart(strip);
    fireEvent.scroll(strip);
    act(() => vi.advanceTimersByTime(1000));

    // Still moving: the 2 seconds start over from where they stop.
    fakePhoneStrip(strip, ITEM_WIDTH * FINDINGS.length - 300);
    fireEvent.touchStart(strip);
    fireEvent.scroll(strip);
    act(() => vi.advanceTimersByTime(1500));
    expect(openHeadline()).toBe("First finding");

    act(() => vi.advanceTimersByTime(700));
    expect(openHeadline()).toBe("Third finding");
  });

  it("ignores scrolling that didn't come from a person, and a tap opens a step straight away", () => {
    const strip = renderSpotlight();

    fakePhoneStrip(strip, ITEM_WIDTH);
    fireEvent.scroll(strip);
    act(() => vi.advanceTimersByTime(3000));
    expect(openHeadline()).toBe("First finding");

    fireEvent.touchStart(strip);
    fireEvent.scroll(strip);
    act(() => vi.advanceTimersByTime(500));
    fireEvent.click(screen.getByRole("tab", { name: /Third finding/ }));
    expect(openHeadline()).toBe("Third finding");
    act(() => vi.advanceTimersByTime(3000));
    expect(openHeadline()).toBe("Third finding");
  });
});
