"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Navbar } from "@/components/Navbar";
import { SiteFooter } from "@/components/SiteFooter";

/** Navbar, a centred column and the footer: the frame for pricing, sign-in and account pages. */
export function PageShell({ children, width = "max-w-3xl" }: { children: ReactNode; width?: string }) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <Navbar apiHealth="online" maxUploadMb={0} variant="minimal" />
      <main id="main-heading" className={`mx-auto w-full flex-1 px-5 py-12 sm:px-8 sm:py-16 ${width}`}>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

export const cardClass =
  "rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] sm:p-8";

export const inputClass =
  "min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent-ink)] focus:outline-none";

export const primaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-6 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60";

export const secondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-ink)] hover:text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-60";

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "success"; children: ReactNode }) {
  const styles =
    tone === "warn"
      ? "bg-[var(--warn-soft)] text-[var(--warn-ink)]"
      : "bg-[var(--accent-soft)] text-[var(--accent-ink)]";
  return (
    <p role={tone === "warn" ? "alert" : "status"} className={`rounded-2xl px-4 py-3 text-sm ${styles}`}>
      {children}
    </p>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-[var(--accent-ink)] underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}
