"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Layers, Menu, Sparkles } from "lucide-react";

export type ApiHealthState = "checking" | "online" | "offline";

interface NavbarProps {
  apiHealth: ApiHealthState;
  maxUploadMb: number;
  variant?: "minimal" | "workspace";
  activeDatasetId?: string | null;
  onTrySample?: () => void;
}

export function Navbar({
  apiHealth,
  maxUploadMb,
  variant = "workspace",
  activeDatasetId,
  onTrySample,
}: NavbarProps) {
  const pathname = usePathname() || "/";
  const headerRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [isWide, setIsWide] = useState(false);

  const workspaceHref = activeDatasetId
    ? `/workspace?datasetId=${encodeURIComponent(activeDatasetId)}`
    : "/workspace";
  const qualityHref = activeDatasetId
    ? `/quality?datasetId=${encodeURIComponent(activeDatasetId)}`
    : "/quality";
  const checksHref = activeDatasetId
    ? `/checks?datasetId=${encodeURIComponent(activeDatasetId)}`
    : "/checks";
  const edaHref = activeDatasetId
    ? `/eda?datasetId=${encodeURIComponent(activeDatasetId)}`
    : "/eda";
  const dashboardHref = activeDatasetId
    ? `/dashboard?datasetId=${encodeURIComponent(activeDatasetId)}`
    : "/dashboard";

  const navLinks = [
    { id: "upload", href: "/", label: "New File", match: (p: string) => p === "/" },
    {
      id: "workspace",
      href: workspaceHref,
      label: "Actions",
      match: (p: string) => p.startsWith("/workspace"),
    },
    {
      id: "quality",
      href: qualityHref,
      label: "Clean Data",
      match: (p: string) => p.startsWith("/quality"),
    },
    {
      id: "checks",
      href: checksHref,
      label: "Quality Checks",
      match: (p: string) => p.startsWith("/checks"),
    },
    {
      id: "eda",
      href: edaHref,
      label: "Explore Insights",
      match: (p: string) => p.startsWith("/eda"),
    },
    {
      id: "dashboard",
      href: dashboardHref,
      label: "Visual Dashboard",
      match: (p: string) => p.startsWith("/dashboard"),
    },
  ];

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

        <div className="flex items-center gap-3">
          {variant === "minimal" ? (
            onTrySample ? (
              <button
                type="button"
                onClick={onTrySample}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] shadow-2xs transition hover:border-[#0071e3]/40 hover:text-[#0071e3]"
              >
                <Sparkles className="size-3.5 text-[#0071e3]" aria-hidden="true" />
                <span>Try Sample CSV</span>
              </button>
            ) : null
          ) : (
            <>
              <span
                className="hidden items-center gap-1.5 rounded-full border border-black/8 bg-white px-2.5 py-1 text-xs font-medium text-[#6e6e73] sm:inline-flex"
                aria-label={`Backend API status: ${apiHealth}`}
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${
                    apiHealth === "online"
                      ? "bg-emerald-500"
                      : apiHealth === "offline"
                      ? "bg-rose-500"
                      : "bg-amber-400"
                  }`}
                />
                <span>
                  {apiHealth === "online"
                    ? "Session Active"
                    : apiHealth === "offline"
                    ? "API Offline"
                    : "Connecting"}
                </span>
              </span>

              <nav className="site-nav" aria-label="Primary">
                <button
                  className="menu-button"
                  type="button"
                  popoverTarget="site-menu"
                  popoverTargetAction="toggle"
                  aria-controls="site-menu"
                >
                  <Menu className="size-4" aria-hidden="true" />
                  <span>Menu</span>
                </button>

                <ul
                  ref={menuRef}
                  id="site-menu"
                  className="site-menu"
                  {...({ popover: "auto" } as Record<string, string>)}
                >
                  {navLinks.map((item) => {
                    const isCurrent = item.match(pathname);
                    return (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          aria-current={isCurrent ? "page" : undefined}
                          onClick={handleLinkClick}
                        >
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
