import Link from "next/link";
import { ArrowRight, CheckCircle2, Compass, ShieldAlert, Sparkles, TrendingUp } from "lucide-react";
import type { EdaOverview, ExecutiveSummary } from "@/types/eda";

interface ExecutiveSummaryViewProps {
  datasetId: string;
  overview: EdaOverview;
  summary: ExecutiveSummary;
  selectedVersion: number;
  onVersionChange: (version: number) => void;
}

export function ExecutiveSummaryView({
  datasetId,
  overview,
  summary,
  selectedVersion,
  onVersionChange,
}: ExecutiveSummaryViewProps) {
  const hasQualityIssues = overview.missing_cell_count > 0 || overview.duplicate_row_count > 0;

  return (
    <section aria-labelledby="exec-summary-heading" className="space-y-6">
      {/* Executive Overview Card */}
      <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3]/10 px-3 py-1 text-xs font-semibold text-[#0071e3]">
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>{summary.domain_context.domain_label}</span>
            </span>
            <span className="rounded-full bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-medium text-[#6e6e73]">
              {summary.narrative_source === "ai_assisted"
                ? "AI-Assisted Phrasing"
                : "Verified Deterministic Summary"}
            </span>
          </div>

          {overview.available_versions.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="exec-version-select" className="text-xs font-medium text-[#6e6e73]">
                Version
              </label>
              <select
                id="exec-version-select"
                value={selectedVersion}
                onChange={(e) => onVersionChange(Number(e.target.value))}
                className="rounded-xl border border-black/10 bg-[#fbfbfd] px-3 py-1.5 text-xs font-medium text-[#1d1d1f]"
              >
                {overview.available_versions.map((snap) => (
                  <option key={snap.version} value={snap.version}>
                    v{snap.version} — {snap.label} ({snap.row_count} rows)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <h2
          id="exec-summary-heading"
          className="mt-4 text-2xl font-semibold tracking-tight text-[#1d1d1f] sm:text-3xl"
        >
          Executive Summary
        </h2>

        <p className="mt-2.5 max-w-3xl text-base leading-relaxed text-[#424245]">
          {summary.dataset_overview}
        </p>

        {/* Headline Numerical Metrics */}
        {summary.headline_metrics.length > 0 && (
          <dl className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {summary.headline_metrics.map((metric) => (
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
      </div>

      {/* 3–5 Plain-English Key Findings */}
      <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
        <div>
          <h3 className="text-lg font-semibold tracking-tight text-[#1d1d1f]">Key Findings</h3>
          <p className="mt-1 text-sm text-[#6e6e73]">
            Plain-language takeaways grounded in your data. Open any technical note for the
            underlying statistical detail.
          </p>
        </div>

        <ul className="mt-5 space-y-3.5">
          {summary.key_findings.map((finding) => {
            const isFact = finding.confidence_type === "confirmed_fact";
            return (
              <li
                key={finding.id}
                className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-base font-semibold text-[#1d1d1f]">{finding.headline}</h4>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      isFact
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {isFact ? "Confirmed Fact" : "Possible Interpretation"}
                  </span>
                </div>

                <p className="mt-2 text-sm leading-relaxed text-[#424245]">
                  {finding.plain_explanation}
                </p>

                {finding.supporting_values.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {finding.supporting_values.map((val, idx) => (
                      <span
                        key={idx}
                        className="rounded-full border border-black/8 bg-white px-2.5 py-0.5 font-mono text-[11px] text-[#1d1d1f]"
                      >
                        {val}
                      </span>
                    ))}
                  </div>
                )}

                {finding.technical_explanation && (
                  <details className="mt-3 text-xs text-[#6e6e73]">
                    <summary className="cursor-pointer select-none font-medium text-[#0071e3] hover:underline">
                      Technical explanation
                    </summary>
                    <p className="mt-1.5 rounded-xl border border-black/6 bg-white p-3 font-mono text-[11px] leading-relaxed text-[#424245]">
                      {finding.technical_explanation}
                    </p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Quality, Patterns & Next Steps */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f]">
            <ShieldAlert className="size-4 text-[#0071e3]" aria-hidden="true" />
            <h3>Data Quality</h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#424245]">
            {summary.quality_observations.map((obs, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
                <span>{obs}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f]">
            <TrendingUp className="size-4 text-[#0071e3]" aria-hidden="true" />
            <h3>Trends &amp; Patterns</h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#424245]">
            {summary.trends_and_patterns.map((trend, idx) => (
              <li key={idx}>• {trend}</li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col justify-between rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)]">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f]">
              <Compass className="size-4 text-[#0071e3]" aria-hidden="true" />
              <h3>Suggested Next Steps</h3>
            </div>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#424245]">
              {summary.next_steps.map((step, idx) => (
                <li key={idx}>• {step}</li>
              ))}
            </ul>
          </div>

          {hasQualityIssues && (
            <Link
              href={`/quality?datasetId=${encodeURIComponent(datasetId)}`}
              className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[#0077ed]"
            >
              <span>Fix issues in Clean My Data</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
