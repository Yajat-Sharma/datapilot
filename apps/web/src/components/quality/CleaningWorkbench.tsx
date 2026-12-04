"use client";

import { useState } from "react";
import { AlertCircle, ChevronDown, Eye, History, Play, Plus, RotateCcw, SlidersHorizontal, Trash2, Undo2 } from "lucide-react";
import type {
  CleaningOperation,
  CleaningOperationType,
  ColumnProfile,
  SnapshotMeta,
  TargetDtype,
  TextCaseStyle,
} from "@/types/quality";

interface CleaningWorkbenchProps {
  columns: ColumnProfile[];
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
};

function describeOperation(op: CleaningOperation): string {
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
  }
}

export function CleaningWorkbench({
  columns,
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
