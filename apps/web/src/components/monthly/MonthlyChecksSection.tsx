"use client";

import Link from "next/link";
import { ArrowRight, CalendarClock, Trash2 } from "lucide-react";
import type { SavedMonthlyCheck } from "@/types/monthly";
import { RunGrid } from "@/components/monthly/RunGrid";
import { StatusBadge, formatShortDate } from "@/components/monthly/status";

interface MonthlyChecksSectionProps {
  checks: SavedMonthlyCheck[];
  onRemove: (id: string) => void;
}

export function MonthlyChecksSection({ checks, onRemove }: MonthlyChecksSectionProps) {
  if (checks.length === 0) return null;
  return (
    <section aria-labelledby="monthly-checks-heading">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="monthly-checks-heading" className="text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
          Your monthly checks
        </h2>
        <p className="text-xs text-[var(--ink-tertiary)]">Saved in this browser</p>
      </div>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {checks.map((check) => {
          const last = check.history[0];
          return (
            <li key={check.id} className="relative">
              <Link
                href={`/monthly?check=${encodeURIComponent(check.id)}`}
                className="group flex h-full flex-col justify-between rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] transition-colors hover:border-[var(--accent-ink)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex size-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                      <CalendarClock className="size-4" aria-hidden="true" />
                    </span>
                    {last ? <StatusBadge status={last.status} /> : <span className="h-6" />}
                  </div>
                  <h3 className="mt-3 truncate font-semibold text-[var(--ink-primary)]">{check.name}</h3>
                  <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                    {last
                      ? `Last checked ${formatShortDate(last.ran_at)}: ${last.filename}`
                      : `Saved ${formatShortDate(check.created_at)} from ${check.baseline_label}`}
                  </p>
                  <div className="mt-3">
                    <RunGrid history={check.history} size="sm" />
                  </div>
                </div>
                <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--accent-ink)]">
                  Check this month’s file
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Remove the monthly check “${check.name}” from this browser?`)) onRemove(check.id);
                }}
                aria-label={`Remove monthly check ${check.name}`}
                className="absolute bottom-4 right-4 inline-flex size-8 items-center justify-center rounded-full text-[var(--ink-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
