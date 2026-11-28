import type { NumericEdaSummary } from "@/types/eda";

interface StatisticalSummaryTableProps {
  numericAnalysis: NumericEdaSummary[];
}

function fmt(val: number | null): string {
  if (val === null || val === undefined) return "—";
  return Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export function StatisticalSummaryTable({ numericAnalysis }: StatisticalSummaryTableProps) {
  return (
    <section
      aria-labelledby="stat-summary-heading"
      className="space-y-4 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div>
        <h2 id="stat-summary-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Statistical Summary
        </h2>
        <p className="mt-1 text-sm text-[#6e6e73]">
          Descriptive statistics, quartiles, IQR, skewness, and Fisher excess kurtosis across numeric columns.
        </p>
      </div>

      {numericAnalysis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-6 text-center text-sm text-[#6e6e73]">
          No numeric columns found in this dataset version.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="stat-summary-caption"
          className="table-wrapper"
        >
          <table className="csv-preview-table">
            <caption id="stat-summary-caption" className="visually-hidden">
              Descriptive statistical summary for numeric columns
            </caption>
            <thead>
              <tr>
                <th scope="col">Column</th>
                <th scope="col">Count</th>
                <th scope="col">Mean</th>
                <th scope="col">Median</th>
                <th scope="col">Mode</th>
                <th scope="col">Std Dev</th>
                <th scope="col">Variance</th>
                <th scope="col">Min</th>
                <th scope="col">Q1</th>
                <th scope="col">Q3</th>
                <th scope="col">Max</th>
                <th scope="col">IQR</th>
                <th scope="col">Skew</th>
                <th scope="col">Kurtosis</th>
              </tr>
            </thead>
            <tbody>
              {numericAnalysis.map((col) => (
                <tr key={col.column}>
                  <th scope="row">
                    <span className="font-mono text-xs font-semibold text-[#1d1d1f]">{col.column}</span>
                  </th>
                  <td data-label="Count" className="tabular-nums">{col.count}</td>
                  <td data-label="Mean" className="tabular-nums">{fmt(col.mean)}</td>
                  <td data-label="Median" className="tabular-nums">{fmt(col.median)}</td>
                  <td data-label="Mode" className="tabular-nums">{fmt(col.mode)}</td>
                  <td data-label="Std Dev" className="tabular-nums">{fmt(col.std)}</td>
                  <td data-label="Variance" className="tabular-nums">{fmt(col.variance)}</td>
                  <td data-label="Min" className="tabular-nums">{fmt(col.min)}</td>
                  <td data-label="Q1" className="tabular-nums">{fmt(col.q1)}</td>
                  <td data-label="Q3" className="tabular-nums">{fmt(col.q3)}</td>
                  <td data-label="Max" className="tabular-nums">{fmt(col.max)}</td>
                  <td data-label="IQR" className="tabular-nums">{fmt(col.iqr)}</td>
                  <td data-label="Skew" className="tabular-nums">{fmt(col.skewness)}</td>
                  <td data-label="Kurtosis" className="tabular-nums">{fmt(col.kurtosis)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
