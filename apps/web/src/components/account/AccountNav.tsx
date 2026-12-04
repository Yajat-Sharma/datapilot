"use client";

import Link from "next/link";
import { useAccount } from "@/lib/account";

/** Pricing and sign-in links in the header; nothing at all when accounts aren't set up. */
export function AccountNav({ variant = "bar", onNavigate }: { variant?: "bar" | "menu"; onNavigate?: () => void } = {}) {
  const account = useAccount();
  if (account.status === "disabled" || account.status === "loading") return null;

  const isPro = account.me?.plan === "pro";
  if (variant === "menu") {
    return (
      <>
        {!isPro ? (
          <Link href="/pricing" className="more-item" onClick={onNavigate}>
            Pricing
          </Link>
        ) : null}
        {account.status === "signed-in" ? (
          <Link href="/account" className="more-item" onClick={onNavigate}>
            Account
            {isPro ? (
              <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                PRO
              </span>
            ) : null}
          </Link>
        ) : (
          <Link href="/login" className="more-item" onClick={onNavigate}>
            Sign in
          </Link>
        )}
      </>
    );
  }
  return (
    <div className="flex items-center gap-1 sm:gap-2">
      {!isPro ? (
        <Link
          href="/pricing"
          className="hidden rounded-full px-3 py-1.5 text-sm font-medium text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)] sm:inline-flex"
        >
          Pricing
        </Link>
      ) : null}
      {account.status === "signed-in" ? (
        <Link
          href="/account"
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-ink)]"
        >
          Account
          {isPro ? (
            <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
              PRO
            </span>
          ) : null}
        </Link>
      ) : (
        <Link
          href="/login"
          className="inline-flex rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-ink)]"
        >
          Sign in
        </Link>
      )}
    </div>
  );
}
