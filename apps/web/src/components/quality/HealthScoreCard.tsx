import { CheckCircle2, CircleAlert } from "lucide-react";
import type { QualityScoreBreakdown } from "@/types/quality";

interface HealthScoreCardProps {
  scoreBefore: number;
  scoreAfter: number;
  emptyCells: number;
  breakdown?: QualityScoreBreakdown | null;
}

function describe(score: number) {
  if (score >= 90)
    return {
      label: "Healthy",
      meaning: "The cleaned copy scores well on the quality checks.",
      barClass: "bg-emerald-500",
      textClass: "text-emerald-700",
    };
  if (score >= 75)
    return {
      label: "Good",
      meaning:
        "Review the checks below before using this copy.",
      barClass: "bg-[#0071e3]",
      textClass: "text-[#0071e3]",
    };
  if (score >= 50)
    return {
      label: "Needs a little work",
      meaning: "Some problems are left that could make totals or charts wrong.",
      barClass: "bg-amber-500",
      textClass: "text-amber-800",
    };
  return {
    label: "Needs work",
    meaning:
      "Many problems are left. Check the points below before relying on this data.",
    barClass: "bg-rose-500",
    textClass: "text-rose-700",
  };
}

/** One number people can read at a glance, plus what it is made of in plain words. */
export function HealthScoreCard({
  scoreBefore,
  scoreAfter,
  emptyCells,
  breakdown,
}: HealthScoreCardProps) {
  const after = Math.round(scoreAfter);
  const before = Math.round(scoreBefore);
  const { label, meaning, barClass, textClass } = describe(after);

  const near = (value: number, max: number) => value >= max - 0.05;
  const checks = !breakdown
    ? []
    : [
        {
          ok: emptyCells === 0,
          good: "No empty cells",
          bad: `${emptyCells.toLocaleString()} empty ${emptyCells === 1 ? "cell" : "cells"}`,
        },
        {
          ok: near(breakdown.uniqueness_score, 25),
          good: "No repeated rows",
          bad: "Some rows are repeated",
        },
        {
          ok: near(breakdown.formatting_score, 15),
          good: "Text is tidy and consistent",
          bad: "Some text has extra spaces or mixed spelling",
        },
        {
          ok: near(breakdown.outlier_score, 20),
          good: "Numbers look normal",
          bad: "A few numbers are much higher or lower than the rest. We left them as they are, so check they're right.",
        },
      ];

  const needsReview = emptyCells > 0 || checks.some((check) => !check.ok);

  return (
    <section
      aria-labelledby="health-score-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <h2
        id="health-score-heading"
        className="text-sm font-medium text-[#6e6e73]"
      >
        Overall health score for the automatic copy
      </h2>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-5xl font-semibold tracking-tight text-[#1d1d1f] tabular-nums">
          {after}
          <span className="text-2xl font-medium text-[#86868b]">/100</span>
        </p>
        {needsReview ? (
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-sm font-semibold text-[var(--warn-ink)]">
            <CircleAlert className="size-4" aria-hidden="true" />
            Still needs review{emptyCells > 0 && ` · ${emptyCells.toLocaleString()} ${emptyCells === 1 ? "blank" : "blanks"}`}
          </p>
        ) : (
          <p className={`text-base font-semibold ${textClass}`}>{label}</p>
        )}
      </div>
      <div
        className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[#f5f5f7]"
        role="meter"
        aria-label="Health score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={after}
      >
        <div
          className={`h-full rounded-full ${barClass}`}
          style={{ width: `${after}%` }}
        />
      </div>
      <p className="mt-3 text-sm text-[#1d1d1f]">
        {needsReview ? "Check the flagged items before reporting. This score doesn’t verify that every column can be charted." : meaning}{" "}
        <span className="text-[#6e6e73]">
          {after > before
            ? `Up from ${before} before cleaning.`
            : `Before cleaning, the score was ${before}.`}
        </span>
      </p>

      {checks.length > 0 && (
        <div className="mt-5 border-t border-black/6 pt-4">
          <p className="text-xs text-[#6e6e73]">
            The score checks your cleaned file for four common problems:
          </p>
          <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
            {checks.map((check) => (
              <li
                key={check.good}
                className="flex items-start gap-2 text-sm text-[#1d1d1f]"
              >
                {check.ok ? (
                  <CheckCircle2
                    className="mt-0.5 size-4 shrink-0 text-emerald-600"
                    aria-label="OK"
                  />
                ) : (
                  <CircleAlert
                    className="mt-0.5 size-4 shrink-0 text-amber-600"
                    aria-label="Check"
                  />
                )}
                <span>{check.ok ? check.good : check.bad}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
