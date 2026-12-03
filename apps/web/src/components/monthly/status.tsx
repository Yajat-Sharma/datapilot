import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { CheckStatus, HighlightLevel } from "@/types/monthly";

export const STATUS_LABEL: Record<CheckStatus, string> = {
  all_good: "All good",
  worth_a_look: "Worth a look",
  broken: "Something broke",
};

export const STATUS_STYLE: Record<CheckStatus, string> = {
  all_good: "bg-[light-dark(#ecfdf5,rgba(16,185,129,0.16))] text-[light-dark(#047857,#6ee7b7)]",
  worth_a_look: "bg-[var(--warn-soft)] text-[var(--warn-ink)]",
  broken: "bg-[light-dark(#fff1f2,rgba(244,63,94,0.16))] text-[light-dark(#be123c,#fda4af)]",
};

export function StatusBadge({ status }: { status: CheckStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function LevelIcon({ level }: { level: HighlightLevel }) {
  if (level === "broken") return <XCircle className="mt-0.5 size-4 shrink-0 text-[light-dark(#e11d48,#fb7185)]" aria-label="Broken" />;
  if (level === "warning")
    return <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warn-ink)]" aria-label="Worth a look" />;
  return <Info className="mt-0.5 size-4 shrink-0 text-[var(--ink-tertiary)]" aria-label="For your information" />;
}

export function StatusIcon({ status, className = "size-6" }: { status: CheckStatus; className?: string }) {
  if (status === "all_good") return <CheckCircle2 className={`${className} text-[light-dark(#059669,#34d399)]`} aria-hidden="true" />;
  if (status === "broken") return <XCircle className={`${className} text-[light-dark(#e11d48,#fb7185)]`} aria-hidden="true" />;
  return <AlertTriangle className={`${className} text-[var(--warn-ink)]`} aria-hidden="true" />;
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
