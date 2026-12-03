import type { RunDatasetStatsSnapshot } from "@/types/contracts";
import type {
  CreateMonthlyCheckResponse,
  MonthlyCheckReport,
  MonthlyCheckSource,
  SavedMonthlyCheck,
} from "@/types/monthly";

// Saved in this browser only: the server keeps nothing between runs (see the privacy page).
const STORAGE_KEY = "datapilot_monthly_checks_v1";
const MAX_CHECKS = 20;
const MAX_HISTORY = 12;

function read(): SavedMonthlyCheck[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? (parsed as SavedMonthlyCheck[]) : [];
  } catch {
    return [];
  }
}

function write(checks: SavedMonthlyCheck[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(checks.slice(0, MAX_CHECKS)));
  } catch {
    // Storage full or blocked (private browsing): the check just isn't kept.
  }
}

/** Most recently used first. */
export function loadMonthlyChecks(): SavedMonthlyCheck[] {
  return read().sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getMonthlyCheck(id: string): SavedMonthlyCheck | null {
  return read().find((check) => check.id === id) ?? null;
}

export function saveNewMonthlyCheck(
  created: CreateMonthlyCheckResponse,
  source: MonthlyCheckSource
): SavedMonthlyCheck {
  const now = new Date().toISOString();
  const check: SavedMonthlyCheck = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: created.definition.name,
    definition: created.definition,
    source,
    baseline: created.baseline,
    baseline_label: created.baseline_label,
    baseline_at: now,
    history: [],
    created_at: now,
    updated_at: now,
  };
  write([check, ...read()]);
  return check;
}

function update(id: string, change: (check: SavedMonthlyCheck) => SavedMonthlyCheck): SavedMonthlyCheck | null {
  let updated: SavedMonthlyCheck | null = null;
  write(
    read().map((check) => {
      if (check.id !== id) return check;
      updated = { ...change(check), updated_at: new Date().toISOString() };
      return updated;
    })
  );
  return updated;
}

/**
 * Adds the run to the history. The file becomes next time's comparison point, unless the check
 * found something broken: then the old baseline stays until the user chooses otherwise.
 */
export function recordMonthlyRun(
  id: string,
  report: MonthlyCheckReport,
  source?: MonthlyCheckSource
): SavedMonthlyCheck | null {
  const now = new Date().toISOString();
  return update(id, (check) => ({
    ...check,
    source: source ?? check.source,
    history: [
      { ran_at: now, filename: report.filename, status: report.status, headline: report.headline },
      ...check.history,
    ].slice(0, MAX_HISTORY),
    ...(report.status !== "broken"
      ? { baseline: report.snapshot, baseline_label: report.snapshot_label, baseline_at: now }
      : {}),
  }));
}

export function setMonthlyBaseline(
  id: string,
  snapshot: RunDatasetStatsSnapshot,
  label: string
): SavedMonthlyCheck | null {
  return update(id, (check) => ({
    ...check,
    baseline: snapshot,
    baseline_label: label,
    baseline_at: new Date().toISOString(),
  }));
}

export function deleteMonthlyCheck(id: string): void {
  write(read().filter((check) => check.id !== id));
}
