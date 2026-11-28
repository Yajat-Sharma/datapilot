import { AlertTriangle, CheckCircle2, Copy, Database, Grid3x3, Sparkles } from "lucide-react";
import type { ColumnProfile, DatasetProfileReport } from "@/types/quality";

interface QualityOverviewMetricsProps {
  profile: DatasetProfileReport;
}

function StatusBadge({ status }: { status: ColumnProfile["quality_status"] }) {
  if (status === "good") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="size-3" aria-hidden="true" />
        Clean
      </span>
    );
  }
  if (status === "warning") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
        <AlertTriangle className="size-3" aria-hidden="true" />
        Review
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
      <AlertTriangle className="size-3" aria-hidden="true" />
      Action Needed
    </span>
  );
}

export function QualityOverviewMetrics({ profile }: QualityOverviewMetricsProps) {
  return (
    <section
      aria-labelledby="overview-metrics-heading"
      className="space-y-6 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div>
        <h2 id="overview-metrics-heading" className="text-lg font-semibold text-[#1d1d1f]">
          Missing Values, Duplicates &amp; Column Diagnostics
        </h2>
        <p className="mt-1 text-sm text-[#6e6e73]">
          Full statistical profile across all {profile.row_count.toLocaleString()} rows and{" "}
          {profile.column_count} columns.
        </p>
      </div>

      {/* Dataset-level summary tiles */}
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Database className="size-3.5" aria-hidden="true" />
            <span>Rows &amp; Columns</span>
          </dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {profile.row_count.toLocaleString()} × {profile.column_count}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Grid3x3 className="size-3.5" aria-hidden="true" />
            <span>Missing Cells</span>
          </dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {profile.missing_cell_count.toLocaleString()}{" "}
            <span className="text-sm font-normal text-[#6e6e73]">
              ({profile.missing_percentage}%)
            </span>
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Copy className="size-3.5" aria-hidden="true" />
            <span>Duplicate Rows</span>
          </dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {profile.duplicate_row_count.toLocaleString()}{" "}
            <span className="text-sm font-normal text-[#6e6e73]">
              ({profile.duplicate_percentage}%)
            </span>
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>Recommendations</span>
          </dt>
          <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[#1d1d1f]">
            {profile.recommendations.length}
          </dd>
        </div>
      </dl>

      {/* Column-level diagnostics table */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="column-profile-caption"
        className="table-wrapper"
      >
        <table className="csv-preview-table">
          <caption id="column-profile-caption" className="visually-hidden">
            Column-level data quality metrics for {profile.filename}
          </caption>
          <thead>
            <tr>
              <th scope="col">Column</th>
              <th scope="col">Type</th>
              <th scope="col">Missing</th>
              <th scope="col">Unique</th>
              <th scope="col">Statistics / Top Values</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {profile.columns.map((col) => (
              <tr key={col.name}>
                <th scope="row">
                  <span className="font-mono text-xs font-semibold text-[#1d1d1f]">{col.name}</span>
                </th>
                <td data-label="Type">
                  <span className="rounded-md bg-black/5 px-2 py-0.5 font-mono text-xs text-[#1d1d1f]">
                    {col.inferred_type}
                  </span>
                </td>
                <td data-label="Missing">
                  <span className="tabular-nums">
                    {col.missing_count.toLocaleString()} ({col.missing_percentage}%)
                  </span>
                </td>
                <td data-label="Unique">
                  <span className="tabular-nums">{col.unique_count.toLocaleString()}</span>
                </td>
                <td data-label="Statistics / Top Values">
                  {col.numeric_stats ? (
                    <span className="text-xs text-[#1d1d1f]">
                      mean {col.numeric_stats.mean ?? "—"} · median{" "}
                      {col.numeric_stats.median ?? "—"} · IQR outliers{" "}
                      {col.numeric_stats.outlier_count}
                    </span>
                  ) : col.top_categories.length > 0 ? (
                    <span className="text-xs text-[#1d1d1f]">
                      {col.top_categories
                        .slice(0, 3)
                        .map((c) => `${c.value} (${c.count})`)
                        .join(", ")}
                    </span>
                  ) : (
                    <span className="text-xs italic text-[#86868b]">No non-null values</span>
                  )}
                </td>
                <td data-label="Status">
                  <StatusBadge status={col.quality_status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
