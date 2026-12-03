"use client";

import { useSyncExternalStore } from "react";
import type { Session } from "@supabase/supabase-js";
import { fetchMe } from "@/lib/api";
import { accountsConfigured, getSupabase } from "@/lib/supabase";
import type { MeResponse } from "@/types/account";

export interface AccountState {
  /** "disabled": this build has no accounts (everyone is Free). */
  status: "disabled" | "loading" | "signed-out" | "signed-in";
  session: Session | null;
  me: MeResponse | null;
  meError: string | null;
}

const DISABLED: AccountState = { status: "disabled", session: null, me: null, meError: null };
const LOADING: AccountState = { status: "loading", session: null, me: null, meError: null };

let state: AccountState = accountsConfigured ? LOADING : DISABLED;
let started = false;
const listeners = new Set<() => void>();

function setState(next: Partial<AccountState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

/** Reloads the plan from the API (e.g. after checkout, while the webhook lands). */
export async function refreshAccount(): Promise<MeResponse | null> {
  if (!state.session) return null;
  try {
    const me = await fetchMe();
    setState({ me, meError: null });
    return me;
  } catch (error) {
    setState({ meError: error instanceof Error ? error.message : "Couldn't load your account." });
    return null;
  }
}

function applySession(session: Session | null) {
  const previousUser = state.session?.user.id ?? null;
  const nextUser = session?.user.id ?? null;
  setState({
    session,
    status: session ? "signed-in" : "signed-out",
    ...(nextUser !== previousUser ? { me: null, meError: null } : {}),
  });
  if (session && nextUser !== previousUser) {
    // Outside the auth callback: Supabase warns against awaiting its own calls inside it.
    setTimeout(() => void refreshAccount(), 0);
  }
}

function start() {
  if (started) return;
  started = true;
  const supabase = getSupabase();
  if (!supabase) {
    setState(DISABLED);
    return;
  }
  supabase.auth
    .getSession()
    .then(({ data }) => applySession(data.session))
    .catch(() => applySession(null));
  supabase.auth.onAuthStateChange((_event, session) => applySession(session));
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The visitor's account: signed in or not, and their plan once loaded. */
export function useAccount(): AccountState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => (accountsConfigured ? LOADING : DISABLED)
  );
}

export async function signOut(): Promise<void> {
  await getSupabase()?.auth.signOut();
}

/** Upload limit for this visitor: their plan's limit once known, else the free limit. */
export function planUploadLimit(account: AccountState, freeLimitMb: number): number {
  return account.me?.max_upload_mb ?? freeLimitMb;
}
