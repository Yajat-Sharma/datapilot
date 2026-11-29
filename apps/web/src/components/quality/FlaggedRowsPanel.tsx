"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Flag } from "lucide-react";
import type { FlaggedAnomalyRow } from "@/types/quality";

interface FlaggedRowsPanelProps {
  flaggedRows: FlaggedAnomalyRow[];
}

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
              Exact Flagged Rows Inspector
            </h2>
            <p className="text-xs text-[#6e6e73]">
              Row-level audit trail pinpointing exact duplicates and IQR outliers ({flaggedRows.length}{" "}
              flagged).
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
              <span>Hide Flagged Rows</span>
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" aria-hidden="true" />
              <span>Inspect {flaggedRows.length} Flagged Rows</span>
            </>
          )}
        </button>
      </div>

      {expanded && (
        <div
          tabIndex={0}
          role="region"
          aria-label="Flagged anomaly rows table"
          className="table-wrapper mt-4 rounded-2xl border border-black/8"
        >
          <table className="csv-preview-table w-full text-left text-xs">
            <thead>
              <tr>
                <th>CSV Row #</th>
                <th>Column</th>
                <th>Flagged Value</th>
                <th>Reason</th>
                <th>Row Context</th>
              </tr>
            </thead>
            <tbody>
              {flaggedRows.map((item, idx) => {
                const previewPairs = Object.entries(item.row_preview)
                  .slice(0, 4)
                  .map(([k, v]) => `${k}: ${v === null ? "null" : String(v)}`)
                  .join(" • ");

                return (
                  <tr key={`${item.row_number}-${item.column}-${idx}`}>
                    <td className="font-semibold text-[#1d1d1f]">Row {item.row_number}</td>
                    <td className="font-medium text-[#1d1d1f]">{item.column}</td>
                    <td>
                      <code className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-900">
                        {item.value}
                      </code>
                    </td>
                    <td className="text-[#6e6e73]">{item.reason}</td>
                    <td className="max-w-xs truncate text-[#6e6e73]" title={previewPairs}>
                      {previewPairs}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
