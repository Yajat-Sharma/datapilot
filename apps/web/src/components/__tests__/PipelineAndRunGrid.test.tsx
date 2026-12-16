import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RunGrid } from "@/components/monthly/RunGrid";
import { PipelineView, buildPipelineNodes } from "@/components/quality/PipelineView";
import { formatDuration } from "@/components/ui/RunState";
import type { MonthlyCheckRun } from "@/types/monthly";
import type { CleaningOperation, SnapshotMeta } from "@/types/quality";

const HISTORY: SnapshotMeta[] = [
  { version: 0, label: "Original upload", created_at: "2026-12-01T09:00:00Z", row_count: 100, column_count: 4, quality_score: 62 },
  { version: 1, label: "Remove duplicate rows", created_at: "2026-12-01T09:05:00Z", row_count: 94, column_count: 4, quality_score: 80 },
];
const QUEUED: CleaningOperation[] = [{ operation_type: "trim_whitespace", columns: [] }];
const describe_ = (op: CleaningOperation) => `Op: ${op.operation_type}`;

describe("PipelineView", () => {
  it("shows the upload, each applied fix, the queue and the cleaned file in order", () => {
    render(<PipelineView history={HISTORY} queuedOperations={QUEUED} describeOperation={describe_} isBusy={false} />);
    const steps = within(screen.getByRole("list", { name: "Cleaning pipeline steps" })).getAllByRole("listitem");
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveTextContent("Your upload");
    expect(steps[1]).toHaveTextContent("Remove duplicate rows");
    expect(steps[1]).toHaveTextContent("6 rows");
    expect(steps[2]).toHaveTextContent("Op: trim_whitespace");
    expect(steps[2]).toHaveTextContent("Queued");
    expect(steps[3]).toHaveTextContent("Cleaned file");
    expect(screen.getByText(/1 step applied: 100 → 94 rows, quality score 62 → 80/)).toBeInTheDocument();
  });

  it("marks the first queued fix as in progress while a preview or apply is running", () => {
    const nodes = buildPipelineNodes(HISTORY, QUEUED, describe_, true);
    expect(nodes[nodes.length - 1].state).toBe("running");
  });

  it("explains an untouched file instead of showing a one-box graph with numbers", () => {
    render(<PipelineView history={[HISTORY[0]]} queuedOperations={[]} describeOperation={describe_} isBusy={false} />);
    expect(screen.getByText(/Nothing has been changed yet/)).toBeInTheDocument();
  });
});

describe("RunGrid", () => {
  const runs: MonthlyCheckRun[] = [
    { ran_at: "2026-12-01T00:00:00Z", filename: "dec.csv", status: "broken", headline: "A column vanished" },
    { ran_at: "2026-11-01T00:00:00Z", filename: "nov.csv", status: "all_good", headline: "Nothing unusual" },
  ];

  it("describes the history for screen readers, with the newest run last", () => {
    render(<RunGrid history={runs} slots={4} />);
    expect(screen.getByRole("img", { name: "Run history: 2 runs, latest: Something broke" })).toBeInTheDocument();
  });

  it("says so when there are no runs yet", () => {
    render(<RunGrid history={[]} />);
    expect(screen.getByRole("img", { name: "Run history: No runs yet" })).toBeInTheDocument();
  });
});

describe("formatDuration", () => {
  it("uses ms under a second and seconds after", () => {
    expect(formatDuration(0)).toBe("1 ms");
    expect(formatDuration(850)).toBe("850 ms");
    expect(formatDuration(2400)).toBe("2.4 s");
    expect(formatDuration(12000)).toBe("12 s");
  });
});
