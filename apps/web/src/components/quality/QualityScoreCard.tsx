"use client";

import { useEffect, useRef } from "react";
import type { DatasetProfileReport } from "@/types/quality";

interface QualityScoreCardProps {
  profile: DatasetProfileReport;
}

export function QualityScoreCard({ profile }: QualityScoreCardProps) {
  const progressRef = useRef<HTMLProgressElement>(null);
  const { score_breakdown: breakdown } = profile;

  useEffect(() => {
    const el = progressRef.current;
    if (!el) return;

    const syncValueVar = () => {
      el.style.setProperty("--value", String(profile.quality_score));
    };

    syncValueVar();

    const supportsTypedAttr =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("width: attr(value type(<number>))");

    if (!supportsTypedAttr && typeof MutationObserver !== "undefined") {
      const observer = new MutationObserver(syncValueVar);
      observer.observe(el, { attributes: true, attributeFilter: ["value"] });
      return () => observer.disconnect();
    }
  }, [profile.quality_score]);

  const gradeBadgeClass =
    profile.quality_grade === "Excellent"
      ? "bg-emerald-50 text-emerald-700"
      : profile.quality_grade === "Good"
      ? "bg-blue-50 text-[#0071e3]"
      : profile.quality_grade === "Fair"
      ? "bg-amber-50 text-amber-800"
      : "bg-rose-50 text-rose-700";

  const breakdownRows = [
    { label: "Completeness", value: breakdown.completeness_score, max: 40 },
    { label: "Uniqueness", value: breakdown.uniqueness_score, max: 25 },
    { label: "Outlier Stability", value: breakdown.outlier_score, max: 20 },
    { label: "Formatting Hygiene", value: breakdown.formatting_score, max: 15 },
  ];

  return (
    <section
      aria-labelledby="quality-score-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#0071e3]">
            Dataset Quality Score
          </p>
          <h2 id="quality-score-heading" className="mt-1 text-lg font-semibold text-[#1d1d1f]">
            Overall Health &amp; Score Breakdown
          </h2>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${gradeBadgeClass}`}>
          {profile.quality_grade}
        </span>
      </div>

      <div className="mt-6 flex flex-col items-center gap-8 sm:flex-row sm:items-center">
        <div className="progress-ring-wrapper shrink-0">
          <progress
            ref={progressRef}
            value={profile.quality_score}
            max={100}
            data-grade={profile.quality_grade}
            aria-label="Dataset quality score"
            aria-valuetext={`${profile.quality_score} out of 100 (${profile.quality_grade})`}
            className="progress-ring"
          />
          <div className="progress-ring-content" aria-hidden="true">
            <span className="text-3xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
              {profile.quality_score}
            </span>
            <span className="text-xs font-medium text-[#6e6e73]">of 100</span>
          </div>
        </div>

        <dl className="grid w-full flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Rows</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
              {profile.row_count.toLocaleString()}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Columns</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
              {profile.column_count}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Missing Cells</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
              {profile.missing_cell_count.toLocaleString()}
            </dd>
          </div>
          <div className="rounded-2xl bg-[#f5f5f7] p-4">
            <dt className="text-xs font-medium text-[#6e6e73]">Duplicates</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-[#1d1d1f]">
              {profile.duplicate_row_count.toLocaleString()}
            </dd>
          </div>
        </dl>
      </div>

      <details className="mt-5 rounded-2xl border border-black/6 bg-[#fbfbfd] px-4 py-3 text-xs">
        <summary className="cursor-pointer select-none font-medium text-[#0071e3] hover:underline">
          Score Formula &amp; Detailed Breakdown
        </summary>
        <div className="mt-3 space-y-2.5">
          {breakdownRows.map((item) => {
            const pct = item.max > 0 ? Math.round((item.value / item.max) * 100) : 100;
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-[#1d1d1f]">{item.label}</span>
                  <span className="font-mono tabular-nums text-[#6e6e73]">
                    {item.value} / {item.max} pts
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#f5f5f7]">
                  <div
                    className="h-full rounded-full bg-[#0071e3] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
          <p className="pt-1 text-xs leading-relaxed text-[#6e6e73]">
            <strong className="font-medium text-[#1d1d1f]">Scoring formula:</strong>{" "}
            {breakdown.formula_summary}
          </p>
        </div>
      </details>
    </section>
  );
}
