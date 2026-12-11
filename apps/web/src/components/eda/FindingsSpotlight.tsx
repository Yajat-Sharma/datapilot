"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  ArrowDown,
  Check,
  ChartColumn,
  CircleAlert,
  Crown,
  Hash,
  Info,
  Link2,
  type LucideIcon,
} from "lucide-react";
import type {
  CategoricalEdaSummary,
  CorrelationAnalysis,
  EdaOverview,
  NumericEdaSummary,
  PlainFinding,
} from "@/types/eda";

export interface FindingsData {
  overview: EdaOverview;
  numericAnalysis: NumericEdaSummary[];
  categoricalAnalysis: CategoricalEdaSummary[];
  correlations?: CorrelationAnalysis;
}

interface FindingsSpotlightProps extends FindingsData {
  findings: PlainFinding[];
}

const CATEGORY_LOOK: Record<
  PlainFinding["category"],
  { label: string; icon: LucideIcon; chip: string; accent: string; bar: string }
> = {
  distribution: {
    label: "How values are spread",
    icon: ChartColumn,
    chip: "bg-violet-50 text-violet-700",
    accent: "from-violet-500 to-[#0071e3]",
    bar: "bg-violet-500",
  },
  metric: {
    label: "Key number",
    icon: Hash,
    chip: "bg-sky-50 text-[#0071e3]",
    accent: "from-[#0071e3] to-sky-400",
    bar: "bg-[#0071e3]",
  },
  trend: {
    label: "Most common",
    icon: Crown,
    chip: "bg-emerald-50 text-emerald-700",
    accent: "from-emerald-500 to-teal-400",
    bar: "bg-emerald-500",
  },
  relationship: {
    label: "Connection",
    icon: Link2,
    chip: "bg-indigo-50 text-indigo-700",
    accent: "from-indigo-500 to-[#0071e3]",
    bar: "bg-indigo-500",
  },
  outlier: {
    label: "Unusual values",
    icon: AlertTriangle,
    chip: "bg-amber-50 text-amber-800",
    accent: "from-amber-400 to-orange-500",
    bar: "bg-amber-500",
  },
  quality: {
    label: "Data quality",
    icon: CircleAlert,
    chip: "bg-rose-50 text-rose-700",
    accent: "from-rose-500 to-orange-400",
    bar: "bg-rose-500",
  },
  overview: {
    label: "Overview",
    icon: Info,
    chip: "bg-[#f5f5f7] text-[#424245]",
    accent: "from-[#424245] to-[#86868b]",
    bar: "bg-[#424245]",
  },
};

/** The column a finding is about, read from its id (e.g. "finding-skew-salary" → "salary"). */
function columnFor(finding: PlainFinding): string | null {
  const match = /^finding-(?:skew|outliers|range|cat|missing)-(.+)$/.exec(finding.id);
  return match ? match[1] : null;
}

