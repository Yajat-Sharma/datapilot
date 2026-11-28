"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import type { CorrelationAnalysis } from "@/types/eda";

interface CorrelationMatrixSectionProps {
  correlations: CorrelationAnalysis;
}

function cellTint(value: number | null): string {
  if (value === null) return "bg-[#fbfbfd] text-[#86868b]";
  const abs = Math.abs(value);
  if (abs >= 0.7) {
    return value > 0
      ? "bg-blue-100/90 text-blue-950 font-semibold"
      : "bg-rose-100/90 text-rose-950 font-semibold";
  }
  if (abs >= 0.4) {
    return value > 0 ? "bg-blue-50 text-blue-900" : "bg-rose-50 text-rose-900";
  }
  return "bg-white text-[#1d1d1f]";
}

function CorrelationMatrixTable({
  columns,
  matrix,
  caption,
}: {
  columns: string[];
  matrix: (number | null)[][];
  caption: string;
}) {
  return (
    <div tabIndex={0} role="region" aria-label={caption} className="table-wrapper">
      <table className="csv-preview-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Variable</th>
            {columns.map((col) => (
              <th key={col} scope="col" className="font-mono text-xs">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {columns.map((rowCol, rIdx) => (
            <tr key={rowCol}>
              <th scope="row" className="font-mono text-xs font-semibold text-[#1d1d1f]">
                {rowCol}
              </th>
              {columns.map((colCol, cIdx) => {
                const val = matrix[rIdx]?.[cIdx] ?? null;
                return (
                  <td
                    key={colCol}
                    data-label={colCol}
                    className={`tabular-nums ${cellTint(val)}`}
                  >
                    {val === null ? "—" : val.toFixed(3)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CorrelationMatrixSection({ correlations }: CorrelationMatrixSectionProps) {
  const [activeTab, setActiveTab] = useState<"pearson" | "spearman">("pearson");
  const hasMatrix = correlations.numeric_columns.length >= 2;

  return (
    <section
      aria-labelledby="correlation-heading"
      className="space-y-5 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="correlation-heading" className="text-lg font-semibold text-[#1d1d1f]">
            Correlation Matrix
          </h2>
          <p className="mt-1 text-sm text-[#6e6e73]">
            Linear (Pearson r) and rank-order (Spearman ρ) associations across non-constant numeric columns.
          </p>
        </div>

        {hasMatrix && (
          <div
            role="tablist"
            aria-label="Correlation method"
            className="inline-flex border-b border-black/10"
          >
            <button
              type="button"
              role="tab"
              id="pearson-tab"
              aria-selected={activeTab === "pearson"}
              onClick={() => setActiveTab("pearson")}
              className={`relative px-4 py-2 text-xs font-medium transition ${
                activeTab === "pearson"
                  ? "text-[#0071e3] after:absolute after:inset-x-0 after:bottom-0 after:border-b-[3px] after:border-[#0071e3]"
                  : "text-[#6e6e73] hover:text-[#1d1d1f]"
              }`}
            >
              Pearson (r)
            </button>
            <button
              type="button"
              role="tab"
              id="spearman-tab"
              aria-selected={activeTab === "spearman"}
              onClick={() => setActiveTab("spearman")}
              className={`relative px-4 py-2 text-xs font-medium transition ${
                activeTab === "spearman"
                  ? "text-[#0071e3] after:absolute after:inset-x-0 after:bottom-0 after:border-b-[3px] after:border-[#0071e3]"
                  : "text-[#6e6e73] hover:text-[#1d1d1f]"
              }`}
            >
              Spearman (ρ)
            </button>
          </div>
        )}
      </div>

      {!hasMatrix ? (
        <div className="rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-6 text-center text-sm text-[#6e6e73]">
          At least two non-constant numeric columns with 3+ observations are required for a correlation matrix.
        </div>
      ) : (
        <>
          <div role="tabpanel" aria-labelledby="pearson-tab" hidden={activeTab !== "pearson"}>
            <CorrelationMatrixTable
              columns={correlations.numeric_columns}
              matrix={correlations.pearson_matrix}
              caption="Pearson correlation matrix"
            />
          </div>

          <div role="tabpanel" aria-labelledby="spearman-tab" hidden={activeTab !== "spearman"}>
            <CorrelationMatrixTable
              columns={correlations.numeric_columns}
              matrix={correlations.spearman_matrix}
              caption="Spearman rank correlation matrix"
            />
          </div>

          {correlations.top_relationships.length > 0 && (
            <div>
              <h3 className="mb-2.5 text-sm font-semibold text-[#1d1d1f]">
                Notable Numerical Pairs
              </h3>
              <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {correlations.top_relationships.slice(0, 6).map((pair) => (
                  <li
                    key={`${pair.column_a}-${pair.column_b}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-black/6 bg-[#fbfbfd] px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#1d1d1f]">
                        {pair.column_a} ↔ {pair.column_b}
                      </p>
                      <p className="mt-0.5 text-[#6e6e73]">
                        {pair.strength} {pair.direction} association (n={pair.pair_count})
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums text-[#1d1d1f]">
                      <div>r = {pair.pearson_r ?? "—"}</div>
                      <div className="text-[#6e6e73]">ρ = {pair.spearman_rho ?? "—"}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {correlations.excluded_columns.length > 0 && (
        <p className="text-xs text-[#6e6e73]">
          <strong className="font-medium text-[#1d1d1f]">Excluded columns:</strong>{" "}
          {correlations.excluded_columns.join("; ")}
        </p>
      )}

      <div className="flex items-start gap-2.5 rounded-2xl bg-[#f5f5f7] px-4 py-3 text-xs text-[#6e6e73]">
        <Info className="mt-0.5 size-4 shrink-0 text-[#0071e3]" aria-hidden="true" />
        <p>{correlations.methodology_note}</p>
      </div>
    </section>
  );
}
