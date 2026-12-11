"use client";

import { useEffect, useRef, useState } from "react";

type View = "before" | "after";

interface DemoCell {
  before: string;
  after: string;
}

interface DemoRow {
  id: string;
  cells: [DemoCell, DemoCell, DemoCell];
  duplicate?: boolean;
}

const COLUMNS = ["Customer", "City", "Revenue"] as const;

// Revenue by city in the cleaned table: the kind of answer the explore step gives.
const REVENUE_BY_CITY = [
  { city: "Paris", revenue: 1200 },
  { city: "Tokyo", revenue: 1030 },
  { city: "Lisbon", revenue: 860 },
];
const MAX_REVENUE = Math.max(...REVENUE_BY_CITY.map((d) => d.revenue));

// Only fixes the cleaning step really performs: trim whitespace, standardize text case,
// remove duplicates and fill a missing number with the column median.
const ROWS: DemoRow[] = [
  {
    id: "r1",
    cells: [
      { before: "  maria lopez", after: "Maria Lopez" },
      { before: "PARIS", after: "Paris" },
      { before: "1200", after: "1200" },
    ],
  },
  {
    id: "r2",
    cells: [
      { before: "Ken Ito", after: "Ken Ito" },
      { before: "tokyo  ", after: "Tokyo" },
      { before: "", after: "1030" },
    ],
  },
  {
    id: "r3",
    duplicate: true,
    cells: [
      { before: "  maria lopez", after: "Maria Lopez" },
      { before: "PARIS", after: "Paris" },
      { before: "1200", after: "1200" },
    ],
  },
  {
    id: "r4",
    cells: [
      { before: "Ana Silva", after: "Ana Silva" },
      { before: "Lisbon", after: "Lisbon" },
      { before: "860", after: "860" },
    ],
  },
];

/** Shows leading and trailing spaces as dots so the problem is visible. */
function RawValue({ value }: { value: string }) {
  if (value === "") {
    return (
      <span className="inline-flex h-5 items-center rounded-md border border-dashed border-[var(--warn-ink)]/60 px-1.5 text-[11px] text-[var(--warn-ink)]">
        blank
      </span>
    );
  }
  const lead = value.length - value.trimStart().length;
  const trail = value.length - value.trimEnd().length;
  return (
    <span>
      {lead > 0 && <span className="text-[var(--warn-ink)]">{"·".repeat(lead)}</span>}
      {value.trim()}
      {trail > 0 && <span className="text-[var(--warn-ink)]">{"·".repeat(trail)}</span>}
    </span>
  );
}

