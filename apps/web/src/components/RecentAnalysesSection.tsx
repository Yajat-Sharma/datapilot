import { Clock, FileSpreadsheet, Trash2 } from "lucide-react";
import { formatBytes, splitFilename } from "@/lib/api";
import type { RecentAnalysisRecord } from "@/types/upload";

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
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#1d1d1f]"
          >
            <Clock className="size-4" />
          </span>
          <h2 id="recent-heading" className="text-base font-semibold tracking-tight text-[#1d1d1f]">
            Recent Analyses
          </h2>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[#6e6e73] transition hover:bg-black/5 hover:text-[#1d1d1f]"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-6 text-center">
          <p className="text-sm font-medium text-[#1d1d1f]">No datasets analyzed yet</p>
          <p className="mt-1 text-xs text-[#6e6e73]">
            Upload a real CSV file above and your verified previews will appear here for quick
            re-inspection.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {items.map((item) => {
            const { stem, ext } = splitFilename(item.filename);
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
                      ? "border-[#0071e3]/40 bg-[#0071e3]/[0.05]"
                      : "border-black/6 bg-[#fbfbfd] hover:border-black/15 hover:bg-[#f5f5f7]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <FileSpreadsheet
                      className="size-4 shrink-0 text-[#0071e3]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <span className="filename text-sm font-medium text-[#1d1d1f]">
                        <span>{stem}</span>
                        {ext}
                      </span>
                      <p className="mt-0.5 text-xs tabular-nums text-[#6e6e73]">
                        {item.row_count.toLocaleString()} rows · {item.column_count} cols ·{" "}
                        {formatBytes(item.file_size_bytes)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-[#86868b]">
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
