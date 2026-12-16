"use client";

import { useState } from "react";
import { AlertCircle, ChevronDown, Eye, History, Play, Plus, RotateCcw, SlidersHorizontal, Trash2, Undo2 } from "lucide-react";
import type {
  CleaningOperation,
  CleaningOperationType,
  ColumnProfile,
  DateOrder,
  NearDuplicateGroup,
  SnapshotMeta,
  TargetDtype,
  TextCaseStyle,
  TextCluster,
} from "@/types/quality";

interface CleaningWorkbenchProps {
  columns: ColumnProfile[];
  /** Rows sharing an ID or email but differing elsewhere, shown for review only. */
  nearDuplicateGroups?: NearDuplicateGroup[];
  /** All such groups found; the list above may be cut short. */
  nearDuplicateGroupCount?: number;
  queuedOperations: CleaningOperation[];
  history: SnapshotMeta[];
  currentVersion: number;
  canUndo: boolean;
  isBusy: boolean;
  onAddOperation: (operation: CleaningOperation) => void;
  onRemoveOperation: (index: number) => void;
  onClearQueue: () => void;
  onPreview: () => void;
  onApply: () => void;
  /** True only when the current queue is exactly what was last previewed. */
  canApply: boolean;
  onUndo: () => void;
  onReset: () => void;
  /** A problem with the last preview/apply/undo, shown inside this section rather than at the top. */
  error?: string | null;
  onDismissError?: () => void;
}

const isNumericDtype = (dtype: string) => /^(u?int|Int|UInt|float|Float)/.test(dtype);
const isBoolDtype = (dtype: string) => /^bool/i.test(dtype);
const isDateDtype = (dtype: string) => /^datetime/i.test(dtype);

/** Only offer columns the chosen fix can actually work on, so a preview never fails on type. */
export function columnsForOperation(op: CleaningOperationType, columns: ColumnProfile[]): ColumnProfile[] {
  switch (op) {
    case "fill_missing_numeric":
      return columns.filter((c) => isNumericDtype(c.pandas_dtype) && !isBoolDtype(c.pandas_dtype));
    case "fill_missing_categorical":
      return columns.filter((c) => !isNumericDtype(c.pandas_dtype) && !isBoolDtype(c.pandas_dtype));
    case "trim_whitespace":
    case "standardize_text_case":
    case "standardize_dates":
      return columns.filter(
        (c) =>
          !isNumericDtype(c.pandas_dtype) && !isBoolDtype(c.pandas_dtype) && !isDateDtype(c.pandas_dtype)
      );
    default:
      return columns;
  }
}

const NO_COLUMNS_MESSAGE: Partial<Record<CleaningOperationType, string>> = {
  fill_missing_numeric: "There are no number columns in this file to fill.",
  fill_missing_categorical: "There are no text columns in this file to fill.",
  trim_whitespace: "There are no text columns in this file to tidy.",
  standardize_text_case: "There are no text columns in this file to tidy.",
  standardize_dates: "There are no text columns with dates in this file.",
};

const DATE_ORDER_LABEL: Record<DateOrder, string> = {
  auto: "read from the values",
  DMY: "day first",
  MDY: "month first",
};

/** Map every other spelling in a cluster onto the one the user chose to keep. */
export function mergeOperationForCluster(column: string, cluster: TextCluster, keep: string): CleaningOperation {
  const valueMap: Record<string, string> = {};
  for (const variant of cluster.variants) {
    if (variant.value !== keep) {
      valueMap[variant.value] = keep;
    }
  }
  return { operation_type: "merge_text_values", columns: [column], value_map: valueMap };
}