export function HeroCleanupDemo() {
  const [view, setView] = useState<View>("before");
  const [touched, setTouched] = useState(false);
  const figureRef = useRef<HTMLElement>(null);

  // Play the cleanup once, shortly after the table scrolls into view (on phones it starts
  // below the fold); a visitor can flip it back with the switch.
  useEffect(() => {
    if (touched) return;
    const node = figureRef.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const play = () => {
      timer = setTimeout(() => setView("after"), 900);
    };
    if (!node || typeof IntersectionObserver === "undefined") {
      play();
      return () => clearTimeout(timer);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          play();
        }
      },
      { threshold: 0.6 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [touched]);

  const choose = (next: View) => {
    setTouched(true);
    setView(next);
  };

  const isAfter = view === "after";

  return (
    <figure
      ref={figureRef}
      data-launch-target
      className="hero-stage relative isolate flex h-full flex-col overflow-hidden rounded-[2rem] border border-[var(--border-hairline)] px-5 pb-6 pt-10 sm:px-10"
    >
      <div aria-hidden="true" className="hero-demo-paper pointer-events-none absolute inset-0 -z-10" />

      <div className="flex flex-1 items-center">
      <div className="relative mx-auto w-full max-w-[25rem]">
      {/* The raw file, tilted behind the cleaned one. */}
      <div
        aria-hidden="true"
        className="absolute -left-3 right-10 -top-7 -z-10 h-64 -rotate-[6deg] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-4 opacity-80 shadow-[0_12px_30px_-18px_rgba(0,40,100,0.35)] sm:-left-8"
      >
        <div className="space-y-3">
          {[72, 55, 80, 40, 64].map((w, i) => (
            <div key={i} className="flex gap-3">
              <span
                className={`h-2 rounded-full ${i === 1 || i === 3 ? "bg-[var(--warn-ink)]/35" : "bg-[var(--border-strong)]"}`}
                style={{ width: `${w}%` }}
              />
              <span className="h-2 flex-1 rounded-full bg-[var(--border-hairline)]" />
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[0_1px_2px_rgba(0,0,0,0.04),0_28px_56px_-22px_rgba(0,40,100,0.35)]">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <p className="text-sm font-medium text-[var(--ink-primary)]">customers.csv</p>
          <div
            role="group"
            aria-label="Show the example table"
            className="inline-flex rounded-full bg-[var(--bg-canvas)] p-0.5 text-xs font-medium"
          >
            {(["before", "after"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                onClick={() => choose(option)}
                className={`rounded-full px-3 py-1 capitalize transition-colors duration-200 ${
                  view === option
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        {/* Visual only: the figcaption and status line describe it for screen readers. */}
        <div aria-hidden="true" className="text-[13.5px]">
          <div className="grid grid-cols-[1.3fr_1fr_0.8fr] gap-3 bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--ink-secondary)]">
            {COLUMNS.map((col, i) => (
              <span key={col} className={i === 2 ? "text-right" : undefined}>
                {col}
              </span>
            ))}
          </div>

          {ROWS.map((row, rowIndex) => {
            const removed = isAfter && row.duplicate;
            return (
              <div
                key={row.id}
                className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out motion-reduce:transition-none ${
                  removed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"
                }`}
                style={{ transitionDelay: removed ? "520ms" : "0ms" }}
              >
                <div className="min-h-0 overflow-hidden">
                  <div
                    className={`grid grid-cols-[1.3fr_1fr_0.8fr] items-center gap-3 border-t border-[var(--border-hairline)] px-4 py-2.5 ${
                      row.duplicate && !isAfter ? "bg-[var(--warn-soft)]" : ""
                    }`}
                  >
                    {row.cells.map((cell, colIndex) => {
                      const changed = cell.before !== cell.after;
                      const delay = rowIndex * 110 + colIndex * 50;
                      return (
                        <span
                          key={colIndex}
                          className={`grid min-w-0 tabular-nums ${colIndex === 2 ? "justify-items-end" : ""}`}
                        >
                          {changed ? (
                            <>
                              <span
                                className={`col-start-1 row-start-1 truncate text-[var(--ink-secondary)] transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-none ${
                                  isAfter ? "-translate-y-1 opacity-0" : "opacity-100"
                                }`}
                                style={{ transitionDelay: `${delay}ms` }}
                              >
                                <RawValue value={cell.before} />
                              </span>
                              <span
                                className={`col-start-1 row-start-1 -mx-1.5 w-fit max-w-full truncate rounded-md px-1.5 transition-[opacity,translate,background-color] duration-300 ease-out motion-reduce:transition-none ${
                                  isAfter
                                    ? "bg-[var(--accent-soft)] font-medium text-[var(--ink-primary)] opacity-100"
                                    : "translate-y-1 opacity-0"
                                }`}
                                style={{ transitionDelay: `${delay + 60}ms` }}
                              >
                                {cell.after}
                              </span>
                            </>
                          ) : (
                            <span className="truncate text-[var(--ink-primary)]">{cell.before}</span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <p
          role="status"
          className="border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--ink-secondary)]"
        >
          {isAfter ? (
            <>
              <span className="font-medium text-[var(--accent-ink)]">4 cells fixed</span> and 1
              duplicate row removed
            </>
          ) : (
            <>
              <span className="font-medium text-[var(--warn-ink)]">4 messy cells</span> and 1
              duplicate row
            </>
          )}
        </p>

        <div>
          <div>
            <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-3.5">
              <p
                className={`text-xs font-medium transition-colors duration-300 ${
                  isAfter ? "text-[var(--ink-primary)]" : "text-[var(--ink-tertiary)]"
                }`}
                style={{ transitionDelay: isAfter ? "1000ms" : "0ms" }}
              >
                {isAfter
                  ? "Paris brings in the most revenue"
                  : "Revenue by city appears once the data is clean"}
              </p>
              <ul className="mt-2.5 space-y-1.5" aria-label="Revenue by city">
                {REVENUE_BY_CITY.map((d, i) => (
                  <li
                    key={d.city}
                    className="grid grid-cols-[3.25rem_1fr_2.5rem] items-center gap-2 text-[11px] tabular-nums text-[var(--ink-secondary)]"
                  >
                    <span>{d.city}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-[var(--border-hairline)]">
                      <span
                        className={`block h-full origin-left rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none ${
                          i === 0 ? "bg-[#0071e3]" : "bg-[#0071e3]/45"
                        }`}
                        style={{
                          width: `${(d.revenue / MAX_REVENUE) * 100}%`,
                          transform: isAfter ? "scaleX(1)" : "scaleX(0)",
                          transitionDelay: isAfter ? `${1100 + i * 90}ms` : "0ms",
                        }}
                      />
                    </span>
                    <span
                      className={`text-right transition-opacity duration-300 ${isAfter ? "opacity-100" : "opacity-0"}`}
                      style={{ transitionDelay: isAfter ? `${1100 + i * 90}ms` : "0ms" }}
                    >
                      {d.revenue.toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
      </div>
      </div>

      <figcaption className="mx-auto max-w-[25rem] pt-8 text-center text-xs text-pretty text-[var(--ink-secondary)]">
        An example. You choose the fixes (trim spaces, fix text case, fill blanks, remove
        duplicates), then explore what the clean data shows.
      </figcaption>
    </figure>
  );
}
