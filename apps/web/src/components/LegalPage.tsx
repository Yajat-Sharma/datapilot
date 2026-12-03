import type { ReactNode } from "react";
import { PageShell } from "@/components/account/ui";

export const LEGAL_LAST_UPDATED = "3 December 2026";
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || "";

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <PageShell width="max-w-2xl">
      <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-[var(--ink-tertiary)]">Last updated {LEGAL_LAST_UPDATED}</p>
      <p className="mt-6 text-pretty text-base leading-relaxed text-[var(--ink-secondary)]">{intro}</p>
      <div className="mt-10 space-y-9 text-[15px] leading-relaxed text-[var(--ink-secondary)] [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-[var(--ink-primary)] [&_li]:ml-5 [&_li]:list-disc [&_p+p]:mt-3 [&_ul]:space-y-2">
        {children}
      </div>
      {CONTACT_EMAIL ? (
        <p className="mt-12 text-sm text-[var(--ink-secondary)]">
          Questions? Email{" "}
          <a className="font-medium text-[var(--accent-ink)] hover:underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      ) : null}
    </PageShell>
  );
}
