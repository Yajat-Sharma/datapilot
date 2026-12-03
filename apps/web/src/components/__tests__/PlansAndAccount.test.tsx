import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountState } from "@/lib/account";
import type { MeResponse } from "@/types/account";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
  usePathname: () => "/",
}));

// The account store is replaced so each test can pick who is visiting.
const accountRef: { current: AccountState } = {
  current: { status: "disabled", session: null, me: null, meError: null },
};
vi.mock("@/lib/account", () => ({
  useAccount: () => accountRef.current,
  planUploadLimit: (account: AccountState, free: number) => account.me?.max_upload_mb ?? free,
  refreshAccount: vi.fn(),
  signOut: vi.fn(),
}));

import HomePage from "@/app/page";
import { PricingView } from "@/components/account/PricingView";
import { describePlan } from "@/components/account/AccountView";
import { safeNextPath } from "@/components/account/LoginView";

const MB = 1024 * 1024;

function me(overrides: Partial<MeResponse> = {}): MeResponse {
  return {
    id: "u1",
    email: "analyst@example.com",
    plan: "free",
    max_upload_mb: 10,
    subscription_status: null,
    renews_at: null,
    ends_at: null,
    portal_url: null,
    billing_enabled: true,
    ...overrides,
  };
}

function signedIn(profile: MeResponse): AccountState {
  return {
    status: "signed-in",
    session: { access_token: "t", user: { id: profile.id, email: profile.email } } as AccountState["session"],
    me: profile,
    meError: null,
  };
}

function mockHealth(billing: boolean) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    if (url.endsWith("/health")) {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "DataPilot API",
          version: "0.1.0",
          max_upload_mb: 10,
          pro_max_upload_mb: 25,
          auth_enabled: billing,
          billing_enabled: billing,
        })
      );
    }
    if (url.endsWith("/api/billing/checkout")) {
      return new Response(JSON.stringify({ detail: "stop here" }), { status: 503 });
    }
    return new Response("{}", { status: 404 });
  });
}

function stageFile(container: HTMLElement, file: File) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

const bigCsv = () => new File([new Uint8Array(12 * MB)], "big.csv", { type: "text/csv" });

describe("Free and Pro plans", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    accountRef.current = { status: "disabled", session: null, me: null, meError: null };
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("shows both plans and keeps Pro closed while billing isn't set up", async () => {
    mockHealth(false);
    render(<PricingView />);
    expect(screen.getByRole("heading", { name: "Free" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pro" })).toBeInTheDocument();
    expect(screen.getByText("$7")).toBeInTheDocument();
    expect(await screen.findByText("Coming soon")).toBeInTheDocument();
    expect(screen.getByText(/Files up to 25 MB/)).toBeInTheDocument();
  });

  it("asks signed-out visitors to sign in before upgrading", async () => {
    mockHealth(true);
    accountRef.current = { status: "signed-out", session: null, me: null, meError: null };
    render(<PricingView />);
    const link = await screen.findByRole("link", { name: /Sign in to upgrade/i });
    expect(link).toHaveAttribute("href", "/login?next=/pricing");
  });

  it("starts a checkout for a signed-in free user", async () => {
    const fetchSpy = mockHealth(true);
    accountRef.current = signedIn(me());
    render(<PricingView />);
    fireEvent.click(await screen.findByRole("button", { name: /Upgrade to Pro/i }));
    expect(await screen.findByText("stop here")).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([input]) => String(input).endsWith("/api/billing/checkout"))).toBe(true);
  });

  it("has no sign-in or pricing links when accounts are off", () => {
    mockHealth(false);
    render(<HomePage />);
    expect(screen.queryByRole("link", { name: /Sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Account/ })).not.toBeInTheDocument();
  });

  it("offers Pro when a free user's file is over the free limit", async () => {
    mockHealth(true);
    accountRef.current = { status: "signed-out", session: null, me: null, meError: null };
    const { container } = render(<HomePage />);
    await screen.findByRole("link", { name: "Sign in" });
    await waitFor(() => expect(screen.getByText(/Max 10 MB/)).toBeInTheDocument());

    stageFile(container, bigCsv());
    expect(screen.getByText("File exceeds the 10 MB upload limit.")).toBeInTheDocument();
    const upgrade = await screen.findByRole("link", { name: /Upgrade to Pro for files up to 25 MB/i });
    expect(upgrade).toHaveAttribute("href", "/pricing");
  });

  it("lets a Pro user stage a file over the free limit", async () => {
    mockHealth(true);
    accountRef.current = signedIn(me({ plan: "pro", max_upload_mb: 25, subscription_status: "active" }));
    const { container } = render(<HomePage />);
    expect(screen.getByText(/Max 25 MB/)).toBeInTheDocument();
    expect(screen.getByText("PRO")).toBeInTheDocument();

    stageFile(container, bigCsv());
    expect(screen.queryByText(/upload limit/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Analyze my file/i })).toBeInTheDocument();
  });

  it("describes each plan state on the account page", () => {
    expect(describePlan(me())).toBe("Free plan: files up to 10 MB.");
    expect(describePlan(me({ plan: "pro", max_upload_mb: 25, subscription_status: "active" }))).toMatch(/^Pro: files up to 25 MB/);
    expect(
      describePlan(me({ plan: "pro", max_upload_mb: 25, subscription_status: "cancelled", ends_at: "2027-01-15T00:00:00Z" }))
    ).toMatch(/^Pro until .*won’t renew/);
    expect(describePlan(me({ plan: "pro", max_upload_mb: 25, subscription_status: "past_due" }))).toMatch(/payment didn’t go through/);
  });

  it("only follows same-site ?next= paths after sign-in", () => {
    expect(safeNextPath("/pricing")).toBe("/pricing");
    expect(safeNextPath(null)).toBe("/account");
    expect(safeNextPath("https://evil.example")).toBe("/account");
    expect(safeNextPath("//evil.example")).toBe("/account");
    expect(safeNextPath("/\\evil.example")).toBe("/account");
  });
});
