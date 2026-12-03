"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "@/lib/account";
import { getSupabase } from "@/lib/supabase";
import {
  Notice,
  PageShell,
  TextLink,
  cardClass,
  inputClass,
  primaryButtonClass,
} from "@/components/account/ui";

type Mode = "signin" | "signup" | "link";

/** Only same-site paths, so a crafted ?next= can't send people to another website. */
export function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/account";
  return raw;
}

const TITLES: Record<Mode, string> = {
  signin: "Sign in",
  signup: "Create your account",
  link: "Email me a sign-in link",
};

export function LoginView() {
  const router = useRouter();
  const account = useAccount();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [nextPath, setNextPath] = useState("/account");

  useEffect(() => {
    setNextPath(safeNextPath(new URLSearchParams(window.location.search).get("next")));
  }, []);

  useEffect(() => {
    if (account.status === "signed-in") router.replace(nextPath);
  }, [account.status, nextPath, router]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const supabase = getSupabase();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    const redirectTo = `${window.location.origin}${nextPath}`;
    try {
      if (mode === "signin") {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
      } else if (mode === "signup") {
        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: redirectTo },
        });
        if (authError) throw authError;
        if (!data.session) {
          setInfo(`Check ${email} for a confirmation link, then come back here.`);
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
        });
        if (authError) throw authError;
        setInfo(
          `If ${email} has an account, a sign-in link is on its way. After signing in you can set a new password on your account page.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (account.status === "disabled") {
    return (
      <PageShell width="max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <div className="mt-6">
          <Notice>Accounts aren’t available yet. You can still use DataPilot for free without one.</Notice>
        </div>
        <p className="mt-6 text-sm">
          <TextLink href="/">Analyze a file</TextLink>
        </p>
      </PageShell>
    );
  }

  return (
    <PageShell width="max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight">{TITLES[mode]}</h1>
      <p className="mt-3 text-sm text-[var(--ink-secondary)]">
        {mode === "signup"
          ? "You only need an account to upgrade to Pro. The free plan works without one."
          : mode === "link"
          ? "Forgot your password? We’ll email you a link that signs you straight in."
          : "Welcome back."}
      </p>

      <form onSubmit={handleSubmit} className={`${cardClass} mt-8 space-y-5`}>
        <div className="space-y-2">
          <label htmlFor="login-email" className="block text-sm font-medium">
            Email
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </div>

        {mode !== "link" ? (
          <div className="space-y-2">
            <label htmlFor="login-password" className="block text-sm font-medium">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
              aria-describedby={mode === "signup" ? "password-hint" : undefined}
            />
            {mode === "signup" ? (
              <p id="password-hint" className="text-xs text-[var(--ink-tertiary)]">
                At least 8 characters.
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? <Notice tone="warn">{error}</Notice> : null}
        {info ? <Notice>{info}</Notice> : null}

        <button type="submit" className={`${primaryButtonClass} w-full`} disabled={busy} aria-busy={busy}>
          {busy
            ? "Please wait…"
            : mode === "signin"
            ? "Sign in"
            : mode === "signup"
            ? "Create account"
            : "Email me a link"}
        </button>
      </form>

      <div className="mt-6 space-y-2 text-center text-sm text-[var(--ink-secondary)]">
        {mode === "signin" ? (
          <>
            <p>
              New to DataPilot?{" "}
              <button type="button" className="font-medium text-[var(--accent-ink)] hover:underline" onClick={() => switchMode("signup")}>
                Create an account
              </button>
            </p>
            <p>
              <button type="button" className="font-medium text-[var(--accent-ink)] hover:underline" onClick={() => switchMode("link")}>
                Forgot password?
              </button>
            </p>
          </>
        ) : (
          <p>
            Already have an account?{" "}
            <button type="button" className="font-medium text-[var(--accent-ink)] hover:underline" onClick={() => switchMode("signin")}>
              Sign in
            </button>
          </p>
        )}
      </div>
    </PageShell>
  );
}
