"use client";

import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";

const STORAGE_KEY = "color-scheme";

function getStoredScheme(): "light" | "dark" | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

function syncMeta(scheme: "light" | "dark" | null) {
  // Update every tag: React can leave a second copy in <head>, and a stale "light" one
  // overrides the theme because the CSS matches either.
  document.querySelectorAll('meta[name="color-scheme"]').forEach((meta) => {
    meta.setAttribute("content", scheme ?? "light");
  });
}

interface ThemeToggleProps {
  /** "menu" draws a full-width row for the phone header's ⋯ menu. */
  variant?: "switch" | "menu";
}

export function ThemeToggle({ variant = "switch" }: ThemeToggleProps = {}) {
  useEffect(() => {
    syncMeta(getStoredScheme());

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) {
        syncMeta(getStoredScheme());
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const handleToggle = () => {
    const current = getStoredScheme() ?? "light";
    const target = current === "dark" ? "light" : "dark";

    const nextStored = target === "light" ? null : target;
    try {
      if (nextStored) {
        window.localStorage.setItem(STORAGE_KEY, nextStored);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Still apply to the current page even if storage is blocked.
    }

    // Chrome keeps an element's old colour when a transition runs over a light-dark() value
    // that flips with the theme, so pause page transitions for the frame the theme changes.
    const root = document.documentElement;
    root.classList.add("theme-switching");
    syncMeta(nextStored);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove("theme-switching"))
    );
  };

  if (variant === "menu") {
    return (
      <button type="button" onClick={handleToggle} className="theme-toggle more-item">
        <span className="theme-toggle-to-dark items-center gap-2.5">
          <Moon className="size-4" aria-hidden="true" />
          Dark theme
        </span>
        <span className="theme-toggle-to-light items-center gap-2.5">
          <Sun className="size-4" aria-hidden="true" />
          Light theme
        </span>
      </button>
    );
  }

  // A glossy pill with a moon: silver with lit edges in light mode, dark with a glowing
  // moon in dark mode. globals.css (.glow-toggle) draws and animates both looks.
  return (
    <button type="button" onClick={handleToggle} className="theme-toggle glow-toggle">
      <span className="glow-toggle-sheen" aria-hidden="true" />
      <svg className="glow-toggle-moon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
      <span className="theme-toggle-to-dark visually-hidden">Switch to dark theme</span>
      <span className="theme-toggle-to-light visually-hidden">Switch to light theme</span>
    </button>
  );
}
