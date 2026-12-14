"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Ellipsis, Plus } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AccountNav } from "@/components/account/AccountNav";

/** How close to the bottom of the page (in px) the next-step bar appears. */
const NEAR_END_PX = 280;

export type ApiHealthState = "checking" | "online" | "offline";

interface NavbarProps {
  apiHealth: ApiHealthState;
  maxUploadMb: number;
  variant?: "minimal" | "workspace";
  activeDatasetId?: string | null;
}

export function Navbar({
  apiHealth,
  variant = "workspace",
  activeDatasetId,
}: NavbarProps) {
  const pathname = usePathname() || "/";
  const headerRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const withDataset = (path: string) =>
    activeDatasetId ? `${path}?datasetId=${encodeURIComponent(activeDatasetId)}` : path;

  // The app is one journey: pick a file, clean it, read the insights, then see the dashboard.
  const steps = [
    {
      id: "file",
      href: activeDatasetId ? withDataset("/workspace") : "/",
      label: "Your file",
      match: (p: string) => p === "/" || p.startsWith("/workspace"),
    },
    {
      id: "clean",
      href: withDataset("/quality"),
      label: "Clean",
      match: (p: string) => p.startsWith("/quality") || p.startsWith("/checks"),
    },
    {
      id: "insights",
      href: withDataset("/eda"),
      label: "Insights",
      match: (p: string) => p.startsWith("/eda"),
    },
    {
      id: "dashboard",
      href: withDataset("/dashboard"),
      label: "Dashboard",
      match: (p: string) => p.startsWith("/dashboard"),
    },
  ];
  const currentStep = steps.findIndex((step) => step.match(pathname));
  const previous = currentStep > 0 ? steps[currentStep - 1] : null;
  const next = currentStep >= 0 && currentStep < steps.length - 1 ? steps[currentStep + 1] : null;
  // The bottom bar only makes sense once there is a file to move through the steps with.
  const showStepBar = variant !== "minimal" && Boolean(activeDatasetId) && currentStep >= 0;
  // ...and it only slides in once someone is close to the end of the page (or the page is short).
  const [nearEnd, setNearEnd] = useState(false);
  // A health check that takes a while means the hosted server is waking from sleep.
  const [slowCheck, setSlowCheck] = useState(false);

  useEffect(() => {
    // Reset when the check finishes, so a later re-check starts quiet instead of "waking up".
    if (apiHealth !== "checking") {
      setSlowCheck(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowCheck(true), 2500);
    return () => window.clearTimeout(timer);
  }, [apiHealth]);
  // On wider screens it has room in the corner, so it stays in view the whole time.
  const [isWide, setIsWide] = useState(false);
  const stepBarVisible = nearEnd || isWide;

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(width >= 48rem)");
    const sync = () => setIsWide(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!showStepBar) return;
    let rafId = 0;
    const check = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const doc = document.documentElement;
        const remaining = doc.scrollHeight - (window.scrollY + window.innerHeight);
        setNearEnd(remaining < NEAR_END_PX);
      });
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    // Pages load their data after the first paint, so watch the page grow too.
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null;
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
      observer?.disconnect();
    };
  }, [showStepBar, pathname]);

  useEffect(() => {
    if (typeof HTMLElement !== "undefined" && !Object.hasOwn(HTMLElement.prototype, "popover")) {
      void import("@oddbird/popover-polyfill");
    }
  }, []);

  // One row when everything fits; otherwise the steps drop to their own full-width row and
  // the extra buttons fold into the ⋯ menu.
  useEffect(() => {
    if (variant === "minimal") return;
    const header = headerRef.current;
    const inner = innerRef.current;
    if (!header || !inner) return;

    let rafId = 0;
    const syncLayout = () => {
      header.classList.add("is-measuring", "is-wide");
      const fitsInline = inner.scrollWidth <= inner.clientWidth;
      if (!fitsInline) header.classList.remove("is-wide");
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => header.classList.remove("is-measuring"));
    };

    syncLayout();
    if (typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(rafId);
    const observer = new ResizeObserver(syncLayout);
    observer.observe(header);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [variant]);

  const closeMore = () => {
    const menu = moreRef.current;
    if (menu && typeof menu.hidePopover === "function") {
      try {
        menu.hidePopover();
      } catch {
        // Already closed.
      }
    }
  };

  const logo = (
    <Link
      href="/"
      className="inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[#1d1d1f] no-underline"
    >
      <BrandMark className="size-8 shrink-0 rounded-xl shadow-2xs" />
      <span>DataPilot</span>
    </Link>
  );

  if (variant === "minimal") {
    return (
      <header ref={headerRef} className="site-header">
        <div ref={innerRef} className="header-inner">
          {logo}
          <div className="flex items-center gap-3">
            <AccountNav />
            <ThemeToggle />
          </div>
        </div>
      </header>
    );
  }

  return (
    <>
      <header ref={headerRef} className="site-header">
        <div ref={innerRef} className="header-inner">
          {logo}

          <nav className="site-nav" aria-label="Steps">
            <ol className="step-list">
              {steps.map((step, idx) => {
                const isCurrent = idx === currentStep;
                const isBefore = currentStep >= 0 && idx < currentStep;
                const state = isCurrent ? "current" : isBefore ? "before" : "after";
                // Clean, Insights and Dashboard need a file; before one is picked they're shown but inert.
                const needsFile = idx > 0 && !activeDatasetId && !isCurrent;
                if (needsFile) {
                  return (
                    <li key={step.id} className="step-item" data-state={state}>
                      <ChevronRight className="step-sep size-3.5 text-[#c7c7cc]" aria-hidden="true" />
                      <span
                        className="step-link"
                        data-state={state}
                        aria-disabled="true"
                        title="Upload a file first"
                        style={{ opacity: 0.5, cursor: "not-allowed" }}
                      >
                        <span className="step-dot" aria-hidden="true">
                          {idx + 1}
                        </span>
                        <span className="step-label">{step.label}</span>
                        <span className="visually-hidden">{`, step ${idx + 1} of ${steps.length}, upload a file first`}</span>
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={step.id} className="step-item" data-state={state}>
                    {idx > 0 && (
                      <ChevronRight className="step-sep size-3.5 text-[#c7c7cc]" aria-hidden="true" />
                    )}
                    <Link
                      href={step.href}
                      aria-current={isCurrent ? "step" : undefined}
                      className="step-link"
                      data-state={state}
                    >
                      <span className="step-dot" aria-hidden="true">
                        {isBefore ? <Check className="size-3" strokeWidth={3} /> : idx + 1}
                      </span>
                      <span className="step-label">{step.label}</span>
                      <span className="visually-hidden">{`, step ${idx + 1} of ${steps.length}`}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </nav>

          {apiHealth === "checking" && slowCheck && (
            <span
              role="status"
              className="offline-pill inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800"
            >
              <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-amber-500 motion-reduce:animate-none" />
              <span className="offline-text">Waking up the server…</span>
            </span>
          )}

          {apiHealth === "offline" && (
            <span
              role="status"
              className="offline-pill inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700"
            >
              <span aria-hidden="true" className="size-2 rounded-full bg-rose-500" />
              <span className="offline-text">Can&apos;t reach DataPilot</span>
            </span>
          )}

          {/* Wide screens: every action in the bar. */}
          <div className="header-actions header-actions-full flex items-center gap-2">
            <Link
              href="/"
              aria-label="New file"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 text-sm font-medium text-[#1d1d1f] no-underline shadow-2xs transition hover:border-black/20"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>New file</span>
            </Link>
            <ThemeToggle />
            <AccountNav />
          </div>

          {/* Narrow screens: the same actions behind one ⋯ button. */}
          <div className="header-actions header-actions-compact">
            <button
              type="button"
              className="more-button"
              popoverTarget="header-more"
              popoverTargetAction="toggle"
              aria-label="More options"
            >
              <Ellipsis className="size-5" aria-hidden="true" />
            </button>
            <div
              ref={moreRef}
              id="header-more"
              className="more-menu"
              {...({ popover: "auto" } as Record<string, string>)}
            >
              <Link href="/" className="more-item" onClick={closeMore}>
                <Plus className="size-4" aria-hidden="true" />
                New file
              </Link>
              <ThemeToggle variant="menu" />
              <AccountNav variant="menu" onNavigate={closeMore} />
            </div>
          </div>
        </div>
      </header>

      {showStepBar && (
        <nav
          className="next-step-bar"
          aria-label="Next step"
          data-visible={stepBarVisible ? "true" : "false"}
          inert={!stepBarVisible}
        >
          {previous ? (
            <Link href={previous.href} className="next-step-back" aria-label={`Back to ${previous.label}`}>
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Link>
          ) : (
            <span className="next-step-back is-placeholder" aria-hidden="true" />
          )}
          {next ? (
            <Link href={next.href} className="next-step-go">
              <span>
                <span className="next-step-kicker">Next</span>
                {next.label}
              </span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <Link href="/" className="next-step-go">
              <span>
                <span className="next-step-kicker">All done</span>
                New file
              </span>
              <Plus className="size-3.5" aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
