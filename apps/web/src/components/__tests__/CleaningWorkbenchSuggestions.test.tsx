import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CleaningWorkbench, mergeOperationForCluster } from "@/components/quality/CleaningWorkbench";
import type { ColumnProfile, NearDuplicateGroup } from "@/types/quality";

const CLUSTER = {
  variants: [
    { value: "North America", count: 5, percentage: 50 },
    { value: "N. America", count: 1, percentage: 10 },
    { value: "North Amercia", count: 1, percentage: 10 },
  ],
  suggested_value: "North America",
};

function column(name: string, extra: Partial<ColumnProfile> = {}): ColumnProfile {
  return {
    name,
    inferred_type: "categorical",
    pandas_dtype: "object",
    total_count: 10,
    non_null_count: 10,
    missing_count: 0,
    missing_percentage: 0,
    unique_count: 4,
    whitespace_issue_count: 0,
    quality_status: "warning",
    issues: [],
    numeric_stats: null,
    top_categories: [],
    ...extra,
  };
}

const NEAR_DUPLICATES: NearDuplicateGroup[] = [
  {
    key_column: "order_id",
    key_value: "A3",
    row_numbers: [3, 11],
    differing_columns: ["email"],
    rows: [
      { order_id: "A3", email: "a@x.com" },
      { order_id: "A3", email: "b@x.com" },
    ],
  },
];

function renderWorkbench(onAddOperation = vi.fn()) {
  render(
    <CleaningWorkbench
      columns={[column("region", { text_clusters: [CLUSTER] }), column("ordered")]}
      nearDuplicateGroups={NEAR_DUPLICATES}
      nearDuplicateGroupCount={1}
      queuedOperations={[]}
      history={[]}
      currentVersion={0}
      canUndo={false}
      isBusy={false}
      onAddOperation={onAddOperation}
      onRemoveOperation={vi.fn()}
      onClearQueue={vi.fn()}
      onPreview={vi.fn()}
      onApply={vi.fn()}
      canApply={false}
      onUndo={vi.fn()}
      onReset={vi.fn()}
    />
  );
  return onAddOperation;
}

describe("CleaningWorkbench suggestions", () => {
  it("maps every other spelling onto the one kept", () => {
    expect(mergeOperationForCluster("region", CLUSTER, "N. America")).toEqual({
      operation_type: "merge_text_values",
      columns: ["region"],
      value_map: { "North America": "N. America", "North Amercia": "N. America" },
    });
  });

  it("queues a merge only after the user picks the value to keep", () => {
    const onAdd = renderWorkbench();
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: /N\. America/ }));
    fireEvent.click(screen.getByRole("button", { name: /Use .N\. America. for all of these/ }));

    expect(onAdd).toHaveBeenCalledWith({
      operation_type: "merge_text_values",
      columns: ["region"],
      value_map: { "North America": "N. America", "North Amercia": "N. America" },
    });
  });

  it("lists near-duplicate rows for review without offering to delete them", () => {
    renderWorkbench();
    expect(screen.getByText(/1 set\(s\) of rows share an ID or email/)).toBeInTheDocument();
    expect(screen.getByText("b@x.com")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete|remove rows/i })).not.toBeInTheDocument();
  });

  it("builds a date standardization step with the chosen order", () => {
    const onAdd = renderWorkbench();
    fireEvent.change(screen.getByLabelText("Operation"), { target: { value: "standardize_dates" } });
    fireEvent.change(screen.getByLabelText("Target Column"), { target: { value: "ordered" } });
    fireEvent.change(screen.getByLabelText(/Dates like 05\/03\/2026 are/), { target: { value: "DMY" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Operation/ }));

    expect(onAdd).toHaveBeenCalledWith({
      operation_type: "standardize_dates",
      columns: ["ordered"],
      date_order: "DMY",
    });
  });
});
