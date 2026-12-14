import { Clock, Trash2 } from "lucide-react";
import { formatBytes, splitFilename } from "@/lib/api";
import { recentAnalysisPart } from "@/lib/recentAnalyses";
import type { RecentAnalysisRecord } from "@/types/upload";
import { FileTypeIcon } from "@/components/FileTypeIcon";

interface RecentAnalysesSectionProps {
  items: RecentAnalysisRecord[];
  activeFilename?: string;
  onSelect: (record: RecentAnalysisRecord) => void;
  onClear: () => void;
}

export function RecentAnalysesSection({
  items,
  activeFilename,
  onSelect,
  onClear,
}: RecentAnalysesSectionProps) {
  return (
    <section
      id="recent-section"
      aria-labelledby="recent-heading"
      className="border-t border-[var(--border-hairline)] pt-8"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-xl bg-[var(--bg-surface)] text-[var(--ink-secondary)] shadow-2xs"
          >
            <Clock className="size-4" />
          </span>
          <h2 id="recent-heading" className="text-base font-semibold tracking-tight text-[var(--ink-primary)]">
            Pick up where you left off
          </h2>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--ink-primary)]"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--ink-primary)]">No datasets analyzed yet</p>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">
            Files you analyze will show up here so you can reopen them.
          </p>
        </div>
      ) : (
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const { stem, ext } = splitFilename(item.filename);
            const part = recentAnalysisPart(item);
            const isActive = activeFilename === item.filename;
            const timeLabel = new Date(item.uploaded_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });

            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                    isActive
                      ? "border-[#0071e3]/40 bg-[var(--accent-soft)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <FileTypeIcon name={`${stem}${ext}`} className="size-5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <span className="filename text-sm font-medium text-[var(--ink-primary)]">
                        <span>{stem}</span>
                        {ext}
                      </span>
                      {part && (
                        <p className="mt-0.5 truncate text-xs font-medium text-[var(--ink-primary)]" title={part}>
                          {item.sheet_name ? `Sheet: ${part}` : part}
                        </p>
                      )}
                      <p className="mt-0.5 text-xs tabular-nums text-[var(--ink-secondary)]">
                        {item.row_count.toLocaleString()} rows · {item.column_count} cols ·{" "}
                        {formatBytes(item.file_size_bytes)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-[var(--ink-tertiary)]">
                    {timeLabel}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
