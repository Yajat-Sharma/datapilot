import type { RecentAnalysisRecord, UploadPreviewResponse } from "@/types/upload";

const STORAGE_KEY = "datapilot_recent_analyses_v1";
const MAX_RECENT_ITEMS = 6;

export function loadRecentAnalyses(): RecentAnalysisRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Older entries stored sample rows of client data; never hand those back out.
    return parsed.map((item: RecentAnalysisRecord) => ({ ...item, preview_rows: [] }));
  } catch {
    return [];
  }
}

/** The part of a file an analysis used: an Excel sheet or a PDF table (null for the whole file). */
export function recentAnalysisPart(item: Pick<RecentAnalysisRecord, "sheet_name" | "table_name">): string | null {
  return item.sheet_name || item.table_name || null;
}

export function saveRecentAnalysis(
  upload: UploadPreviewResponse & { table_name?: string | null },
  sourceUrl: string | null = null
): RecentAnalysisRecord[] {
  const existing = loadRecentAnalyses();
  // Only metadata is kept in browser storage: client data rows stay on the server, which
  // expires them, instead of persisting indefinitely on this device.
  const nextRecord: RecentAnalysisRecord = {
    ...upload,
    preview_rows: [],
    source_url: sourceUrl,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    uploaded_at: new Date().toISOString(),
  };

  // Re-analyzing the same file replaces its entry; another sheet or table of it gets its own.
  const deduped = existing.filter(
    (item) =>
      !(
        item.filename === upload.filename &&
        item.file_size_bytes === upload.file_size_bytes &&
        item.row_count === upload.row_count &&
        recentAnalysisPart(item) === recentAnalysisPart(upload)
      )
  );

  const updated = [nextRecord, ...deduped].slice(0, MAX_RECENT_ITEMS);

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore quota/storage restrictions in private browsing modes.
    }
  }

  return updated;
}

export function removeRecentAnalysis(datasetId: string): void {
  if (typeof window === "undefined") return;
  try {
    const remaining = loadRecentAnalyses().filter((item) => item.dataset_id !== datasetId);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore storage access errors.
  }
}

export function clearRecentAnalyses(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export function getLatestDatasetId(): string | null {
  const items = loadRecentAnalyses();
  for (const item of items) {
    if (item.dataset_id) {
      return item.dataset_id;
    }
  }
  return null;
}
