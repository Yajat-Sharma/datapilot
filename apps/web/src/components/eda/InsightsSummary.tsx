"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, Sparkles } from "lucide-react";
import type { EdaOverview, ExecutiveSummary } from "@/types/eda";
import { FindingsSpotlight, type FindingsData } from "@/components/eda/FindingsSpotlight";
import { presentDatasetOverview, presentHeadlineMetric } from "@/lib/insightPresentation";

interface InsightsSummaryProps extends Omit<FindingsData, "overview"> {
  datasetId: string;
  overview: EdaOverview;
  summary: ExecutiveSummary;
}

const AUTO_SCROLL_DELAY_MS = 3500;

/** The simple top of Explore Insights: the file at a glance, what we found, and what to do next. */
export function InsightsSummary({
  datasetId,
  overview,
  summary,
  numericAnalysis,
  categoricalAnalysis,
  correlations,
}: InsightsSummaryProps) {
  const needsCleaning = overview.missing_cell_count > 0 || overview.duplicate_row_count > 0;
  const findingsRef = useRef<HTMLElement>(null);
  const [findingsSeen, setFindingsSeen] = useState(false);
  const findingCount = summary.key_findings.length;

  const scrollToFindings = () => {
    const el = findingsRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
  };

  // Fade the findings in the first time they come into view.
  useEffect(() => {
    const el = findingsRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setFindingsSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setFindingsSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // After a few seconds on "at a glance", glide down to the findings once per file, unless
  // the person has already started scrolling or clicking around themselves.
  useEffect(() => {
    if (findingCount === 0 || typeof window === "undefined") return;
    const key = `datapilot:findings-tour:${datasetId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
    } catch {
      return;
    }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    events.forEach((name) => window.addEventListener(name, cancel, { once: true, passive: true }));
    const timer = window.setTimeout(() => {
      if (cancelled || window.scrollY > 120) return;
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        /* storage unavailable: just scroll this once */
      }
      scrollToFindings();
    }, AUTO_SCROLL_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, cancel));
    };
  }, [datasetId, findingCount]);

  return (
    <>
      <section
        aria-labelledby="glance-heading"
        className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
      >
        <h2 id="glance-heading" className="text-xl font-semibold tracking-tight text-[#1d1d1f]">
          Your data at a glance
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[#6e6e73]">
          {presentDatasetOverview(summary, overview, [
            ...numericAnalysis.map((column) => column.column),
            ...categoricalAnalysis.map((column) => column.column),
          ])}
        </p>

        {summary.headline_metrics.length > 0 && (
          <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summary.headline_metrics.map(presentHeadlineMetric).map((metric) => (
              <div key={metric.id} className="rounded-2xl bg-[#f5f5f7] p-4">
                <dt className="text-xs font-medium text-[#6e6e73]">{metric.label}</dt>
                <dd className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
                  {metric.value_formatted}
                </dd>
                <p className="mt-1 text-[11px] text-[#6e6e73]">{metric.context}</p>
              </div>
            ))}
          </dl>
        )}

        {findingCount > 0 && (
          <button
            type="button"
            onClick={scrollToFindings}
            className="group mt-6 flex w-full items-center justify-between gap-3 rounded-2xl bg-[#1d1d1f] px-5 py-4 text-left text-white transition hover:bg-black"
          >
            <span>
              <span className="block text-sm font-semibold">
                See what we found
              </span>
              <span className="block text-xs text-white/70">
                {findingCount === 1 ? "1 thing" : `${findingCount} things`} worth knowing about this file
              </span>
            </span>
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-white/15 transition group-hover:bg-white/25">
              <ArrowDown className="size-4 motion-safe:animate-bounce" aria-hidden="true" />
            </span>
          </button>
        )}
      </section>

      <section
        ref={findingsRef}
        id="what-we-found"
        aria-labelledby="findings-heading"
        className={`scroll-mt-24 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] transition duration-700 ease-out sm:p-8 ${
          findingsSeen ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
        }`}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#0071e3]">
              <Sparkles className="size-3.5" aria-hidden="true" />
              The highlights
            </p>
            <h2 id="findings-heading" className="mt-1 text-2xl font-semibold tracking-tight text-[#1d1d1f]">
              What we found
            </h2>
          </div>
          {findingCount > 1 && (
            <p className="text-xs text-[#6e6e73]">Pick a finding, or use Next to go through them in order.</p>
          )}
        </div>

        <FindingsSpotlight
          findings={summary.key_findings}
          overview={overview}
          numericAnalysis={numericAnalysis}
          categoricalAnalysis={categoricalAnalysis}
          correlations={correlations}
        />

        {summary.next_steps.length > 0 && (
          <div className="mt-5 border-t border-black/6 pt-4">
            <h3 className="text-sm font-semibold text-[#1d1d1f]">What to do next</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-[#424245]">
              {summary.next_steps.map((step, idx) => (
                <li key={idx}>• {step}</li>
              ))}
            </ul>
            {needsCleaning && (
              <Link
                href={`/quality?datasetId=${encodeURIComponent(datasetId)}`}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[#0077ed]"
              >
                <span>Clean this file</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        )}
      </section>
    </>
  );
}

/** Longer notes that used to sit on the main page; shown inside Advanced insights. */
export function DetailedNotes({ summary }: { summary: ExecutiveSummary }) {
  const technical = summary.key_findings.filter(
    (f) => f.technical_explanation || f.supporting_values.length > 0
  );
  return (
    <section aria-labelledby="detailed-notes-heading" className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5">
      <h3 id="detailed-notes-heading" className="text-sm font-semibold text-[#1d1d1f]">
        Detailed notes
      </h3>
      <div className="mt-3 grid gap-5 text-xs leading-relaxed text-[#424245] md:grid-cols-2">
        <div>
          <p className="font-semibold text-[#1d1d1f]">Patterns</p>
          <ul className="mt-1.5 space-y-1">
            {summary.trends_and_patterns.map((t, i) => (
              <li key={i}>• {t}</li>
            ))}
          </ul>
          <p className="mt-4 font-semibold text-[#1d1d1f]">Data quality</p>
          <ul className="mt-1.5 space-y-1">
            {summary.quality_observations.map((q, i) => (
              <li key={i}>• {q}</li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] text-[#6e6e73]">
            Detected type: {summary.domain_context.domain_label} ·{" "}
            {summary.narrative_source === "ai_assisted" ? "AI-assisted wording" : "Rule-based summary"}
          </p>
        </div>
        {technical.length > 0 && (
          <div>
            <p className="font-semibold text-[#1d1d1f]">Behind each finding</p>
            <ul className="mt-1.5 space-y-2.5">
              {technical.map((f) => (
                <li key={f.id}>
                  <p className="font-medium text-[#1d1d1f]">{f.headline}</p>
                  {f.supporting_values.length > 0 && <p>{f.supporting_values.join(" · ")}</p>}
                  {f.technical_explanation && (
                    <p className="font-mono text-[11px] text-[#6e6e73]">{f.technical_explanation}</p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
