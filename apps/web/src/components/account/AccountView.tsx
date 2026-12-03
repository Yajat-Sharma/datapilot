"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { startCheckout } from "@/lib/api";
import { refreshAccount, signOut, useAccount } from "@/lib/account";
import { getSupabase } from "@/lib/supabase";
import type { MeResponse } from "@/types/account";
import {
  Notice,
  PageShell,
  TextLink,
  cardClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/account/ui";

// After checkout the plan flips once Lemon Squeezy's webhook lands, usually within seconds.
const UPGRADE_POLL_MS = 2000;
const UPGRADE_POLL_ATTEMPTS = 15;

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

export function describePlan(me: MeResponse): string {
  if (me.plan === "free") return `Free plan: files up to ${me.max_upload_mb} MB.`;
  const ends = formatDate(me.ends_at);
  if (me.subscription_status === "cancelled" && ends) {
    return `Pro until ${ends}. Your subscription is cancelled, so it won’t renew.`;
  }
  if (me.subscription_status === "past_due") {
    return "Pro: your last payment didn’t go through. Update your card to keep Pro.";
  }
  const renews = formatDate(me.renews_at);
  return renews ? `Pro: files up to ${me.max_upload_mb} MB. Renews on ${renews}.` : `Pro: files up to ${me.max_upload_mb} MB.`;
}

export function AccountView() {
  const router = useRouter();
  const account = useAccount();
  const me = account.me;
  const [justUpgraded, setJustUpgraded] = useState(false);
  const [waitingForPro, setWaitingForPro] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ tone: "info" | "warn"; text: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("upgraded") === "1") {
      setJustUpgraded(true);
      setWaitingForPro(true);
      window.history.replaceState(null, "", "/account");
    }
  }, []);

  useEffect(() => {
    if (account.status === "signed-out") router.replace("/login?next=/account");
  }, [account.status, router]);

  // Poll until the webhook has switched the plan to Pro.
  useEffect(() => {
    if (!waitingForPro || account.status !== "signed-in") return;
    let attempts = 0;
    const tick = async () => {
      attempts += 1;
      const latest = await refreshAccount();
      if (latest?.plan === "pro" || attempts >= UPGRADE_POLL_ATTEMPTS) {
        setWaitingForPro(false);
        return;
      }
      pollRef.current = setTimeout(tick, UPGRADE_POLL_MS);
    };
    void tick();
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [waitingForPro, account.status]);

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

  const handlePassword = async (event: FormEvent) => {
    event.preventDefault();
    const supabase = getSupabase();
    if (!supabase) return;
    setPasswordBusy(true);
    setPasswordMessage(null);
    const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
    setPasswordBusy(false);
    if (updateError) {
      setPasswordMessage({ tone: "warn", text: updateError.message });
    } else {
      setNewPassword("");
      setPasswordMessage({ tone: "info", text: "Password updated." });
    }
  };

  const handleSignOut = async () => {
    await signOut();
    router.replace("/");
  };

  if (account.status === "disabled") {
    return (
      <PageShell width="max-w-xl">
        <h1 className="text-3xl font-semibold tracking-tight">Account</h1>
        <div className="mt-6">
          <Notice>Accounts aren’t available yet. Everyone is on the free plan.</Notice>
        </div>
      </PageShell>
    );
  }

  if (account.status !== "signed-in") {
    return (
      <PageShell width="max-w-xl">
        <p className="text-sm text-[var(--ink-secondary)]" role="status">
          Loading your account…
        </p>
      </PageShell>
    );
  }

  const isPro = me?.plan === "pro";

  return (
    <PageShell width="max-w-xl">
      <h1 className="text-3xl font-semibold tracking-tight">Account</h1>
      <p className="mt-2 text-sm text-[var(--ink-secondary)]">{account.session?.user.email}</p>

      <div className="mt-8 space-y-4">
        {justUpgraded ? (
          isPro ? (
            <Notice tone="success">Thanks for upgrading! Pro is on: you can now upload files up to {me?.max_upload_mb} MB.</Notice>
          ) : waitingForPro ? (
            <Notice>Payment received. Turning on Pro…</Notice>
          ) : (
            <Notice tone="warn">
              Your payment went through, but Pro isn’t showing yet. Refresh this page in a minute; if it
              still says Free, contact us with your receipt.
            </Notice>
          )
        ) : null}
        {account.meError ? <Notice tone="warn">{account.meError}</Notice> : null}
        {error ? <Notice tone="warn">{error}</Notice> : null}
      </div>

      <section className={`${cardClass} mt-6`} aria-labelledby="plan-heading">
        <div className="flex items-center justify-between gap-3">
          <h2 id="plan-heading" className="text-lg font-semibold">
            Your plan
          </h2>
          {me ? (
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                isPro ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
              }`}
            >
              {isPro ? "Pro" : "Free"}
            </span>
          ) : null}
        </div>
        <p className="mt-3 text-sm text-[var(--ink-secondary)]">{me ? describePlan(me) : "Loading…"}</p>

        <div className="mt-6 flex flex-wrap gap-3">
          {me && !isPro && me.billing_enabled ? (
            <button type="button" className={primaryButtonClass} onClick={handleUpgrade} disabled={checkoutBusy} aria-busy={checkoutBusy}>
              {checkoutBusy ? "Opening checkout…" : "Upgrade to Pro · $7/month"}
            </button>
          ) : null}
          {me?.portal_url ? (
            <a href={me.portal_url} target="_blank" rel="noopener noreferrer" className={secondaryButtonClass}>
              Manage subscription
              <ExternalLink className="size-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : null}
        </div>
        {me?.portal_url ? (
          <p className="mt-3 text-xs text-[var(--ink-tertiary)]">
            Cancel, change your card or download invoices on Lemon Squeezy’s billing page.
          </p>
        ) : null}
        {me && !isPro ? (
          <p className="mt-4 text-sm">
            <TextLink href="/pricing">Compare plans</TextLink>
          </p>
        ) : null}
      </section>

      <section className={`${cardClass} mt-6`} aria-labelledby="password-heading">
        <h2 id="password-heading" className="text-lg font-semibold">
          Change password
        </h2>
        <form onSubmit={handlePassword} className="mt-4 space-y-3">
          <label htmlFor="new-password" className="block text-sm font-medium">
            New password
          </label>
          <input
            id="new-password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className={inputClass}
          />
          {passwordMessage ? <Notice tone={passwordMessage.tone}>{passwordMessage.text}</Notice> : null}
          <button type="submit" className={secondaryButtonClass} disabled={passwordBusy || newPassword.length < 8}>
            {passwordBusy ? "Saving…" : "Save new password"}
          </button>
        </form>
      </section>

      <div className="mt-8">
        <button type="button" className={secondaryButtonClass} onClick={handleSignOut}>
          Sign out
        </button>
      </div>
    </PageShell>
  );
}
