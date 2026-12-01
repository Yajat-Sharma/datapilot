"use client";

import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";

const STORAGE_KEY = "color-scheme";

function getSystemScheme(): "light" | "dark" {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getStoredScheme(): "light" | "dark" | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

function syncMeta(scheme: "light" | "dark" | null) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", scheme ?? "light dark");
  }
}

export function ThemeToggle() {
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
    const system = getSystemScheme();
    const current = getStoredScheme() ?? system;
    const target = current === "dark" ? "light" : "dark";

    const nextStored = target === system ? null : target;
    try {
      if (nextStored) {
        window.localStorage.setItem(STORAGE_KEY, nextStored);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Still apply to the current page even if storage is blocked.
    }

    syncMeta(nextStored);
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      className="theme-toggle inline-flex h-9 items-center rounded-full border border-black/10 bg-white p-1 shadow-2xs transition hover:border-black/20"
    >
      <span className="theme-toggle-to-dark items-center gap-1.5 px-1.5 text-xs font-medium text-[#1d1d1f]">
        <span className="inline-flex h-6 w-10 items-center rounded-full bg-[#e5e5ea] p-0.5 transition-colors">
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-white text-amber-500 shadow-xs">
            <Sun className="size-3.5" aria-hidden="true" />
          </span>
        </span>
        <span className="hidden sm:inline">Light</span>
        <span className="visually-hidden">Switch to dark theme</span>
      </span>

      <span className="theme-toggle-to-light items-center gap-1.5 px-1.5 text-xs font-medium text-[#1d1d1f]">
        <span className="inline-flex h-6 w-10 items-center justify-end rounded-full bg-[#0071e3] p-0.5 transition-colors">
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#161618] text-sky-300 shadow-xs">
            <Moon className="size-3.5" aria-hidden="true" />
          </span>
        </span>
        <span className="hidden sm:inline">Dark</span>
        <span className="visually-hidden">Switch to light theme</span>
      </span>
    </button>
  );
}