export function describeOperation(op: CleaningOperation): string {
  switch (op.operation_type) {
    case "remove_duplicates":
      return "Remove duplicate rows (keep first)";
    case "fill_missing_numeric":
      return `Fill empty cells in ${op.columns.join(", ")} with the ${op.strategy}`;
    case "fill_missing_categorical":
      return op.strategy === "custom"
        ? `Fill empty cells in ${op.columns.join(", ")} with "${op.custom_value}"`
        : `Fill empty cells in ${op.columns.join(", ")} with the most common value`;
    case "remove_columns":
      return `Remove column(s): ${op.columns.join(", ")}`;
    case "convert_dtype":
      return `Convert ${op.columns[0]} to ${op.target_dtype}`;
    case "trim_whitespace":
      return op.columns.length > 0
        ? `Remove extra spaces in ${op.columns.join(", ")}`
        : "Remove extra spaces in all text columns";
    case "standardize_text_case":
      return op.case_style === "most_frequent" || !op.case_style
        ? `Merge case variants to the most common spelling in ${op.columns.join(", ")}`
        : `Standardize text case (${op.case_style}) in ${op.columns.join(", ")}`;
    case "standardize_dates":
      return `Write dates in ${op.columns.join(", ")} as YYYY-MM-DD (${DATE_ORDER_LABEL[op.date_order ?? "auto"]})`;
    case "merge_text_values": {
      const kept = Array.from(new Set(Object.values(op.value_map ?? {})));
      const merged = Object.keys(op.value_map ?? {});
      return `In ${op.columns[0]}, change ${merged.map((v) => `"${v}"`).join(", ")} to "${kept.join('", "')}"`;
    }
  }
}

