import type { CategoricalEdaSummary } from "@/types/eda";

interface CategoricalAnalysisSectionProps {
  categoricalAnalysis: CategoricalEdaSummary[];
}

export function CategoricalAnalysisSection({
  categoricalAnalysis,
}: CategoricalAnalysisSectionProps) {
  return (
    <section
      aria-labelledby="categorical-analysis-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div>
        <h2 id="categorical-analysis-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Categorical Analysis &amp; Cardinality
        </h2>
        <p className="mt-1 text-sm text-[#6e6e73]">
          Value frequencies, category proportions, mode share, and cardinality tiers across non-numeric columns.
        </p>
      </div>

      {categoricalAnalysis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-6 text-center text-sm text-[#6e6e73]">
          No categorical, boolean, or text columns found in this dataset version.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {categoricalAnalysis.map((col) => (
            <article
              key={col.column}
              className="rounded-2xl border border-black/6 bg-[#fbfbfd] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-mono text-sm font-semibold text-[#1d1d1f]">{col.column}</h3>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-white px-2.5 py-0.5 font-medium text-[#1d1d1f] border border-black/8">
                    {col.unique_count} unique
                  </span>
                  <span className="rounded-full bg-[#0071e3]/10 px-2.5 py-0.5 font-medium text-[#0071e3]">
                    {col.cardinality_level.replace("_", " ")} cardinality
                  </span>
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-white p-3 text-xs border border-black/6">
                <div>
                  <dt className="text-[#6e6e73]">Non-null</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[#1d1d1f]">{col.count}</dd>
                </div>
                <div>
                  <dt className="text-[#6e6e73]">Cardinality ratio</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[#1d1d1f]">
                    {(col.cardinality_ratio * 100).toFixed(1)}%
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6e6e73]">Top mode</dt>
                  <dd className="mt-0.5 truncate font-semibold text-[#1d1d1f]">
                    {col.mode ?? "—"}
                  </dd>
                </div>
              </dl>

              {col.frequencies.length > 0 ? (
                <ul className="mt-4 space-y-2">
                  {col.frequencies.slice(0, 6).map((freq) => (
                    <li key={freq.value} className="space-y-1 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="truncate font-medium text-[#1d1d1f]">{freq.value}</span>
                        <span className="shrink-0 tabular-nums text-[#6e6e73]">
                          {freq.count} ({freq.percentage}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-black/6">
                        <div
                          className="h-full rounded-full bg-[#1d1d1f]"
                          style={{ width: `${freq.percentage}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-xs italic text-[#86868b]">All values are missing.</p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
