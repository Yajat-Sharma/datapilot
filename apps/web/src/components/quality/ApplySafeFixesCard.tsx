"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, LoaderCircle, ShieldCheck } from "lucide-react";
import type { AutoCleanStep, SnapshotMeta } from "@/types/quality";

/** History label the server gives a committed one-click clean ("Applied 5 safe fixes"). */
const APPLIED_LABEL = /^Applied \d+ safe fix(es)?$/;

export function findAppliedSafeFixes(history: SnapshotMeta[]): SnapshotMeta | null {
  for (let i = history.length - 1; i >= 1; i--) {
    if (APPLIED_LABEL.test(history[i].label)) return history[i];
  }
  return null;
}

interface ApplySafeFixesCardProps {
  steps: AutoCleanStep[];
  currentVersion: number;
  history: SnapshotMeta[];
  isBusy: boolean;
  /** Commits every step not in `skipSteps`; resolves once the new version is saved. */
  onApply: (skipSteps: number[]) => Promise<void>;
  /** Steps the last apply had to leave out because they no longer fit the file. */
  skippedSteps?: number[];
  onUndo?: () => void;
  error?: string | null;
}

/**
 * "Apply all safe fixes": turns the one-click suggestion into a real, undoable version. Each fix
 * can be switched off first. Once applied, recipes, monthly checks, data checks and Insights all
 * use the cleaned file.
 */
export function ApplySafeFixesCard({
  steps,
  currentVersion,
  history,
  isBusy,
  onApply,
  onUndo,
  skippedSteps = [],
  error,
}: ApplySafeFixesCardProps) {
  const [off, setOff] = useState<Set<number>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const applied = useMemo(() => findAppliedSafeFixes(history), [history]);

  // A different set of suggestions (another file) starts with every fix switched on again.
  const stepsKey = steps.map((s) => s.index).join(",");
  useEffect(() => setOff(new Set()), [stepsKey]);

  if (steps.length === 0) return null;

  const chosen = steps.filter((s) => !off.has(s.index));
  const allChosen = chosen.length === steps.length;
  const toggle = (index: number) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const handleApply = async () => {
    setSubmitting(true);
    try {
      await onApply([...off].sort((a, b) => a - b));
    } finally {
      setSubmitting(false);
    }
  };

  const skippedDescriptions = steps
    .filter((s) => skippedSteps.includes(s.index))
    .map((s) => s.description);

  return (
    <section
      aria-labelledby="apply-safe-fixes-heading"
      className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
          <ShieldCheck className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2
            id="apply-safe-fixes-heading"
            className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]"
          >
            Apply fixes to your workspace
          </h2>

          {applied ? (
            <div role="status" className="mt-2 space-y-2 text-sm text-[var(--ink-secondary)]">
              <p className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
                <CheckCircle2 className="size-4 text-[var(--accent-ink)]" aria-hidden="true" />
                {applied.label}. Saved as version v{applied.version}.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <a href="#custom-file-heading" className="font-medium text-[var(--accent-ink)] underline">
                  Download saved version {currentVersion}
                </a>
                {onUndo && applied.version === currentVersion && (
                  <button type="button" onClick={onUndo} disabled={isBusy}
                    className="rounded-full border border-[var(--border-strong)] px-4 py-2 font-medium text-[var(--ink-primary)] disabled:opacity-50">
                    Undo these fixes
                  </button>
                )}
              </div>
              {skippedDescriptions.length > 0 && (
                <p className="text-[var(--warn-ink)]">
                  Left out because they no longer fit your file: {skippedDescriptions.join("; ")}.
                </p>
              )}
            </div>
          ) : (
            <>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-secondary)]">
                Save the selected fixes as a new version for Insights, recipes and checks.
                You can undo it under Custom Cleaning.
                {currentVersion > 0 && ` These fixes build on version ${currentVersion}.`}
              </p>

              <fieldset className="mt-4">
                <legend className="text-xs font-medium text-[var(--ink-secondary)]">
                  Fixes to apply ({chosen.length} of {steps.length})
                </legend>
                <ul className="mt-2 grid gap-x-7 gap-y-2 md:grid-cols-2">
                  {steps.map((step) => {
                    const id = `safe-fix-${step.index}`;
                    return (
                      <li key={step.index} className="flex items-start gap-2.5">
                        <input
                          id={id}
                          type="checkbox"
                          checked={!off.has(step.index)}
                          onChange={() => toggle(step.index)}
                          disabled={isBusy || submitting}
                          className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
                        />
                        <label htmlFor={id} className="text-sm text-[var(--ink-primary)]">
                          {step.description}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleApply()}
                  disabled={isBusy || submitting || chosen.length === 0}
                  aria-busy={submitting}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  )}
                  {submitting
                    ? "Applying…"
                    : allChosen
                      ? "Apply all safe fixes"
                      : `Apply ${chosen.length} selected ${chosen.length === 1 ? "fix" : "fixes"}`}
                </button>
                {chosen.length === 0 && (
                  <span className="text-xs text-[var(--ink-tertiary)]">Switch on at least one fix.</span>
                )}
                {!allChosen && chosen.length > 0 && (
                  <p className="text-sm text-[var(--ink-secondary)]" role="status">
                    To download just these changes, apply them first, then download the custom cleaned file below.
                  </p>
                )}
              </div>
            </>
          )}

          {error && (
            <p role="alert" className="mt-3 text-sm text-[var(--warn-ink)]">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