export function CleaningWorkbench({
  columns,
  nearDuplicateGroups = [],
  nearDuplicateGroupCount,
  queuedOperations,
  history,
  currentVersion,
  canUndo,
  isBusy,
  onAddOperation,
  onRemoveOperation,
  onClearQueue,
  onPreview,
  onApply,
  canApply,
  onUndo,
  onReset,
  error,
  onDismissError,
}: CleaningWorkbenchProps) {
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [opType, setOpType] = useState<CleaningOperationType>("remove_duplicates");
  const [selectedColumn, setSelectedColumn] = useState<string>(columns[0]?.name ?? "");
  const [numericStrategy, setNumericStrategy] = useState<"mean" | "median">("median");
  const [catStrategy, setCatStrategy] = useState<"mode" | "custom">("mode");
  const [customValue, setCustomValue] = useState<string>("Unknown");
  const [targetDtype, setTargetDtype] = useState<TargetDtype>("float");
  const [trimAllText, setTrimAllText] = useState<boolean>(true);
  const [caseStyle, setCaseStyle] = useState<TextCaseStyle>("most_frequent");
  const [dateOrder, setDateOrder] = useState<DateOrder>("auto");
  // Chosen spelling per cluster, keyed "column::cluster index"; defaults to the suggestion.
  const [clusterChoice, setClusterChoice] = useState<Record<string, string>>({});
  const clusterColumns = columns.filter((c) => (c.text_clusters?.length ?? 0) > 0);
  const totalNearDuplicates = nearDuplicateGroupCount ?? nearDuplicateGroups.length;
  const [showBuilder, setShowBuilder] = useState<boolean>(true);
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const isFill = opType === "fill_missing_numeric" || opType === "fill_missing_categorical";
  // For fills, list columns that actually have empty cells first.
  const eligibleColumns = isFill
    ? [...columnsForOperation(opType, columns)].sort((a, b) => b.missing_count - a.missing_count)
    : columnsForOperation(opType, columns);
  const effectiveCol = eligibleColumns.some((c) => c.name === selectedColumn)
    ? selectedColumn
    : eligibleColumns[0]?.name ?? "";
  const needsColumn =
    opType !== "remove_duplicates" && !(opType === "trim_whitespace" && trimAllText);
  const noColumns = needsColumn && eligibleColumns.length === 0;

  const handleAddClick = () => {
    if (opType === "remove_duplicates") {
      onAddOperation({ operation_type: "remove_duplicates", columns: [] });
      return;
    }
    if (!effectiveCol && !(opType === "trim_whitespace" && trimAllText)) {
      return;
    }

    if (opType === "fill_missing_numeric") {
      onAddOperation({
        operation_type: "fill_missing_numeric",
        columns: [effectiveCol],
        strategy: numericStrategy,
      });
    } else if (opType === "fill_missing_categorical") {
      onAddOperation({
        operation_type: "fill_missing_categorical",
        columns: [effectiveCol],
        strategy: catStrategy,
        custom_value: catStrategy === "custom" ? customValue : null,
      });
    } else if (opType === "remove_columns") {
      onAddOperation({
        operation_type: "remove_columns",
        columns: [effectiveCol],
      });
    } else if (opType === "convert_dtype") {
      onAddOperation({
        operation_type: "convert_dtype",
        columns: [effectiveCol],
        target_dtype: targetDtype,
      });
    } else if (opType === "trim_whitespace") {
      onAddOperation({
        operation_type: "trim_whitespace",
        columns: trimAllText ? [] : [effectiveCol],
      });
    } else if (opType === "standardize_text_case") {
      onAddOperation({
        operation_type: "standardize_text_case",
        columns: [effectiveCol],
        case_style: caseStyle,
      });
    } else if (opType === "standardize_dates") {
      onAddOperation({
        operation_type: "standardize_dates",
        columns: [effectiveCol],
        date_order: dateOrder,
      });
    }
  };

  return (
    <section
      aria-labelledby="workbench-heading"
      className="space-y-6 rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="workbench-heading" className="text-base font-semibold text-[#1d1d1f]">
            Custom Cleaning &amp; Controls
          </h2>
          <p className="mt-0.5 text-xs text-[#6e6e73]">
            Pick only the fixes you want. Everything else in your file stays exactly as you uploaded it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={showBuilder}
            onClick={() => setShowBuilder((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7]"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            <span>{showBuilder ? "Hide Custom Rules" : "Custom Rule Builder"}</span>
            <ChevronDown
              className={`size-3.5 transition-transform ${showBuilder ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            disabled={!canUndo || isBusy}
            onClick={onUndo}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            disabled={!canUndo || isBusy}
            aria-expanded={confirmReset}
            aria-controls="reset-confirmation"
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reset to Original</span>
          </button>
        </div>
      </div>

      {confirmReset && canUndo && (
        <div
          id="reset-confirmation"
          role="alertdialog"
          aria-labelledby="reset-confirmation-text"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-sm text-rose-900"
        >
          <p id="reset-confirmation-text">
            Discard all {Math.max(history.length - 1, 0)} cleaning version(s) and return to the
            original upload? This can&apos;t be undone.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmReset(false)}
              className="rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
            >
              Keep versions
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setConfirmReset(false);
                onReset();
              }}
              className="rounded-full bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
            >
              Reset to original
            </button>
          </div>
        </div>
      )}

      {/* Add operation form */}
      {showBuilder && (
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-black/6 bg-[#fbfbfd] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="op-type-select" className="block text-xs font-medium text-[#6e6e73]">
            Operation
          </label>
          <select
            id="op-type-select"
            value={opType}
            onChange={(e) => setOpType(e.target.value as CleaningOperationType)}
            className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
          >
            <option value="remove_duplicates">Remove duplicate rows</option>
            <option value="fill_missing_numeric">Fill empty number cells</option>
            <option value="fill_missing_categorical">Fill empty text cells</option>
            <option value="trim_whitespace">Remove extra spaces</option>
            <option value="standardize_text_case">Fix mixed spelling / case</option>
            <option value="standardize_dates">Write dates as YYYY-MM-DD</option>
            <option value="convert_dtype">Change column type</option>
            <option value="remove_columns">Delete a column</option>
          </select>
        </div>

        {opType !== "remove_duplicates" && (
          <div>
            <label htmlFor="op-column-select" className="block text-xs font-medium text-[#6e6e73]">
              Target Column
            </label>
            <select
              id="op-column-select"
              value={effectiveCol}
              disabled={opType === "trim_whitespace" && trimAllText}
              onChange={(e) => setSelectedColumn(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f] disabled:opacity-50"
            >
              {eligibleColumns.map((col) => (
                <option key={col.name} value={col.name}>
                  {col.name}
                  {(opType === "fill_missing_numeric" || opType === "fill_missing_categorical") &&
                  col.missing_count > 0
                    ? ` (${col.missing_count} empty)`
                    : ""}
                </option>
              ))}
            </select>
            {noColumns && (
              <p className="mt-1.5 text-xs text-[#6e6e73]">{NO_COLUMNS_MESSAGE[opType]}</p>
            )}
          </div>
        )}

        {opType === "fill_missing_numeric" && (
          <div>
            <label htmlFor="numeric-strategy" className="block text-xs font-medium text-[#6e6e73]">
              Fill Strategy
            </label>
            <select
              id="numeric-strategy"
              value={numericStrategy}
              onChange={(e) => setNumericStrategy(e.target.value as "mean" | "median")}
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
            >
              <option value="median">Median</option>
              <option value="mean">Mean</option>
            </select>
          </div>
        )}

        {opType === "fill_missing_categorical" && (
          <>
            <div>
              <label htmlFor="cat-strategy" className="block text-xs font-medium text-[#6e6e73]">
                Fill Strategy
              </label>
              <select
                id="cat-strategy"
                value={catStrategy}
                onChange={(e) => setCatStrategy(e.target.value as "mode" | "custom")}
                className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
              >
                <option value="mode">Mode (most frequent)</option>
                <option value="custom">Custom value</option>
              </select>
            </div>
            {catStrategy === "custom" && (
              <div>
                <label htmlFor="custom-fill-val" className="block text-xs font-medium text-[#6e6e73]">
                  Custom Fill Value
                </label>
                <input
                  id="custom-fill-val"
                  type="text"
                  value={customValue}
                  onChange={(e) => setCustomValue(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
                />
              </div>
            )}
          </>
        )}

        {opType === "convert_dtype" && (
          <div>
            <label htmlFor="target-dtype-select" className="block text-xs font-medium text-[#6e6e73]">
              Target Type
            </label>
            <select
              id="target-dtype-select"
              value={targetDtype}
              onChange={(e) => setTargetDtype(e.target.value as TargetDtype)}
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
            >
              <option value="integer">Integer</option>
              <option value="float">Float (decimal)</option>
              <option value="string">String (text)</option>
              <option value="boolean">Boolean</option>
              <option value="datetime">Datetime</option>
            </select>
          </div>
        )}

        {opType === "trim_whitespace" && (
          <div className="flex items-end pb-1.5">
            <label
              htmlFor="trim-all-checkbox"
              className="branded-check inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#1d1d1f]"
            >
              <input
                id="trim-all-checkbox"
                type="checkbox"
                checked={trimAllText}
                onChange={(e) => setTrimAllText(e.target.checked)}
                className="size-4 rounded"
              />
              <span>Apply to all text columns</span>
            </label>
          </div>
        )}

        {opType === "standardize_text_case" && (
          <div>
            <label htmlFor="case-style-select" className="block text-xs font-medium text-[#6e6e73]">
              Case Style
            </label>
            <select
              id="case-style-select"
              value={caseStyle}
              onChange={(e) => setCaseStyle(e.target.value as TextCaseStyle)}
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
            >
              <option value="most_frequent">Most common spelling (USA, usa → USA)</option>
              <option value="title">Title Case (e.g. North America)</option>
              <option value="lower">lowercase</option>
              <option value="upper">UPPERCASE</option>
            </select>
          </div>
        )}

        {opType === "standardize_dates" && (
          <div>
            <label htmlFor="date-order-select" className="block text-xs font-medium text-[#6e6e73]">
              Dates like 05/03/2026 are
            </label>
            <select
              id="date-order-select"
              value={dateOrder}
              onChange={(e) => setDateOrder(e.target.value as DateOrder)}
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
            >
              <option value="auto">Read from the other values (never guessed)</option>
              <option value="DMY">Day first (5 March)</option>
              <option value="MDY">Month first (May 3)</option>
            </select>
          </div>
        )}

        <div className="flex items-end">
          <button
            type="button"
            disabled={isBusy || noColumns}
            onClick={handleAddClick}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1d1d1f] px-4 py-2 text-sm font-medium text-white transition hover:bg-black disabled:opacity-50"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Add Operation</span>
          </button>
        </div>
        </div>
      )}

      {/* Suggestions that need a person's choice: never applied automatically */}
      {(clusterColumns.length > 0 || totalNearDuplicates > 0) && (
        <div className="space-y-4 rounded-2xl border border-black/6 bg-[#fbfbfd] p-4">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6e6e73]">
              Worth a look
            </h3>
            <p className="mt-0.5 text-xs text-[#6e6e73]">
              DataPilot never changes these on its own. Pick what to keep, or leave them as they are.
            </p>
          </div>

          {clusterColumns.map((col) =>
            (col.text_clusters ?? []).map((cluster, index) => {
              const key = `${col.name}::${index}`;
              const keep = clusterChoice[key] ?? cluster.suggested_value;
              const keepIsVariant = cluster.variants.some((v) => v.value === keep);
              return (
                <fieldset
                  key={key}
                  className="rounded-xl border border-black/8 bg-white px-4 py-3"
                >
                  <legend className="px-1 text-sm font-medium text-[#1d1d1f]">
                    Similar spellings in {col.name}
                  </legend>
                  <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1.5">
                    {cluster.variants.map((variant) => (
                      <label
                        key={variant.value}
                        className="inline-flex cursor-pointer items-center gap-2 text-sm text-[#1d1d1f]"
                      >
                        <input
                          type="radio"
                          name={`cluster-${key}`}
                          value={variant.value}
                          checked={keep === variant.value}
                          onChange={() => setClusterChoice((prev) => ({ ...prev, [key]: variant.value }))}
                        />
                        <span>
                          &ldquo;{variant.value}&rdquo;{" "}
                          <span className="text-xs text-[#86868b]">({variant.count} rows)</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      onAddOperation(
                        mergeOperationForCluster(col.name, cluster, keepIsVariant ? keep : cluster.suggested_value)
                      )
                    }
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:bg-[#f5f5f7] disabled:opacity-50"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Use &ldquo;{keepIsVariant ? keep : cluster.suggested_value}&rdquo; for all of these</span>
                  </button>
                </fieldset>
              );
            })
          )}

          {totalNearDuplicates > 0 && (
            <div className="rounded-xl border border-black/8 bg-white px-4 py-3">
              <p className="text-sm font-medium text-[#1d1d1f]">
                {totalNearDuplicates} set(s) of rows share an ID or email but differ elsewhere
              </p>
              <p className="mt-0.5 text-xs text-[#6e6e73]">
                They may be the same record entered twice, or a real update. Nothing is removed: check
                them in your source file.
              </p>
              <ul className="mt-3 space-y-3">
                {nearDuplicateGroups.map((group) => {
                  const shown = [group.key_column, ...group.differing_columns.slice(0, 4)];
                  return (
                    <li key={`${group.key_column}-${group.key_value}`}>
                      <p className="text-xs text-[#1d1d1f]">
                        {group.key_column} <span className="font-mono">{group.key_value}</span>: rows{" "}
                        {group.row_numbers.join(", ")} differ in {group.differing_columns.join(", ")}
                      </p>
                      <div className="mt-1.5 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-[#6e6e73]">
                              <th scope="col" className="py-1 pr-3 font-medium">Row</th>
                              {shown.map((c) => (
                                <th key={c} scope="col" className="py-1 pr-3 font-medium">{c}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {group.rows.map((row, i) => (
                              <tr key={group.row_numbers[i] ?? i} className="border-t border-black/6">
                                <td className="py-1 pr-3 text-[#86868b]">{group.row_numbers[i]}</td>
                                {shown.map((c) => (
                                  <td key={c} className="py-1 pr-3 text-[#1d1d1f]">
                                    {row[c] === null || row[c] === undefined ? "(empty)" : String(row[c])}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {totalNearDuplicates > nearDuplicateGroups.length && (
                <p className="mt-2 text-xs text-[#6e6e73]">
                  Showing the first {nearDuplicateGroups.length} of {totalNearDuplicates}.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Queued Operations */}
      {queuedOperations.length > 0 && (
        <div>
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6e6e73]">
              Queued Operations ({queuedOperations.length})
            </h3>
            <button
              type="button"
              onClick={onClearQueue}
              className="text-xs font-medium text-[#6e6e73] hover:text-[#1d1d1f]"
            >
              Clear queue
            </button>
          </div>

          <ul className="mt-2.5 space-y-2">
            {queuedOperations.map((op, index) => (
              <li
                key={`${op.operation_type}-${index}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-black/6 bg-[#fbfbfd] px-4 py-2.5 text-sm"
              >
                <span className="text-[#1d1d1f]">
                  <span className="mr-2 font-mono text-xs text-[#86868b]">{index + 1}.</span>
                  {describeOperation(op)}
                </span>
                <button
                  type="button"
                  aria-label={`Remove queued operation ${index + 1}`}
                  onClick={() => onRemoveOperation(index)}
                  className="rounded-full p-1 text-[#6e6e73] hover:bg-black/5 hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={onPreview}
              className="inline-flex items-center gap-2 rounded-full border border-[#0071e3] bg-white px-5 py-2 text-sm font-medium text-[#0071e3] transition hover:bg-[#0071e3]/5 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Eye className="size-4" aria-hidden="true" />
              <span>Preview Changes</span>
            </button>

            <button
              type="button"
              disabled={isBusy || !canApply}
              aria-describedby={canApply ? undefined : "apply-requires-preview"}
              onClick={onApply}
              className="inline-flex items-center gap-2 rounded-full bg-[#0071e3] px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#0077ed] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className="size-4" aria-hidden="true" />
              <span>Apply Cleaning</span>
            </button>
          </div>
          {!canApply && (
            <p id="apply-requires-preview" className="mt-2 text-xs text-[#6e6e73]">
              Preview these changes first. Apply unlocks once you&apos;ve seen their impact.
            </p>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-900"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">That change couldn&apos;t be made</p>
            <p className="mt-0.5 text-amber-800">{error}</p>
            <p className="mt-1 text-xs text-amber-800">
              Remove it from the list above and try a different fix or column.
            </p>
          </div>
          {onDismissError && (
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Reversible Snapshot History */}
      {history.length > 1 && (
        <div className="border-t border-black/6 pt-4">
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((prev) => !prev)}
            className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#6e6e73] hover:text-[#1d1d1f]"
          >
            <History className="size-3.5" aria-hidden="true" />
            <span>Version History (v{currentVersion} active)</span>
            <ChevronDown
              className={`size-3.5 transition-transform ${showHistory ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
          {showHistory && (
            <ol className="mt-2.5 flex flex-wrap gap-2">
              {history.map((snap) => (
                <li
                  key={snap.version}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    snap.version === currentVersion
                      ? "border-[#0071e3]/40 bg-[#0071e3]/8 font-semibold text-[#0071e3]"
                      : "border-black/8 bg-[#fbfbfd] text-[#6e6e73]"
                  }`}
                >
                  v{snap.version}: {snap.label} ({snap.quality_score}/100)
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