const formatNumber = (value: number) =>
  Math.abs(value) >= 1000
    ? value.toLocaleString(undefined, { maximumFractionDigits: 0 })
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Bars for a number column. Hover or focus a bar to read it; unusual ranges are amber. */
function MiniHistogram({ column, highlightOutliers }: { column: NumericEdaSummary; highlightOutliers: boolean }) {
  const bins = column.distribution.bins;
  const [active, setActive] = useState<number | null>(null);
  if (bins.length === 0) return null;
  const maxCount = Math.max(...bins.map((b) => b.count), 1);
  const { iqr_lower_bound: lo, iqr_upper_bound: hi } = column.outliers;
  const isUnusual = (bin: (typeof bins)[number]) =>
    highlightOutliers && ((lo !== null && bin.upper < lo) || (hi !== null && bin.lower > hi));
  const shown = active === null ? null : bins[active];

  return (
    <div>
      <div className="flex h-28 items-end gap-1" role="list" aria-label={`How '${column.column}' is spread`}>
        {bins.map((bin, idx) => (
          <button
            key={bin.label}
            type="button"
            role="listitem"
            aria-label={`${bin.label}: ${bin.count} rows`}
            onMouseEnter={() => setActive(idx)}
            onFocus={() => setActive(idx)}
            onMouseLeave={() => setActive(null)}
            onBlur={() => setActive(null)}
            className="group flex h-full flex-1 items-end focus:outline-none"
          >
            <span
              className={`block w-full origin-bottom rounded-t-md transition-all duration-500 group-hover:opacity-80 group-focus-visible:ring-2 group-focus-visible:ring-[#0071e3] ${
                isUnusual(bin) ? "bg-amber-400" : active === idx ? "bg-[#0071e3]" : "bg-[#0071e3]/35"
              }`}
              style={{ height: `${Math.max((bin.count / maxCount) * 100, bin.count > 0 ? 6 : 2)}%` }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-[#86868b]">
        <span>{column.min !== null ? formatNumber(column.min) : ""}</span>
        <span>{column.max !== null ? formatNumber(column.max) : ""}</span>
      </div>
      <p className="mt-2 min-h-5 text-xs text-[#424245]" aria-live="polite">
        {shown
          ? `${shown.label}: ${shown.count.toLocaleString()} rows (${shown.percentage.toFixed(1)}%)`
          : "Point at a bar to see how many rows fall in that range."}
      </p>
    </div>
  );
}

function TopValues({ column }: { column: CategoricalEdaSummary }) {
  const top = column.frequencies.slice(0, 5);
  if (top.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label={`Most common values in '${column.column}'`}>
      {top.map((item, idx) => (
        <li key={item.value} className="text-xs">
          <div className="flex justify-between gap-3 text-[#424245]">
            <span className={`truncate ${idx === 0 ? "font-semibold text-[#1d1d1f]" : ""}`}>{item.value}</span>
            <span className="tabular-nums">{item.percentage.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#f5f5f7]">
            <div
              className={`h-full rounded-full transition-[width] duration-700 ${idx === 0 ? "bg-emerald-500" : "bg-[#d2d2d7]"}`}
              style={{ width: `${Math.max(item.percentage, 2)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Meter({ part, whole, partLabel, restLabel, barClass }: { part: number; whole: number; partLabel: string; restLabel: string; barClass: string }) {
  const pct = whole > 0 ? (part / whole) * 100 : 0;
  return (
    <div>
      <p className="text-3xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
        {pct < 0.1 && part > 0 ? "<0.1" : pct.toFixed(1)}%
      </p>
      <div className="mt-3 h-3 overflow-hidden rounded-full bg-[#f5f5f7]">
        <div className={`h-full rounded-full ${barClass} transition-[width] duration-700`} style={{ width: `${Math.max(pct, part > 0 ? 1.5 : 0)}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-xs text-[#6e6e73]">
        <span>
          {part.toLocaleString()} {partLabel}
        </span>
        <span>
          {(whole - part).toLocaleString()} {restLabel}
        </span>
      </div>
    </div>
  );
}

function LinkStrength({ r, a, b }: { r: number; a: string; b: string }) {
  const position = ((r + 1) / 2) * 100;
  const strength = Math.abs(r) >= 0.7 ? "Strong" : Math.abs(r) >= 0.4 ? "Moderate" : "Weak";
  return (
    <div>
      <p className="text-sm text-[#424245]">
        <span className="font-semibold text-[#1d1d1f]">{strength}</span> link between {a} and {b}
      </p>
      <div className="relative mt-4 h-3 rounded-full bg-gradient-to-r from-rose-300 via-[#f5f5f7] to-[#0071e3]/70">
        <span
          className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1d1d1f] shadow transition-[left] duration-700"
          style={{ left: `${position}%` }}
          aria-hidden="true"
        />
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-[#86868b]">
        <span>Opposite directions</span>
        <span>No link</span>
        <span>Same direction</span>
      </div>
    </div>
  );
}

function FindingVisual({ finding, data }: { finding: PlainFinding; data: FindingsData }) {
  const column = columnFor(finding);
  const numeric = column ? data.numericAnalysis.find((n) => n.column === column) : undefined;
  const categorical = column ? data.categoricalAnalysis.find((c) => c.column === column) : undefined;
  const look = CATEGORY_LOOK[finding.category] ?? CATEGORY_LOOK.overview;

  if (finding.id.startsWith("finding-missing-") && (numeric || categorical)) {
    const col = (numeric ?? categorical)!;
    return (
      <Meter
        part={col.missing_count}
        whole={col.count + col.missing_count}
        partLabel="empty"
        restLabel="filled"
        barClass={look.bar}
      />
    );
  }
  if (finding.id === "finding-duplicates") {
    return (
      <Meter
        part={data.overview.duplicate_row_count}
        whole={data.overview.row_count}
        partLabel="repeated rows"
        restLabel="unique rows"
        barClass={look.bar}
      />
    );
  }
  if (numeric && numeric.distribution.bins.length > 0) {
    return <MiniHistogram column={numeric} highlightOutliers={finding.category === "outlier"} />;
  }
  if (categorical) {
    return <TopValues column={categorical} />;
  }
  if (finding.category === "relationship") {
    const pair = data.correlations?.top_relationships.find((p) => p.pearson_r !== null);
    if (pair && pair.pearson_r !== null) {
      return <LinkStrength r={pair.pearson_r} a={pair.column_a} b={pair.column_b} />;
    }
  }
  if (finding.supporting_values.length > 0) {
    return (
      <dl className="grid grid-cols-2 gap-2">
        {finding.supporting_values.slice(0, 4).map((value) => {
          const [label, ...rest] = value.split(":");
          return (
            <div key={value} className="rounded-2xl bg-[#f5f5f7] p-3">
              {rest.length > 0 ? (
                <>
                  <dt className="text-[11px] text-[#6e6e73]">{label.trim()}</dt>
                  <dd className="mt-0.5 text-base font-semibold tabular-nums text-[#1d1d1f]">{rest.join(":").trim()}</dd>
                </>
              ) : (
                <dd className="text-sm font-semibold text-[#1d1d1f]">{value}</dd>
              )}
            </div>
          );
        })}
      </dl>
    );
  }
  return null;
}

/**
 * "What we found" as a guided walk-through: one finding at a time in a spotlight with a small
 * picture of the data behind it, and a numbered list to jump between findings.
 */
/** How long someone stays on a swiped-to step before it opens below. */
const OPEN_AFTER_SWIPE_MS = 2000;

export function FindingsSpotlight({ findings, ...data }: FindingsSpotlightProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [showNumbers, setShowNumbers] = useState(false);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const total = findings.length;
  const safeIndex = Math.min(activeIndex, Math.max(total - 1, 0));
  const finding = findings[safeIndex];

  // On phones the steps sit in a sideways strip. When someone swipes it and stays on a step for
  // a moment, that step opens below, so the strip and the finding never disagree.
  const stripRef = useRef<HTMLDivElement>(null);
  const userScrollingRef = useRef(false);
  const settleTimerRef = useRef<number | undefined>(undefined);
  const openTimerRef = useRef<number | undefined>(undefined);
  const activeRef = useRef(safeIndex);
  const [pendingIndex, setPendingIndex] = useState<number | null>(null);

  useEffect(() => {
    activeRef.current = safeIndex;
  }, [safeIndex]);

  const cancelPending = useCallback(() => {
    window.clearTimeout(settleTimerRef.current);
    window.clearTimeout(openTimerRef.current);
    setPendingIndex(null);
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const goTo = useCallback(
    (index: number, focus = false) => {
      const next = (index + total) % total;
      cancelPending();
      setActiveIndex(next);
      setShowNumbers(false);
      setSeen((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
      if (focus) tabRefs.current[next]?.focus();
    },
    [total, cancelPending]
  );

  /** The step lined up with the strip's left edge (the last one once the strip is scrolled to the end). */
  const stepAtStripStart = useCallback((): number => {
    const strip = stripRef.current;
    if (!strip) return activeRef.current;
    const maxScroll = strip.scrollWidth - strip.clientWidth;
    if (strip.scrollLeft >= maxScroll - 4) return total - 1;
    const start = strip.getBoundingClientRect().left;
    let best = 0;
    let bestDistance = Infinity;
    tabRefs.current.forEach((tab, idx) => {
      const item = tab?.parentElement;
      if (!item) return;
      const distance = Math.abs(item.getBoundingClientRect().left - start);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = idx;
      }
    });
    return best;
  }, [total]);

  const onStripScroll = () => {
    if (!userScrollingRef.current) return;
    cancelPending();
    settleTimerRef.current = window.setTimeout(() => {
      userScrollingRef.current = false;
      const idx = stepAtStripStart();
      if (idx === activeRef.current) return;
      setPendingIndex(idx);
      openTimerRef.current = window.setTimeout(() => goTo(idx), OPEN_AFTER_SWIPE_MS);
    }, 150);
  };

  const markUserScroll = () => {
    userScrollingRef.current = true;
  };

  // Keep the open step in view on the strip when it changes from Next, Prev or the arrow keys.
  useEffect(() => {
    const strip = stripRef.current;
    const item = tabRefs.current[safeIndex]?.parentElement;
    if (!strip || !item || strip.scrollWidth <= strip.clientWidth + 1 || typeof strip.scrollTo !== "function") return;
    const left = item.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft - 4;
    if (Math.abs(left - strip.scrollLeft) < 2) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    strip.scrollTo({ left: Math.max(0, left), behavior: reduce ? "auto" : "smooth" });
  }, [safeIndex]);

  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      goTo(safeIndex + 1, true);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      goTo(safeIndex - 1, true);
    }
  };

  if (!finding) {
    return <p className="mt-3 text-sm text-[#6e6e73]">Nothing stood out in this file.</p>;
  }

  const look = CATEGORY_LOOK[finding.category] ?? CATEGORY_LOOK.overview;
  const Icon = look.icon;
  const readCount = Math.min(seen.size, total);
  const allRead = readCount === total;

  const scrollToCharts = () => {
    const charts = document.getElementById("visualizations-heading")?.closest("section");
    if (charts && typeof charts.scrollIntoView === "function") {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      charts.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
  };

  return (
    <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <nav aria-label="Reading path" className="min-w-0 rounded-3xl bg-[#f5f5f7]/70 p-3 lg:p-4">
        <div className="px-1 pb-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1d1d1f]">Your reading path</span>
            <span className="tabular-nums text-[#6e6e73]" aria-live="polite">
              {readCount} of {total} read
            </span>
          </div>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-white"
            role="progressbar"
            aria-label="Findings read"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={readCount}
          >
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${allRead ? "bg-emerald-500" : "bg-[#0071e3]"}`}
              style={{ width: `${(readCount / total) * 100}%` }}
            />
          </div>
        </div>

        <div
          ref={stripRef}
          role="tablist"
          aria-label="Findings"
          aria-orientation="vertical"
          onKeyDown={onListKeyDown}
          onScroll={onStripScroll}
          onTouchStart={markUserScroll}
          onPointerDown={markUserScroll}
          onWheel={markUserScroll}
          className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:mx-0 lg:block lg:overflow-visible lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden"
        >
          {findings.map((item, idx) => {
            const itemLook = CATEGORY_LOOK[item.category] ?? CATEGORY_LOOK.overview;
            const ItemIcon = itemLook.icon;
            const selected = idx === safeIndex;
            const read = seen.has(idx) && !selected;
            const isLast = idx === total - 1;
            return (
              <div key={item.id} className="relative shrink-0 snap-start lg:pb-2 lg:last:pb-0">
                {/* The line joining each step to the next one (wide screens only). */}
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`absolute left-[1.6rem] top-11 hidden w-0.5 lg:block ${seen.has(idx + 1) ? "bg-[#0071e3]/40" : "bg-[#d2d2d7]"}`}
                    style={{ bottom: "-0.25rem" }}
                  />
                )}
                <button
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`finding-tab-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="finding-spotlight"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => goTo(idx)}
                  className={`group relative flex w-[15rem] items-start gap-3 overflow-hidden rounded-2xl p-3 text-left transition lg:w-full ${
                    selected
                      ? "bg-white shadow-[0_10px_28px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5"
                      : "hover:bg-white/70"
                  }`}
                >
                  {selected && (
                    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${itemLook.bar}`} />
                  )}
                  {pendingIndex === idx && (
                    <span
                      aria-hidden="true"
                      data-testid="finding-opening"
                      className="finding-opening absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[#0071e3]"
                      style={{ animationDuration: `${OPEN_AFTER_SWIPE_MS}ms` }}
                    />
                  )}
                  <span
                    className={`relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition ${
                      selected
                        ? "bg-[#0071e3] text-white ring-4 ring-[#0071e3]/15"
                        : read
                          ? "bg-emerald-500 text-white"
                          : "bg-white text-[#6e6e73] ring-1 ring-black/10"
                    }`}
                  >
                    {read ? <Check className="size-4" aria-label="Read" /> : idx + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${itemLook.chip}`}>
                        <ItemIcon className="size-3" aria-hidden="true" />
                        {itemLook.label}
                      </span>
                      {idx === 0 && !seen.has(1) && total > 1 && (
                        <span className="rounded-full bg-[#1d1d1f] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          Start here
                        </span>
                      )}
                      {item.confidence_type === "possible_interpretation" && (
                        <span
                          className="size-1.5 rounded-full bg-amber-500"
                          title="Worth checking"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span
                      className={`mt-1 line-clamp-2 block text-[13px] leading-snug ${
                        selected ? "font-semibold text-[#1d1d1f]" : read ? "text-[#6e6e73]" : "font-medium text-[#1d1d1f]"
                      }`}
                    >
                      {item.headline}
                    </span>
                    {selected && (
                      <span className="mt-1 block text-[11px] font-medium text-[#0071e3]">Reading now</span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {total > 1 && (
          <div className="mt-3 px-1">
            {allRead ? (
              <button
                type="button"
                onClick={scrollToCharts}
                className="flex w-full items-center justify-between gap-2 rounded-2xl bg-emerald-50 px-3 py-2.5 text-left text-xs font-medium text-emerald-800 transition hover:bg-emerald-100"
              >
                <span>All read. Next: explore the charts</span>
                <ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <p className="text-[11px] leading-relaxed text-[#6e6e73]">
                {total - readCount === 1 ? "1 finding left" : `${total - readCount} findings left`} to read.
              </p>
            )}
          </div>
        )}
      </nav>

      <article
        id="finding-spotlight"
        role="tabpanel"
        aria-labelledby={`finding-tab-${safeIndex}`}
        className="relative overflow-hidden rounded-3xl border border-black/8 bg-white"
      >
        <div className={`h-1.5 w-full bg-gradient-to-r ${look.accent}`} aria-hidden="true" />
        <div key={finding.id} className="finding-enter grid gap-6 p-6 sm:p-7 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${look.chip}`}>
                <Icon className="size-3.5" aria-hidden="true" />
                {look.label}
              </span>
              {finding.confidence_type === "possible_interpretation" && (
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                  Worth checking
                </span>
              )}
            </div>
            <h3 className="mt-3 text-xl font-semibold leading-snug tracking-tight text-[#1d1d1f] sm:text-2xl">
              {finding.headline}
            </h3>
            <p className="mt-2.5 text-[15px] leading-relaxed text-[#424245]">{finding.plain_explanation}</p>

            {finding.supporting_values.length > 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  aria-expanded={showNumbers}
                  onClick={() => setShowNumbers((prev) => !prev)}
                  className="text-xs font-medium text-[#0071e3] hover:underline"
                >
                  {showNumbers ? "Hide the numbers" : "See the numbers"}
                </button>
                {showNumbers && (
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {finding.supporting_values.map((value) => (
                      <li key={value} className="rounded-full bg-[#f5f5f7] px-2.5 py-1 text-xs tabular-nums text-[#424245]">
                        {value}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="min-w-0 self-center rounded-2xl bg-[#fbfbfd] p-4 ring-1 ring-black/5">
            <FindingVisual finding={finding} data={data} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-black/6 px-6 py-3.5 sm:px-7">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {findings.map((item, idx) => (
              <span
                key={item.id}
                className={`h-1.5 rounded-full transition-all ${idx === safeIndex ? "w-5 bg-[#0071e3]" : "w-1.5 bg-[#d2d2d7]"}`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-[#6e6e73]">
              {safeIndex + 1} of {total}
            </span>
            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => goTo(safeIndex - 1)}
                  aria-label="Previous finding"
                  className="next-step-back"
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => goTo(safeIndex + 1)}
                  className="next-step-go"
                >
                  {/* Same look as the floating "Next step" pill at the bottom of the page. */}
                  <span>
                    {safeIndex === total - 1 ? (
                      <>
                        <span className="next-step-kicker">Back to</span> first
                      </>
                    ) : (
                      <>
                        <span className="next-step-kicker">Next</span> finding
                      </>
                    )}
                  </span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      </article>
    </div>
  );
}
