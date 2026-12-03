"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { fetchHealth, startCheckout } from "@/lib/api";
import { useAccount } from "@/lib/account";
import {
  Notice,
  PageShell,
  cardClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/account/ui";

export const PRO_PRICE_USD = 7;
const DEFAULT_FREE_MB = 10;
const DEFAULT_PRO_MB = 25;

function Feature({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <Check className="mt-0.5 size-4 shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

export function PricingView() {
  const account = useAccount();
  const [limits, setLimits] = useState({ free: DEFAULT_FREE_MB, pro: DEFAULT_PRO_MB });
  const [billingEnabled, setBillingEnabled] = useState<boolean | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((health) => {
        setLimits({
          free: health.max_upload_mb || DEFAULT_FREE_MB,
          pro: health.pro_max_upload_mb || DEFAULT_PRO_MB,
        });
        setBillingEnabled(Boolean(health.billing_enabled));
      })
      .catch(() => setBillingEnabled(false));
    return () => controller.abort();
  }, []);

  const handleUpgrade = async () => {
    setError(null);
    setCheckoutBusy(true);
    try {
      window.location.assign(await startCheckout());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the checkout.");
      setCheckoutBusy(false);
    }
  };

  const isPro = account.me?.plan === "pro";
  const upgradesOpen = billingEnabled === true && account.status !== "disabled";

  let proAction: React.ReactNode;
  if (isPro) {
    proAction = (
      <Link href="/account" className={secondaryButtonClass}>
        You’re on Pro · Manage
      </Link>
    );
  } else if (!upgradesOpen) {
    proAction = (
      <span className={`${secondaryButtonClass} pointer-events-none opacity-60`} aria-disabled="true">
        {billingEnabled === null ? "Checking…" : "Coming soon"}
      </span>
    );
  } else if (account.status === "signed-in") {
    proAction = (
      <button type="button" className={primaryButtonClass} onClick={handleUpgrade} disabled={checkoutBusy} aria-busy={checkoutBusy}>
        {checkoutBusy ? "Opening checkout…" : "Upgrade to Pro"}
      </button>
    );
  } else {
    proAction = (
      <Link href="/login?next=/pricing" className={primaryButtonClass}>
        Sign in to upgrade
      </Link>
    );
  }

  return (
    <PageShell width="max-w-4xl">
      <div className="text-center">
        <h1 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">Simple pricing</h1>
        <p className="mx-auto mt-4 max-w-xl text-pretty text-base text-[var(--ink-secondary)] sm:text-lg">
          Everything DataPilot does is free. Pro is for when your files get bigger.
        </p>
      </div>

      {error ? (
        <div className="mx-auto mt-8 max-w-xl">
          <Notice tone="warn">{error}</Notice>
        </div>
      ) : null}

      <div className="mt-10 grid gap-5 md:grid-cols-2">
        <section className={cardClass} aria-labelledby="plan-free">
          <h2 id="plan-free" className="text-lg font-semibold">Free</h2>
          <p className="mt-3 flex items-baseline gap-1">
            <span className="text-4xl font-semibold tracking-tight">$0</span>
          </p>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">No account needed</p>
          <ul className="mt-6 space-y-3 text-sm">
            <Feature>Files up to {limits.free} MB</Feature>
            <Feature>CSV, Excel, PDF tables and Google Sheets links</Feature>
            <Feature>Cleaning with preview and undo, insights and charts</Feature>
            <Feature>Export the cleaned CSV and a pandas script</Feature>
          </ul>
          <Link href="/" className={`${secondaryButtonClass} mt-8 w-full`}>
            Start free
          </Link>
        </section>

        <section
          className={`${cardClass} relative ring-2 ring-[var(--accent)]`}
          aria-labelledby="plan-pro"
        >
          <span className="absolute -top-3 left-6 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white">
            For bigger files
          </span>
          <h2 id="plan-pro" className="text-lg font-semibold">Pro</h2>
          <p className="mt-3 flex items-baseline gap-1">
            <span className="text-4xl font-semibold tracking-tight">${PRO_PRICE_USD}</span>
            <span className="text-sm text-[var(--ink-secondary)]">/ month</span>
          </p>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">Cancel anytime</p>
          <ul className="mt-6 space-y-3 text-sm">
            <Feature>
              <strong className="font-semibold">Files up to {limits.pro} MB</strong>
            </Feature>
            <Feature>Everything in Free</Feature>
            <Feature>Pro stays on until the end of the period you paid for</Feature>
          </ul>
          <div className="mt-8 [&>*]:w-full">{proAction}</div>
        </section>
      </div>

      <p className="mt-8 text-center text-xs text-[var(--ink-tertiary)]">
        Prices in US dollars. Local taxes may be added at checkout. Payments are handled by Lemon
        Squeezy; DataPilot never sees your card details.
      </p>
    </PageShell>
  );
}
