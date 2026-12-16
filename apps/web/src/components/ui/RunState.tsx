import { AlertCircle, CheckCircle2, CircleDashed, Loader2, MinusCircle } from "lucide-react";

/**
 * One vocabulary for "where is this step", used by the pipeline view and the processing screen:
 * the same states workflow tools such as Airflow, Prefect and Dagster show on a run.
 */
export type RunState = "success" | "running" | "queued" | "failed" | "skipped";

export const RUN_STATE_LABEL: Record<RunState, string> = {
  success: "Done",
  running: "In progress",
  queued: "Queued",
  failed: "Stopped",
  skipped: "Skipped",
};

export const RUN_STATE_STYLE: Record<RunState, string> = {
  success: "bg-[var(--good-soft)] text-[var(--good-ink)]",
  running: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
  queued: "bg-[var(--bg-subtle)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)]",
  failed: "bg-[light-dark(#fff1f2,rgba(244,63,94,0.16))] text-[light-dark(#be123c,#fda4af)]",
  skipped: "bg-[var(--bg-subtle)] text-[var(--ink-tertiary)] ring-1 ring-inset ring-[var(--border-hairline)]",
};

export function RunStateIcon({ state, className = "size-4" }: { state: RunState; className?: string }) {
  switch (state) {
    case "success":
      return <CheckCircle2 className={`${className} text-[var(--good-ink)]`} aria-hidden="true" />;
    case "running":
      return <Loader2 className={`${className} animate-spin text-[var(--accent-ink)]`} aria-hidden="true" />;
    case "failed":
      return <AlertCircle className={`${className} text-[light-dark(#e11d48,#fb7185)]`} aria-hidden="true" />;
    case "skipped":
      return <MinusCircle className={`${className} text-[var(--ink-tertiary)]`} aria-hidden="true" />;
    default:
      return <CircleDashed className={`${className} text-[var(--ink-tertiary)]`} aria-hidden="true" />;
  }
}

export function RunStateBadge({ state, label }: { state: RunState; label?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${RUN_STATE_STYLE[state]}`}
    >
      <RunStateIcon state={state} className="size-3" />
      {label ?? RUN_STATE_LABEL[state]}
    </span>
  );
}

/** "850 ms" or "2.4 s", for the time a step took. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}
