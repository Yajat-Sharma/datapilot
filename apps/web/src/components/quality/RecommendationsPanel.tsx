import { Plus, Sparkles, Wand2 } from "lucide-react";
import type {
  CleaningOperation,
  CleaningRecommendation,
  TargetDtype,
  TextCaseStyle,
} from "@/types/quality";

interface RecommendationsPanelProps {
  recommendations: CleaningRecommendation[];
  isBusy?: boolean;
  onQueueOperation: (operation: CleaningOperation) => void;
  /** Adds the fix to the queue and opens its before/after preview; nothing is applied yet. */
  onPreviewOne?: (operation: CleaningOperation) => void;
  onPreviewAll?: (operations: CleaningOperation[]) => void;
}

function recommendationToOperation(rec: CleaningRecommendation): CleaningOperation {
  const cols = Array.isArray(rec.suggested_params.columns)
    ? (rec.suggested_params.columns as string[])
    : rec.column
    ? [rec.column]
    : [];

  return {
    operation_type: rec.operation_type,
    columns: cols,
    strategy:
      typeof rec.suggested_params.strategy === "string"
        ? (rec.suggested_params.strategy as CleaningOperation["strategy"])
        : null,
    target_dtype:
      typeof rec.suggested_params.target_dtype === "string"
        ? (rec.suggested_params.target_dtype as TargetDtype)
        : null,
    case_style:
      typeof rec.suggested_params.case_style === "string"
        ? (rec.suggested_params.case_style as TextCaseStyle)
        : null,
  };
}

export function RecommendationsPanel({
  recommendations,
  isBusy = false,
  onQueueOperation,
  onPreviewOne,
  onPreviewAll,
}: RecommendationsPanelProps) {
  return (
    <section
      aria-labelledby="recommendations-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#0071e3]"
          >
            <Wand2 className="size-4" />
          </span>
          <div>
            <h2 id="recommendations-heading" className="text-base font-semibold text-[#1d1d1f]">
              Quick Fixes
            </h2>
            <p className="text-xs text-[#6e6e73]">
              Suggested fixes. Each one is previewed before anything changes, and every change can be undone.
            </p>
          </div>
        </div>

        {recommendations.length > 0 && onPreviewAll && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onPreviewAll(recommendations.map(recommendationToOperation))}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[#0077ed] disabled:opacity-50"
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>Preview All Fixes ({recommendations.length})</span>
          </button>
        )}
      </div>

      {recommendations.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/50 p-5 text-sm text-emerald-900">
          No cleaning issues detected — your dataset passes all Phase 2 quality checks.
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {recommendations.map((rec) => {
            const priorityClass =
              rec.priority === "high"
                ? "bg-rose-50 text-rose-700"
                : rec.priority === "medium"
                ? "bg-amber-50 text-amber-800"
                : "bg-slate-100 text-slate-700";

            return (
              <li
                key={rec.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-black/6 bg-[#fbfbfd] p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${priorityClass}`}
                    >
                      {rec.priority}
                    </span>
                    <h3 className="text-sm font-semibold text-[#1d1d1f]">{rec.title}</h3>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#6e6e73]">{rec.description}</p>
                  <p className="mt-1 text-[11px] font-medium text-[#0071e3]">
                    {rec.impact_summary}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {onPreviewOne && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onPreviewOne(recommendationToOperation(rec))}
                      className="inline-flex items-center justify-center rounded-full bg-[#1d1d1f] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-black disabled:opacity-50"
                    >
                      Preview Fix
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onQueueOperation(recommendationToOperation(rec))}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-2 text-xs font-medium text-[#1d1d1f] shadow-2xs transition hover:border-[#0071e3] hover:text-[#0071e3] disabled:opacity-50"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Queue Fix</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
