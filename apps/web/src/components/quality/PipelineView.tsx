import { ArrowRight, Download, FileInput } from "lucide-react";
import { RunStateBadge, RunStateIcon, type RunState } from "@/components/ui/RunState";
import type { CleaningOperation, SnapshotMeta } from "@/types/quality";

interface PipelineViewProps {
  /** Version 0 is the upload as it came in; every later entry is a fix that was committed. */
  history: SnapshotMeta[];
  /** Fixes added to the queue but not yet applied. */
  queuedOperations: CleaningOperation[];
  describeOperation: (operation: CleaningOperation) => string;
  /** True while a preview or apply is running. */
  isBusy: boolean;
}

interface PipelineNode {
  key: string;
  title: string;
  detail: string;
  state: RunState;
  rows?: number;
  rowDelta?: number;
  score?: number;
  time?: string;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function buildPipelineNodes(
  history: SnapshotMeta[],
  queuedOperations: CleaningOperation[],
  describeOperation: (operation: CleaningOperation) => string,
  isBusy: boolean
): PipelineNode[] {
  const nodes: PipelineNode[] = history.map((snap, index) => ({
    key: `v${snap.version}`,
    title: index === 0 ? "Your upload" : snap.label,
    detail: index === 0 ? "Exactly as you uploaded it" : `Version ${snap.version}`,
    state: "success",
    rows: snap.row_count,
    rowDelta: index === 0 ? undefined : snap.row_count - history[index - 1].row_count,
    score: snap.quality_score,
    time: formatTime(snap.created_at),
  }));

  queuedOperations.forEach((operation, index) => {
    nodes.push({
      key: `q${index}`,
      title: describeOperation(operation),
      detail: isBusy && index === 0 ? "Running" : "Waiting to be applied",
      state: isBusy && index === 0 ? "running" : "queued",
    });
  });

  return nodes;
}

function RowDelta({ delta }: { delta: number }) {
  if (delta === 0) return <span className="text-[var(--ink-tertiary)]">no rows changed</span>;
  return (
    <span className={delta < 0 ? "text-[var(--warn-ink)]" : "text-[var(--good-ink)]"}>
      {delta > 0 ? "+" : "−"}
      {Math.abs(delta).toLocaleString()} rows
    </span>
  );
}

/**
 * The file's journey as a left-to-right graph: the upload, each fix that was applied, any fixes
 * still queued, and the cleaned file at the end. It reads the same version history the undo
 * button uses, so nothing here is new data.
 */
export function PipelineView({ history, queuedOperations, describeOperation, isBusy }: PipelineViewProps) {
  if (history.length === 0) return null;
  const nodes = buildPipelineNodes(history, queuedOperations, describeOperation, isBusy);
  const applied = history.length - 1;
  const last = history[history.length - 1];
  const first = history[0];

  return (
    <section
      aria-labelledby="pipeline-heading"
      className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 id="pipeline-heading" className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
            Cleaning pipeline
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            {applied === 0
              ? "Nothing has been changed yet in your workspace. Applied fixes will appear here."
              : `${applied} ${applied === 1 ? "step" : "steps"} applied: ${first.row_count.toLocaleString()} → ${last.row_count.toLocaleString()} rows, quality score ${Math.round(first.quality_score)} → ${Math.round(last.quality_score)}.`}
          </p>
        </div>
      </div>

      <ol
        aria-label="Cleaning pipeline steps"
        className="mt-6 flex items-stretch gap-2 overflow-x-auto pb-3"
        // Lets keyboard users scroll a graph that is wider than the page.
        tabIndex={0}
      >
        {nodes.map((node, index) => (
          <li key={node.key} className="flex shrink-0 items-center gap-2">
            <div
              className={`flex h-full w-56 flex-col rounded-2xl border p-3.5 ${
                node.state === "queued"
                  ? "border-dashed border-[var(--border-strong)] bg-transparent"
                  : node.state === "running"
                  ? "border-[var(--accent-ink)]/40 bg-[var(--accent-soft)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink-tertiary)]">
                  {index === 0 ? (
                    <FileInput className="size-3.5" aria-hidden="true" />
                  ) : (
                    <RunStateIcon state={node.state} className="size-3.5" />
                  )}
                  {node.time || " "}
                </span>
                <RunStateBadge state={node.state} />
              </div>
              <p className="mt-2 text-sm font-medium leading-snug text-[var(--ink-primary)]">{node.title}</p>
              <p className="mt-0.5 text-xs text-[var(--ink-tertiary)]">{node.detail}</p>
              {node.rows !== undefined ? (
                <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                  <div>
                    <dt className="text-[var(--ink-tertiary)]">Rows</dt>
                    <dd className="font-medium tabular-nums text-[var(--ink-primary)]">
                      {node.rows.toLocaleString()}
                    </dd>
                    {node.rowDelta !== undefined ? (
                      <dd className="text-[11px]">
                        <RowDelta delta={node.rowDelta} />
                      </dd>
                    ) : null}
                  </div>
                  <div>
                    <dt className="text-[var(--ink-tertiary)]">Quality</dt>
                    <dd className="font-medium tabular-nums text-[var(--ink-primary)]">
                      {Math.round(node.score ?? 0)}
                    </dd>
                  </div>
                </dl>
              ) : null}
            </div>
            <ArrowRight className="size-4 shrink-0 text-[var(--ink-tertiary)]" aria-hidden="true" />
          </li>
        ))}

        <li className="flex shrink-0 items-center">
          <div className="flex h-full w-48 flex-col justify-between rounded-2xl border border-[var(--accent-ink)]/30 bg-[var(--accent-soft)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <Download className="size-4 text-[var(--accent-ink)]" aria-hidden="true" />
              <RunStateBadge
                state={queuedOperations.length > 0 ? "queued" : "success"}
                label={queuedOperations.length > 0 ? "After queue" : "Ready"}
              />
            </div>
            <p className="mt-2 text-sm font-medium text-[var(--ink-primary)]">Cleaned file</p>
            <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
              {applied ? "Download your saved version below." : "Download the automatic copy above."}
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}
