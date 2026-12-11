"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Copy, Info, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { ApiError, requestDashboardReview, type EdaSource } from "@/lib/api";
import type { DashboardReviewResponse } from "@/types/eda";

interface DashboardReviewProps {
  datasetId: string;
  source: EdaSource;
  /** The number and split currently on screen, so the review covers that comparison too. */
  metric: string | null;
  groupBy: string | null;
}

const SENT_ITEMS = [
  "Row and column counts",
  "Headline numbers and findings",
  "Averages, lowest and highest values per number column",
  "Top values of category columns like Region",
  "Group totals for the comparison on screen",
  "The results of DataPilot's own checks",
];

/** Final check at the end of the dashboard: automatic checks, plus an optional AI read. */
export function DashboardReview({ datasetId, source, metric, groupBy }: DashboardReviewProps) {
  const [result, setResult] = useState<DashboardReviewResponse | null>(null);
  const [reviewedKey, setReviewedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const focusKey = `${metric ?? ""}|${groupBy ?? ""}`;
  const isStale = result !== null && reviewedKey !== focusKey;

  useEffect(() => () => abortRef.current?.abort(), []);

  async function runReview() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await requestDashboardReview(datasetId, source, { metric, groupBy }, controller.signal);
      setResult(response);
      setReviewedKey(focusKey);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  }

  async function copySharedSummary() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(result.shared_summary, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const passed = result?.checks.filter((c) => c.passed).length ?? 0;
  const aiDone = result?.ai_status === "done";

  return (
    <section
      aria-labelledby="dash-review-heading"
      className="rounded-3xl border border-black/8 bg-white p-5 shadow-[var(--shadow-card)] sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#0071e3]/10 text-[#0071e3]">
            <Sparkles className="size-[18px]" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#6e6e73]">Final check</p>
            <h2 id="dash-review-heading" className="text-lg font-semibold text-[#1d1d1f]">
              Double-check this page
            </h2>
            <p className="mt-1 max-w-xl text-sm text-pretty text-[#6e6e73]">
              DataPilot re-checks its own numbers, then an AI reads them and points out anything that doesn’t add
              up. The AI only gets totals, averages and findings, never the rows of your file.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={runReview}
          disabled={loading}
          aria-describedby="dash-review-heading"
          className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#0077ed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3] disabled:cursor-wait disabled:opacity-70"
        >
          {loading ? (
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <ShieldCheck className="size-4" aria-hidden="true" />
          )}
          {loading ? "Checking…" : result ? "Check again" : "Check with AI"}
        </button>
      </div>

      <div aria-live="polite" aria-busy={loading}>
        {error && (
          <p role="alert" className="mt-5 rounded-2xl bg-[var(--warn-soft)] p-3 text-sm text-[var(--warn-ink)]">
            Couldn’t run the check. {error}
          </p>
        )}

        {result && (
          <div className={`mt-5 space-y-4 ${loading ? "opacity-60" : ""}`}>
            {isStale && (
              <p className="flex items-start gap-2 rounded-2xl bg-[#f5f5f7] p-3 text-sm text-[#1d1d1f]">
                <Info className="mt-0.5 size-4 shrink-0 text-[#6e6e73]" aria-hidden="true" />
                You changed the charts since this check. Check again to cover what’s on screen now.
              </p>
            )}

            <div
              className={`rounded-2xl p-4 ${
                result.verdict === "looks_right" ? "bg-[var(--good-soft)]" : "bg-[var(--warn-soft)]"
              }`}
            >
              <p
                className={`inline-flex items-center gap-1.5 text-sm font-semibold ${
                  result.verdict === "looks_right" ? "text-[var(--good-ink)]" : "text-[var(--warn-ink)]"
                }`}
              >
                {result.verdict === "looks_right" ? (
                  <Check className="size-4" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-4" aria-hidden="true" />
                )}
                {result.verdict === "looks_right" ? "Looks right" : "Worth a look"}
              </p>
              <p className="mt-1 text-sm text-pretty text-[var(--ink-primary)]">{result.summary}</p>
              {result.points.length > 0 && (
                <ul className="mt-3 space-y-2" aria-label="What the AI noticed">
                  {result.points.map((point, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-sm text-[var(--ink-primary)]">
                      {point.kind === "ok" ? (
                        <Check className="mt-0.5 size-4 shrink-0 text-[var(--good-ink)]" aria-label="Fine" />
                      ) : (
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warn-ink)]" aria-label="Check" />
                      )}
                      <span className="text-pretty">{point.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {result.note && (
              <p className="flex items-start gap-2 text-sm text-[#6e6e73]">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {result.note}
              </p>
            )}

            <details className="group rounded-2xl border border-black/8 p-4" open={passed < result.checks.length}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-[#1d1d1f] [&::-webkit-details-marker]:hidden">
                <span>
                  Automatic checks: {passed} of {result.checks.length} passed
                </span>
                <ChevronDown className="size-4 text-[#6e6e73] transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ul className="mt-3 space-y-2">
                {result.checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-2 text-sm">
                    {check.passed ? (
                      <Check className="mt-0.5 size-4 shrink-0 text-[var(--good-ink)]" aria-label="Passed" />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warn-ink)]" aria-label="Needs a look" />
                    )}
                    <span className="min-w-0">
                      <span className="text-[#1d1d1f]">{check.label}</span>
                      {check.detail && <span className="block text-xs text-[#6e6e73]">{check.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </details>

            {aiDone && (
              <p className="text-xs text-[#6e6e73]">
                Reviewed by AI{result.model ? ` (${result.model})` : ""}. AI can be wrong. The numbers themselves come
                from DataPilot’s own calculations.
              </p>
            )}
          </div>
        )}
      </div>

      <details className="group mt-4 text-sm">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium text-[#0071e3] [&::-webkit-details-marker]:hidden">
          {aiDone ? "What was shared" : "What gets shared"}
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="mt-3 grid gap-1.5 text-[#6e6e73] sm:grid-cols-2">
          {SENT_ITEMS.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-[#6e6e73]" aria-hidden="true" />
              {item}
            </li>
          ))}
          <li className="flex items-start gap-2 sm:col-span-2">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            Never sent: rows from your file, ID columns, or columns where most values are different, like names
            or emails.
          </li>
        </ul>
        {result && (
          <button
            type="button"
            onClick={copySharedSummary}
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:border-black/20"
          >
            {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            <span aria-live="polite">{copied ? "Copied" : aiDone ? "Copy exactly what was shared" : "Copy what would be shared"}</span>
          </button>
        )}
      </details>
    </section>
  );
}
