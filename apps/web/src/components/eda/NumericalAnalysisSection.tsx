import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { NumericEdaSummary } from "@/types/eda";

interface NumericalAnalysisSectionProps {
  numericAnalysis: NumericEdaSummary[];
}

function formatShapeLabel(col: NumericEdaSummary): string {
  const { shape, direction } = col.distribution;
  if (shape === "constant") return "Constant (zero variance)";
  if (shape === "insufficient_data") return "Insufficient observations";
  if (shape === "approximately_symmetric") return "Approximately symmetric";
  if (shape === "moderately_skewed") return `Moderately ${direction}-skewed`;
  return `Highly ${direction}-skewed`;
}

export function NumericalAnalysisSection({ numericAnalysis }: NumericalAnalysisSectionProps) {
  return (
    <section
      aria-labelledby="numerical-analysis-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div>
        <h2 id="numerical-analysis-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Numerical Distributions &amp; Anomaly Diagnostics
        </h2>
        <p className="mt-1 text-sm text-[#6e6e73]">
          Binned frequency distributions and outlier diagnostics separating statistical anomalies from potential data errors.
        </p>
      </div>

      {numericAnalysis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-6 text-center text-sm text-[#6e6e73]">
          No numeric columns available for distribution analysis.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {numericAnalysis.map((col) => {
            const maxBinPct = Math.max(1, ...col.distribution.bins.map((b) => b.percentage));

            return (
              <article
                key={col.column}
                className="flex flex-col justify-between rounded-2xl border border-black/6 bg-[#fbfbfd] p-5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-sm font-semibold text-[#1d1d1f]">
                      {col.column}
                    </h3>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-[#6e6e73] border border-black/8">
                      {formatShapeLabel(col)}
                    </span>
                  </div>

                  {/* Distribution Bins */}
                  {col.distribution.bins.length > 0 ? (
                    <ul className="mt-4 space-y-2">
                      {col.distribution.bins.map((bin, idx) => (
                        <li key={idx} className="space-y-1 text-xs">
                          <div className="flex justify-between gap-2 text-[#6e6e73]">
                            <span className="font-mono text-[#1d1d1f]">{bin.label}</span>
                            <span className="tabular-nums">
                              {bin.count} ({bin.percentage}%)
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-black/6">
                            <div
                              className="h-full rounded-full bg-[#0071e3]"
                              style={{ width: `${(bin.percentage / maxBinPct) * 100}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-xs italic text-[#86868b]">
                      Not enough observations to construct distribution bins.
                    </p>
                  )}

                  {col.notes.length > 0 && (
                    <ul className="mt-3 space-y-1 text-xs text-[#6e6e73]">
                      {col.notes.map((note, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Info className="mt-0.5 size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Outlier Classification Box */}
                <div
                  className={`mt-4 rounded-xl border p-3.5 text-xs ${
                    col.outliers.classification === "potential_data_error"
                      ? "border-rose-200 bg-rose-50/70 text-rose-900"
                      : col.outliers.classification === "statistical_anomaly"
                      ? "border-amber-200 bg-amber-50/70 text-amber-900"
                      : "border-black/6 bg-white text-[#6e6e73]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      {col.outliers.classification === "none" ? (
                        <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <AlertCircle className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {col.outliers.classification === "potential_data_error"
                          ? "Potential Data Error"
                          : col.outliers.classification === "statistical_anomaly"
                          ? "Statistical Anomaly"
                          : "No Outliers Detected"}
                      </span>
                    </span>
                    <span className="tabular-nums">
                      IQR: {col.outliers.iqr_outlier_count} · |Z|&gt;3:{" "}
                      {col.outliers.zscore_outlier_count}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed">{col.outliers.rationale}</p>
                  {col.outliers.sample_outliers.length > 0 && (
                    <p className="mt-1 font-mono text-[11px]">
                      Extreme values: {col.outliers.sample_outliers.join(", ")}
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
