"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Flag, Info } from "lucide-react";
import type { FlaggedAnomalyRow } from "@/types/quality";

interface FlaggedRowsPanelProps {
  flaggedRows: FlaggedAnomalyRow[];
}

interface FriendlyFlagInfo {
  badge: string;
  tone: "high" | "low" | "duplicate" | "other";
  summary: string;
  displayValue: string;
}

function formatFriendlyNumber(value: number): string {
  const abs = Math.abs(value);
  const maxFractionDigits = abs > 0 && abs < 1 ? 4 : 2;
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxFractionDigits,
  }).format(value);
}

function describeFlaggedRow(item: FlaggedAnomalyRow): FriendlyFlagInfo {
  const numericValue = Number(item.value);
  const formattedValue =
    item.value.trim() !== "" && !Number.isNaN(numericValue)
      ? formatFriendlyNumber(numericValue)
      : item.value;

  if (
    item.column === "(Entire Row)" ||
    /identical|duplicate/i.test(item.reason) ||
    /duplicate/i.test(item.value)
  ) {
    return {
      badge: "Repeated row",
      tone: "duplicate",
      summary: "Exact copy of an earlier row in your file.",
      displayValue: "Duplicate",
    };
  }

  const rangeMatch = item.reason.match(
    /Outside IQR range \[([-\d.eE+]+),\s*([-\d.eE+]+)\]/i
  );

  if (rangeMatch) {
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);

    if (!Number.isNaN(numericValue) && !Number.isNaN(low) && !Number.isNaN(high)) {
      if (numericValue > high) {
        return {
          badge: "Unusually high",
          tone: "high",
          summary:
            low < 0
              ? `Higher than normal — most entries are ${formatFriendlyNumber(high)} or less.`
              : `Higher than normal — typical values are ${formatFriendlyNumber(low)} to ${formatFriendlyNumber(high)}.`,
          displayValue: formattedValue,
        };
      }
      if (numericValue < low) {
        return {
          badge: "Unusually low",
          tone: "low",
          summary: `Lower than normal — typical values start around ${formatFriendlyNumber(low)}.`,
          displayValue: formattedValue,
        };
      }
    }

    return {
      badge: "Unusual value",
      tone: "other",
      summary: "Stands out from the typical range in this column.",
      displayValue: formattedValue,
    };
  }

  if (/outlier|iqr/i.test(item.reason)) {
    return {
      badge: "Unusual value",
      tone: "high",
      summary: "Much higher or lower than most other entries in this column.",
      displayValue: formattedValue,
    };
  }

  return {
    badge: "Needs review",
    tone: "other",
    summary: item.reason,
    displayValue: formattedValue,
  };
}

const BADGE_STYLES: Record<FriendlyFlagInfo["tone"], string> = {
  high: "bg-amber-50 text-amber-800 border-amber-200/80",
  low: "bg-sky-50 text-sky-800 border-sky-200/80",
  duplicate: "bg-rose-50 text-rose-800 border-rose-200/80",
  other: "bg-slate-100 text-slate-700 border-slate-200",
};

export function FlaggedRowsPanel({ flaggedRows }: FlaggedRowsPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (!flaggedRows || flaggedRows.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="flagged-rows-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700"
          >
            <Flag className="size-4" />
          </span>
          <div>
            <h2 id="flagged-rows-heading" className="text-base font-semibold text-[#1d1d1f]">
              Unusual &amp; Repeated Rows
            </h2>
            <p className="text-xs text-[#6e6e73]">
              Values that look much higher, lower, or repeated compared to the rest of your file (
              {flaggedRows.length} found).
            </p>
          </div>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#fbfbfd] px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:border-black/25"
        >
          {expanded ? (
            <>
              <ChevronUp className="size-3.5" aria-hidden="true" />
              <span>Hide Unusual Rows</span>
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" aria-hidden="true" />
              <span>View {flaggedRows.length} Unusual Rows</span>
            </>
          )}
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3">
          <div className="flex items-start gap-2 rounded-2xl border border-black/6 bg-[#fbfbfd] px-3.5 py-2.5 text-xs text-[#6e6e73]">
            <Info className="mt-0.5 size-3.5 shrink-0 text-[#0071e3]" aria-hidden="true" />
            <p>
              Nothing here is changed automatically. These rows simply stood out from the usual
              pattern — take a quick look to see if any are typos or genuine extreme entries.
            </p>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label="Unusual and repeated rows table"
            className="table-wrapper rounded-2xl border border-black/8"
          >
            <table className="csv-preview-table w-full text-left text-xs">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Column</th>
                  <th>Value Found</th>
                  <th>What This Means</th>
                  <th>Other Info in Row</th>
                </tr>
              </thead>
              <tbody>
                {flaggedRows.map((item, idx) => {
                  const friendly = describeFlaggedRow(item);
                  const previewPairs = Object.entries(item.row_preview)
                    .slice(0, 4)
                    .map(([k, v]) => `${k}: ${v === null ? "Empty" : String(v)}`)
                    .join(" • ");

                  return (
                    <tr key={`${item.row_number}-${item.column}-${idx}`}>
                      <td className="font-semibold text-[#1d1d1f]">Row {item.row_number}</td>
                      <td className="font-medium text-[#1d1d1f]">
                        {item.column === "(Entire Row)" ? "Whole row" : item.column}
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                            {friendly.displayValue}
                          </code>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${BADGE_STYLES[friendly.tone]}`}
                          >
                            {friendly.badge}
                          </span>
                        </div>
                      </td>
                      <td className="min-w-[240px] !whitespace-normal text-[#424245]">{friendly.summary}</td>
                      <td className="max-w-xs truncate text-[#6e6e73]" title={previewPairs}>
                        {previewPairs}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
