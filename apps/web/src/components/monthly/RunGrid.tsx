import { STATUS_LABEL, formatShortDate } from "@/components/monthly/status";
import type { CheckStatus, MonthlyCheckRun } from "@/types/monthly";

const CELL_STYLE: Record<CheckStatus, string> = {
  all_good: "bg-[light-dark(#10b981,#34d399)]",
  worth_a_look: "bg-[light-dark(#f59e0b,#fbbf24)]",
  broken: "bg-[light-dark(#e11d48,#fb7185)]",
};

interface RunGridProps {
  /** Newest first, as the check stores it. */
  history: MonthlyCheckRun[];
  /** How many squares to draw, so a check with two runs doesn't look the same as one with twelve. */
  slots?: number;
  size?: "sm" | "md";
}

/**
 * One square per run, oldest on the left and newest on the right, coloured by how it went: the
 * run-history grid Airflow shows for a pipeline. Empty outlines are runs that haven't happened.
 */
export function RunGrid({ history, slots = 12, size = "md" }: RunGridProps) {
  const runs = history.slice(0, slots).reverse();
  const empty = Math.max(0, slots - runs.length);
  const cell = size === "sm" ? "size-3.5 rounded-[4px]" : "size-6 rounded-md";
  const summary =
    runs.length === 0
      ? "No runs yet"
      : `${runs.length} ${runs.length === 1 ? "run" : "runs"}, latest: ${STATUS_LABEL[runs[runs.length - 1].status]}`;

  return (
    <div role="img" aria-label={`Run history: ${summary}`} className="flex flex-wrap items-center gap-1">
      {Array.from({ length: empty }, (_, index) => (
        <span
          key={`empty-${index}`}
          aria-hidden="true"
          className={`${cell} border border-dashed border-[var(--border-strong)]`}
        />
      ))}
      {runs.map((run) => (
        <span
          key={run.ran_at}
          aria-hidden="true"
          title={`${formatShortDate(run.ran_at)}: ${STATUS_LABEL[run.status]}. ${run.headline}`}
          className={`${cell} ${CELL_STYLE[run.status]}`}
        />
      ))}
    </div>
  );
}

export function RunGridLegend() {
  const items: CheckStatus[] = ["all_good", "worth_a_look", "broken"];
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-tertiary)]">
      {items.map((status) => (
        <li key={status} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2.5 rounded-sm ${CELL_STYLE[status]}`} />
          {STATUS_LABEL[status]}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2.5 rounded-sm border border-dashed border-[var(--border-strong)]" />
        Not run yet
      </li>
    </ul>
  );
}
