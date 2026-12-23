"use client";

import { useRef, useEffect, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import type { ImportCheck } from "@/lib/importReview";

export function ImportReview({ check, extracted, onConfirm, onCancel }: {
  check: ImportCheck;
  extracted: boolean;
  onConfirm: (excluded: Set<number>) => void;
  onCancel: () => void;
}) {
  const [excluded, setExcluded] = useState(() => new Set(check.candidates.map((c) => c.row)));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const count = check.rows - excluded.size;
  return (
    <section aria-labelledby="review-heading" className="mx-auto w-full max-w-2xl rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-9">
      <div className="flex items-center gap-2 break-all text-sm font-medium text-[var(--accent-ink)]">
        <FileSpreadsheet className="size-5 shrink-0" aria-hidden="true" />{check.file.name}
      </div>
      <h1 id="review-heading" ref={heading} tabIndex={-1} className="mt-4 text-2xl font-semibold tracking-tight outline-none">Review your import</h1>
      <p className="mt-2 text-sm text-[var(--ink-secondary)]">
        {check.headerStart > 0 && "A title or blank lines appear above the table. Start at the header below to keep every column. "}
        Your original file stays unchanged.
      </p>
      <div className="my-5 rounded-2xl bg-[var(--bg-subtle)] p-4 text-sm">
        <p className="font-semibold">Column names · {check.header.length} columns</p>
        <p className="mt-1 max-h-28 overflow-auto break-words text-[var(--ink-secondary)]">{check.header.join(" · ")}</p>
      </div>
      {!!check.candidates.length && (
        <fieldset>
          <legend className="font-semibold">Exclude these rows from analysis and downloads?</legend>
          <p className="my-2 text-sm text-[var(--ink-secondary)]">Totals and balances can count amounts twice. Uncheck any real records to keep them.</p>
          <div className="max-h-64 divide-y divide-black/10 overflow-auto">
            {check.candidates.map(({ row, label, values, warning }) => (
              <label key={row} className="flex cursor-pointer items-center gap-3 py-3 text-sm">
                <input type="checkbox" checked={excluded.has(row)} className="size-5 shrink-0 accent-[#0071e3]"
                  onChange={() => setExcluded((old) => {
                    const next = new Set(old);
                    if (old.has(row)) next.delete(row);
                    else next.add(row);
                    return next;
                  })} />
                <span className="min-w-0 break-words">
                  <strong>{label}</strong> · Row {row}
                  <span className="block text-[var(--ink-secondary)]">{values}</span>
                  {warning && <span className="mt-2 block rounded-xl bg-amber-50 px-3 py-2 text-amber-950">{warning}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {extracted && excluded.size > 0 && (
        <p className="my-3 text-sm text-[var(--ink-secondary)]">We’ll use a CSV copy of the extracted table. You can download it as CSV or Excel.</p>
      )}
      <p role="status" className="mt-4 text-sm font-medium">{count} rows included · {excluded.size} excluded</p>
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button className="rounded-full bg-[#0071e3] px-5 py-3 text-sm font-medium text-white disabled:opacity-50" disabled={count < 1} onClick={() => onConfirm(excluded)}>Analyze {count} rows</button>
        <button className="py-2 text-sm font-medium text-[var(--accent-ink)]" onClick={onCancel}>Choose another file</button>
      </div>
    </section>
  );
}
