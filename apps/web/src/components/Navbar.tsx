"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Layers, Menu, Plus } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AccountNav } from "@/components/account/AccountNav";

export type ApiHealthState = "checking" | "online" | "offline";

interface NavbarProps {
  apiHealth: ApiHealthState;
  maxUploadMb: number;
  variant?: "minimal" | "workspace";
  activeDatasetId?: string | null;
}

export function Navbar({
  apiHealth,
  maxUploadMb,
  variant = "workspace",
  activeDatasetId,
}: NavbarProps) {
  const pathname = usePathname() || "/";
  const headerRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLOListElement>(null);
  const [isWide, setIsWide] = useState(false);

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

  useEffect(() => {
    if (typeof HTMLElement !== "undefined" && !Object.hasOwn(HTMLElement.prototype, "popover")) {
      void import("@oddbird/popover-polyfill");
    }
  }, []);

  useEffect(() => {
    if (variant === "minimal") return;
    const header = headerRef.current;
    const inner = innerRef.current;
    const menu = menuRef.current;
    if (!header || !inner || !menu) return;

    let currentlyWide = false;
    let lastCollapsedWidth = 0;
    let rafId = 0;

    const syncLayout = (forceMeasure = false) => {
      const currentWidth = header.clientWidth;
      if (!forceMeasure && !currentlyWide && currentWidth <= lastCollapsedWidth) {
        return;
      }

      const wasOpen = menu.matches(":popover-open") || menu.classList.contains(":popover-open");

      header.classList.add("is-measuring");
      header.classList.add("is-wide");
      menu.removeAttribute("popover");

      const fitsInline = inner.scrollWidth <= inner.clientWidth;
      currentlyWide = fitsInline;
      setIsWide(fitsInline);

      if (fitsInline) {
        menu.removeAttribute("popover");
        lastCollapsedWidth = 0;
      } else {
        header.classList.remove("is-wide");
        menu.setAttribute("popover", "auto");
        lastCollapsedWidth = currentWidth;
        if (wasOpen && typeof menu.showPopover === "function") {
          try {
            menu.showPopover();
          } catch {
            // Ignore transition errors.
          }
        }
      }

      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        header.classList.remove("is-measuring");
      });
    };

    syncLayout(true);

    if (typeof ResizeObserver === "undefined") {
      return () => cancelAnimationFrame(rafId);
    }

    const observer = new ResizeObserver(() => {
      syncLayout(false);
    });
    observer.observe(header);
    observer.observe(menu);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [variant]);

  const handleLinkClick = () => {
    const menu = menuRef.current;
    if (!isWide && menu && typeof menu.hidePopover === "function") {
      try {
        menu.hidePopover();
      } catch {
        // Ignore if already closed.
      }
    }
  };

  return (
    <header ref={headerRef} className="site-header">
      <div ref={innerRef} className="header-inner">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-[#1d1d1f] no-underline"
        >
          <span
            className="inline-flex size-8 items-center justify-center rounded-xl bg-[#1d1d1f] text-white shadow-2xs"
            aria-hidden="true"
          >
            <Layers className="size-4" />
          </span>
          <span>DataPilot</span>
        </Link>

        {variant === "minimal" ? (
          <div className="flex items-center gap-3">
            <AccountNav />
            <ThemeToggle />
          </div>
        ) : (
          <>
            <nav className="site-nav" aria-label="Steps">
              <button
                className="menu-button"
                type="button"
                popoverTarget="site-menu"
                popoverTargetAction="toggle"
                aria-controls="site-menu"
              >
                <Menu className="size-4" aria-hidden="true" />
                <span>
                  {currentStep >= 0 ? `Step ${currentStep + 1}/${steps.length}` : "Steps"}
                </span>
              </button>

              <ol
                ref={menuRef}
                id="site-menu"
                className="site-menu step-menu"
                {...({ popover: "auto" } as Record<string, string>)}
              >
                {steps.map((step, idx) => {
                  const isCurrent = idx === currentStep;
                  const isBefore = currentStep >= 0 && idx < currentStep;
                  return (
                    <li key={step.id} className="step-item">
                      {idx > 0 && (
                        <ChevronRight className="step-sep size-3.5 text-[#c7c7cc]" aria-hidden="true" />
                      )}
                      <Link
                        href={step.href}
                        aria-current={isCurrent ? "step" : undefined}
                        onClick={handleLinkClick}
                        className="step-link"
                        data-state={isCurrent ? "current" : isBefore ? "before" : "after"}
                      >
                        <span className="step-dot" aria-hidden="true">
                          {isBefore ? <Check className="size-3" strokeWidth={3} /> : idx + 1}
                        </span>
                        <span>{step.label}</span>
                        <span className="visually-hidden">
                          {`, step ${idx + 1} of ${steps.length}`}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </nav>

            <div className="header-actions flex items-center gap-1.5 sm:gap-2">
              {apiHealth === "offline" && (
                <span
                  role="status"
                  className="hidden items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 sm:inline-flex"
                >
                  <span aria-hidden="true" className="size-2 rounded-full bg-rose-500" />
                  Can&apos;t reach DataPilot
                </span>
              )}
              <Link
                href="/"
                aria-label="New file"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 text-sm font-medium text-[#1d1d1f] no-underline shadow-2xs transition hover:border-black/20 sm:px-3.5"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">New file</span>
              </Link>
              <ThemeToggle showLabel={false} />
              <AccountNav />
            </div>
          </>
        )}
      </div>
    </header>
  );
}
