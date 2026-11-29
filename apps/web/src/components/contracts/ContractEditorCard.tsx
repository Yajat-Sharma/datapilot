"use client";

import { useState } from "react";
import { Plus, Save, Trash2, X } from "lucide-react";
import type {
  ContractRule,
  ContractRuleType,
  DataContract,
  DataContractBase,
  ExpectedColumnType,
} from "@/types/contracts";
import type { CleaningOperation } from "@/types/quality";

interface ContractEditorCardProps {
  initialContract: DataContract | null;
  availableColumns: string[];
  currentDatasetId?: string | null;
  currentFilename?: string | null;
  activeRecipe?: CleaningOperation[];
  isBusy: boolean;
  onSave: (payload: DataContractBase, existingId?: string) => Promise<void>;
  onCancel: () => void;
}

export function ContractEditorCard({
  initialContract,
  availableColumns,
  currentDatasetId,
  currentFilename,
  activeRecipe = [],
  isBusy,
  onSave,
  onCancel,
}: ContractEditorCardProps) {
  const [name, setName] = useState(
    initialContract?.name ?? (currentFilename ? `${currentFilename} Checks` : "New Data Contract")
  );
  const [description, setDescription] = useState(initialContract?.description ?? "");
  const [rules, setRules] = useState<ContractRule[]>(initialContract?.rules ?? []);
  const [kpis, setKpis] = useState<string[]>(initialContract?.monitored_kpi_columns ?? []);
  const [attachRecipe, setAttachRecipe] = useState<boolean>(
    (initialContract?.linked_recipe?.length ?? 0) > 0
  );

  // Add-rule draft state
  const [ruleType, setRuleType] = useState<ContractRuleType>("required_column");
  const [ruleName, setRuleName] = useState("");
  const [ruleCol, setRuleCol] = useState(availableColumns[0] ?? "");
  const [severity, setSeverity] = useState<"error" | "warning">("error");
  const [minVal, setMinVal] = useState("");
  const [maxVal, setMaxVal] = useState("");
  const [allowedCsv, setAllowedCsv] = useState("");
  const [expectedType, setExpectedType] = useState<ExpectedColumnType>("numeric");
  const [minRows, setMinRows] = useState("1");
  const [maxRows, setMaxRows] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const handleAddRule = () => {
    setLocalError(null);
    const colScoped =
      ruleType !== "row_count_bounds" && ruleType !== "no_duplicate_rows";

    if (colScoped && !ruleCol.trim()) {
      setLocalError("Choose or enter a column name for this rule.");
      return;
    }

    const defaultLabel = (() => {
      switch (ruleType) {
        case "required_column":
          return `${ruleCol} is required`;
        case "unique_column":
          return `${ruleCol} must be unique`;
        case "numeric_range":
          return `${ruleCol} within numeric bounds`;
        case "allowed_values":
          return `${ruleCol} matches allowed categories`;
        case "expected_type":
          return `${ruleCol} expected ${expectedType}`;
        case "valid_datetime":
          return `${ruleCol} valid datetime`;
        case "row_count_bounds":
          return "Expected row count range";
        case "no_duplicate_rows":
          return "No duplicate rows";
      }
    })();

    const newRule: ContractRule = {
      id: `rule-${Date.now()}-${rules.length + 1}`,
      name: ruleName.trim() || defaultLabel,
      rule_type: ruleType,
      column: colScoped ? ruleCol.trim() : null,
      severity,
    };

    if (ruleType === "numeric_range") {
      const parsedMin = minVal.trim() === "" ? null : Number(minVal);
      const parsedMax = maxVal.trim() === "" ? null : Number(maxVal);
      if (parsedMin === null && parsedMax === null) {
        setLocalError("Provide a minimum or maximum value for numeric range check.");
        return;
      }
      if ((parsedMin !== null && Number.isNaN(parsedMin)) || (parsedMax !== null && Number.isNaN(parsedMax))) {
        setLocalError("Minimum and maximum bounds must be valid numbers.");
        return;
      }
      newRule.min_value = parsedMin;
      newRule.max_value = parsedMax;
    } else if (ruleType === "allowed_values") {
      const vals = allowedCsv
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      if (vals.length === 0) {
        setLocalError("Enter one or more comma-separated allowed values.");
        return;
      }
      newRule.allowed_values = vals;
      newRule.case_sensitive = true;
    } else if (ruleType === "expected_type") {
      newRule.expected_type = expectedType;
    } else if (ruleType === "row_count_bounds") {
      const pMin = minRows.trim() === "" ? null : Number(minRows);
      const pMax = maxRows.trim() === "" ? null : Number(maxRows);
      if (pMin === null && pMax === null) {
        setLocalError("Provide minimum or maximum rows.");
        return;
      }
      newRule.min_rows = pMin;
      newRule.max_rows = pMax;
    }

    setRules((prev) => [...prev, newRule]);
    setRuleName("");
  };

  const handleToggleKpi = (col: string) => {
    setKpis((prev) => (prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]));
  };

  const handleSubmit = async () => {
    setLocalError(null);
    if (!name.trim()) {
      setLocalError("Contract name cannot be empty.");
      return;
    }
    if (rules.length === 0 && (initialContract?.expected_schema.length ?? 0) === 0) {
      setLocalError("Add at least one validation rule before saving.");
      return;
    }

    const payload: DataContractBase = {
      name: name.trim(),
      description: description.trim(),
      source_dataset_id: initialContract?.source_dataset_id ?? currentDatasetId ?? null,
      source_filename: initialContract?.source_filename ?? currentFilename ?? null,
      rules,
      expected_schema: initialContract?.expected_schema ?? [],
      monitored_kpi_columns: kpis,
      linked_recipe: attachRecipe
        ? initialContract?.linked_recipe?.length
          ? initialContract.linked_recipe
          : activeRecipe
        : [],
    };
    await onSave(payload, initialContract?.id);
  };

  const showColInput = ruleType !== "row_count_bounds" && ruleType !== "no_duplicate_rows";

  return (
    <section
      aria-labelledby="contract-editor-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="contract-editor-heading" className="text-base font-semibold text-[#1d1d1f]">
            {initialContract ? `Edit Contract: ${initialContract.name}` : "Create Data Contract"}
          </h2>
          <p className="text-xs text-[#6e6e73]">
            Define deterministic validation rules and KPIs to monitor future uploads.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 rounded-full border border-black/10 px-3 py-1.5 text-xs font-medium text-[#6e6e73] hover:text-[#1d1d1f]"
        >
          <X className="size-3.5" aria-hidden="true" />
          <span>Close</span>
        </button>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contract-name-input" className="block text-xs font-medium text-[#6e6e73]">
            Contract Name
          </label>
          <input
            id="contract-name-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
          />
        </div>
        <div>
          <label htmlFor="contract-desc-input" className="block text-xs font-medium text-[#6e6e73]">
            Description (optional)
          </label>
          <input
            id="contract-desc-input"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Monthly sales integrity checks"
            className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm text-[#1d1d1f]"
          />
        </div>
      </div>

      {/* Rule Builder */}
      <div className="mt-5 rounded-2xl border border-black/8 bg-[#fbfbfd] p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6e6e73]">
          Add Validation Rule
        </h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="rule-type-select" className="block text-xs font-medium text-[#6e6e73]">
              Rule Type
            </label>
            <select
              id="rule-type-select"
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as ContractRuleType)}
              className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
            >
              <option value="required_column">Required (non-null)</option>
              <option value="unique_column">Unique column values</option>
              <option value="numeric_range">Numeric min / max range</option>
              <option value="allowed_values">Allowed category values</option>
              <option value="expected_type">Expected data type</option>
              <option value="valid_datetime">Valid datetime format</option>
              <option value="row_count_bounds">Min / max row count</option>
              <option value="no_duplicate_rows">No duplicate rows</option>
            </select>
          </div>

          {showColInput && (
            <div>
              <label htmlFor="rule-column-input" className="block text-xs font-medium text-[#6e6e73]">
                Column
              </label>
              <input
                id="rule-column-input"
                list="contract-available-columns"
                value={ruleCol}
                onChange={(e) => setRuleCol(e.target.value)}
                placeholder="Column name"
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
              />
              <datalist id="contract-available-columns">
                {availableColumns.map((col) => (
                  <option key={col} value={col} />
                ))}
              </datalist>
            </div>
          )}

          {ruleType === "numeric_range" && (
            <>
              <div>
                <label htmlFor="rule-min-val" className="block text-xs font-medium text-[#6e6e73]">
                  Min Value
                </label>
                <input
                  id="rule-min-val"
                  type="number"
                  value={minVal}
                  onChange={(e) => setMinVal(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
                />
              </div>
              <div>
                <label htmlFor="rule-max-val" className="block text-xs font-medium text-[#6e6e73]">
                  Max Value
                </label>
                <input
                  id="rule-max-val"
                  type="number"
                  value={maxVal}
                  onChange={(e) => setMaxVal(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
                />
              </div>
            </>
          )}

          {ruleType === "allowed_values" && (
            <div>
              <label htmlFor="rule-allowed-csv" className="block text-xs font-medium text-[#6e6e73]">
                Allowed Values (comma-separated)
              </label>
              <input
                id="rule-allowed-csv"
                type="text"
                value={allowedCsv}
                onChange={(e) => setAllowedCsv(e.target.value)}
                placeholder="paid, pending, refunded"
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
              />
            </div>
          )}

          {ruleType === "expected_type" && (
            <div>
              <label htmlFor="rule-expected-type" className="block text-xs font-medium text-[#6e6e73]">
                Expected Type
              </label>
              <select
                id="rule-expected-type"
                value={expectedType}
                onChange={(e) => setExpectedType(e.target.value as ExpectedColumnType)}
                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
              >
                <option value="numeric">Numeric</option>
                <option value="integer">Integer</option>
                <option value="float">Float</option>
                <option value="categorical">Categorical</option>
                <option value="boolean">Boolean</option>
                <option value="datetime">Datetime</option>
                <option value="text">Text</option>
              </select>
            </div>
          )}

          {ruleType === "row_count_bounds" && (
            <>
              <div>
                <label htmlFor="rule-min-rows" className="block text-xs font-medium text-[#6e6e73]">
                  Min Rows
                </label>
                <input
                  id="rule-min-rows"
                  type="number"
                  value={minRows}
                  onChange={(e) => setMinRows(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
                />
              </div>
              <div>
                <label htmlFor="rule-max-rows" className="block text-xs font-medium text-[#6e6e73]">
                  Max Rows
                </label>
                <input
                  id="rule-max-rows"
                  type="number"
                  value={maxRows}
                  onChange={(e) => setMaxRows(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="rule-severity" className="block text-xs font-medium text-[#6e6e73]">
              Severity
            </label>
            <select
              id="rule-severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "error" | "warning")}
              className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs text-[#1d1d1f]"
            >
              <option value="error">Error (Blocking)</option>
              <option value="warning">Warning</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <input
            type="text"
            aria-label="Optional custom rule label"
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            placeholder="Custom rule label (optional)"
            className="min-w-[200px] flex-1 rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs text-[#1d1d1f]"
          />
          <button
            type="button"
            onClick={handleAddRule}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1d1d1f] px-4 py-1.5 text-xs font-medium text-white hover:bg-black"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add Rule</span>
          </button>
        </div>
      </div>

      {/* Rules list */}
      <div className="mt-4">
        <p className="text-xs font-semibold text-[#1d1d1f]">Contract Rules ({rules.length})</p>
        {rules.length === 0 ? (
          <p className="mt-2 text-xs text-[#6e6e73]">No rules added yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {rules.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-black/8 bg-[#fbfbfd] px-3.5 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#1d1d1f]">{r.name}</span>
                  <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] uppercase text-[#6e6e73]">
                    {r.rule_type.replace(/_/g, " ")}
                  </span>
                  {r.column && <span className="ml-2 font-mono text-[#0071e3]">{r.column}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => setRules((prev) => prev.filter((item) => item.id !== r.id))}
                  aria-label={`Remove rule ${r.name}`}
                  className="text-[#6e6e73] hover:text-rose-600"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* KPI Monitoring selection */}
      {availableColumns.length > 0 && (
        <div className="mt-5">
          <p className="text-xs font-semibold text-[#1d1d1f]">
            Monitored KPI Columns (for run-to-run regression comparison)
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {availableColumns.map((col) => {
              const active = kpis.includes(col);
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => handleToggleKpi(col)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    active
                      ? "border-[#0071e3] bg-[#0071e3]/10 text-[#0071e3]"
                      : "border-black/10 bg-white text-[#6e6e73]"
                  }`}
                >
                  {col}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(activeRecipe.length > 0 || (initialContract?.linked_recipe?.length ?? 0) > 0) && (
        <div className="mt-4">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#1d1d1f]">
            <input
              type="checkbox"
              checked={attachRecipe}
              onChange={(e) => setAttachRecipe(e.target.checked)}
              className="size-4 rounded"
            />
            <span>Associate active cleaning recipe with this contract</span>
          </label>
        </div>
      )}

      {localError && (
        <p role="alert" className="mt-3 text-xs font-medium text-rose-700">
          {localError}
        </p>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-[#1d1d1f]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={handleSubmit}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-5 py-2 text-xs font-medium text-white shadow-sm hover:bg-[#0077ed] disabled:opacity-50"
        >
          <Save className="size-3.5" aria-hidden="true" />
          <span>{initialContract ? "Save Changes" : "Save Contract"}</span>
        </button>
      </div>
    </section>
  );
}
