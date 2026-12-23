import type {
  ContractExportBundle,
  ContractRunRecord,
  DataContract,
  DataContractBase,
} from "@/types/contracts";
import type { DashboardReviewResponse, EdaReportResponse, GroupByResult } from "@/types/eda";
import type {
  AutoCleanApplyResponse,
  AutoCleanResponse,
  CleaningOperation,
  CleaningRecipeResponse,
  CleaningResponse,
  DatasetProfileReport,
  DatasetRowsQuery,
  DatasetRowsResponse,
  DatasetStateResponse,
} from "@/types/quality";
import type {
  ExcelSheetListResponse,
  HealthResponse,
  PdfTableListResponse,
  PdfUploadResponse,
  UploadPreviewResponse,
} from "@/types/upload";
import type { CheckoutResponse, MeResponse } from "@/types/account";
import type {
  CreateMonthlyCheckResponse,
  MonthlyCheckDefinition,
  MonthlyCheckReport,
} from "@/types/monthly";
import type { RunDatasetStatsSnapshot } from "@/types/contracts";
import { getAuthHeader } from "@/lib/supabase";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://127.0.0.1:8000";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseApiResponse<T>(response: Response, fallbackMessage: string): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detail =
      payload &&
      typeof payload === "object" &&
      "detail" in payload &&
      typeof (payload as { detail: unknown }).detail === "string"
        ? (payload as { detail: string }).detail
        : `${fallbackMessage} (status ${response.status}).`;
    throw new ApiError(detail, response.status);
  }

  return payload as T;
}

/** Waits `ms`, or rejects straight away if the request is cancelled meanwhile. */
function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true }
    );
  });
}

/**
 * The hosted API sleeps when idle and takes up to a minute to wake. While it wakes, requests
 * fail at the network level, so try again a few times before giving up.
 */
const NETWORK_RETRY_DELAYS_MS = [3000, 8000, 15000];
/**
 * If the server answered this recently it is awake, so a network-level failure is a real error
 * (often a crash the browser reports as a CORS failure), not a cold start: retry once, briefly.
 */
const RECENTLY_ONLINE_MS = 2 * 60 * 1000;
const AWAKE_RETRY_DELAYS_MS = [1500];
let lastResponseAt = 0;

async function safeFetch(input: string, init?: RequestInit): Promise<Response> {
  const awake = Date.now() - lastResponseAt < RECENTLY_ONLINE_MS;
  const delays = awake ? AWAKE_RETRY_DELAYS_MS : NETWORK_RETRY_DELAYS_MS;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(input, init);
      lastResponseAt = Date.now();
      return response;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      const delay = delays[attempt];
      if (delay === undefined && awake) {
        throw new ApiError(
          "The server couldn't finish this request. Try again, and if it keeps failing, save the file in a standard format and upload it again.",
          0
        );
      }
      if (delay === undefined) {
        throw new ApiError(
          "DataPilot's server isn't responding right now. Check your connection and try again in a minute.",
          0
        );
      }
      await wait(delay, init?.signal);
    }
  }
}

/** Same as safeFetch, plus the signed-in user's token so the API applies their plan. */
async function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(await getAuthHeader())) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return safeFetch(input, { ...init, headers });
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await safeFetch(`${API_BASE_URL}/health`, {
    method: "GET",
    signal,
    headers: { Accept: "application/json" },
  });
  return parseApiResponse<HealthResponse>(response, "Backend health check failed");
}

/** The backend leaves out rows that look like totals unless `keepTotalRows` says the user kept them. */
export async function uploadCsvFile(
  file: File,
  signal?: AbortSignal,
  keepTotalRows = false
): Promise<UploadPreviewResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (keepTotalRows) formData.append("keep_total_rows", "true");

  const response = await authedFetch(`${API_BASE_URL}/api/upload`, {
    method: "POST",
    body: formData,
    signal,
  });

  return parseApiResponse<UploadPreviewResponse>(response, "Upload failed");
}

/** Lists a workbook's visible sheets. Nothing is stored on the server. */
export async function listExcelSheets(
  file: File,
  signal?: AbortSignal
): Promise<ExcelSheetListResponse> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await authedFetch(`${API_BASE_URL}/api/upload/excel/sheets`, {
    method: "POST",
    body: formData,
    signal,
  });
  return parseApiResponse<ExcelSheetListResponse>(response, "Couldn't read the workbook");
}

export async function uploadExcelFile(
  file: File,
  sheet: string | null,
  signal?: AbortSignal
): Promise<UploadPreviewResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (sheet) formData.append("sheet", sheet);
  const response = await authedFetch(`${API_BASE_URL}/api/upload/excel`, {
    method: "POST",
    body: formData,
    signal,
  });
  return parseApiResponse<UploadPreviewResponse>(response, "Excel upload failed");
}

export async function importGoogleSheet(
  url: string,
  signal?: AbortSignal
): Promise<UploadPreviewResponse> {
  const response = await authedFetch(`${API_BASE_URL}/api/import/google-sheet`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ url }),
    signal,
  });
  return parseApiResponse<UploadPreviewResponse>(response, "Google Sheets import failed");
}

/** Lists the tables found in a PDF. Nothing is stored on the server. */
export async function listPdfTables(file: File, signal?: AbortSignal): Promise<PdfTableListResponse> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await authedFetch(`${API_BASE_URL}/api/upload/pdf/tables`, {
    method: "POST",
    body: formData,
    signal,
  });
  return parseApiResponse<PdfTableListResponse>(response, "Couldn't read the PDF");
}

/** Extracts a PDF; `table` picks one of the tables from listPdfTables (largest when null). */
export async function uploadPdfFile(
  file: File,
  table: number | null,
  signal?: AbortSignal
): Promise<PdfUploadResponse> {
  const formData = new FormData();
  formData.append("file", file);
  if (table !== null) formData.append("table", String(table));

  const response = await authedFetch(`${API_BASE_URL}/api/upload/pdf`, {
    method: "POST",
    body: formData,
    signal,
  });

  return parseApiResponse<PdfUploadResponse>(response, "PDF extraction failed");
}

/** Snapshot zero is used only for an in-memory round trip, never a user download.
 * A spreadsheet formula escape here would become part of the reimported data. */
export async function originalTableCsv(id: string, signal: AbortSignal) {
  const response = await authedFetch(getExportCsvUrl(id, 0) + "&escape_formulas=false", { signal });
  if (!response.ok) throw new ApiError("Couldn’t check the extracted rows. Retry or choose another file.");
  return response.blob();
}

export type ExportFormat = "csv" | "pdf" | "xlsx";

/** How each download format is named in the interface. */
export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = { csv: "CSV", pdf: "PDF", xlsx: "Excel" };

/** The format a cleaned file goes back in: the one it was uploaded as. */
export function exportFormatForFilename(filename: string): ExportFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  return lower.endsWith(".xlsx") ? "xlsx" : "csv";
}

export function getExportCsvUrl(
  datasetId: string,
  version?: number | null,
  format: ExportFormat = "csv"
): string {
  const params = new URLSearchParams();
  if (typeof version === "number") params.set("version", String(version));
  if (format !== "csv") params.set("format", format);
  const query = params.toString() ? `?${params.toString()}` : "";
  return `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/export${query}`;
}

/** Download link for the one-click cleaned file (every suggested fix applied to the original). */
export function getAutoCleanExportUrl(datasetId: string, format: ExportFormat = "csv"): string {
  const query = format !== "csv" ? `?format=${format}` : "";
  return `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/auto-clean/export${query}`;
}

/**
 * A page of rows from the cleaned file ("auto_clean") or the file after your own edits ("current").
 * Sorting, search and the changed-rows filter run on the server, over the whole file.
 */
export async function fetchDatasetRows(
  datasetId: string,
  which: "auto_clean" | "current",
  offset = 0,
  limit = 50,
  signal?: AbortSignal,
  options: DatasetRowsQuery = {}
): Promise<DatasetRowsResponse> {
  const query = new URLSearchParams({ which, offset: String(offset), limit: String(limit) });
  if (options.sortBy) {
    query.set("sort_by", options.sortBy);
    query.set("sort_dir", options.sortDir ?? "asc");
  }
  const search = options.search?.trim();
  if (search) query.set("search", search);
  if (options.changedOnly) query.set("changed_only", "true");
  const response = await authedFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/rows?${query}`,
    { method: "GET", signal, headers: { Accept: "application/json" } }
  );
  return parseApiResponse<DatasetRowsResponse>(response, "Could not load the preview");
}

export async function fetchAutoClean(
  datasetId: string,
  signal?: AbortSignal
): Promise<AutoCleanResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/auto-clean`,
    { method: "GET", signal, headers: { Accept: "application/json" } }
  );
  return parseApiResponse<AutoCleanResponse>(response, "Failed to clean the file");
}

export async function fetchCleaningRecipe(
  datasetId: string,
  signal?: AbortSignal
): Promise<CleaningRecipeResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/recipe`,
    {
      method: "GET",
      signal,
      headers: { Accept: "application/json" },
    }
  );
  return parseApiResponse<CleaningRecipeResponse>(response, "Failed to load cleaning recipe");
}

export async function fetchDatasetState(
  datasetId: string,
  signal?: AbortSignal
): Promise<DatasetStateResponse> {
  const response = await safeFetch(`${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}`, {
    method: "GET",
    signal,
    headers: { Accept: "application/json" },
  });
  return parseApiResponse<DatasetStateResponse>(response, "Failed to load dataset");
}

export async function fetchDatasetProfile(
  datasetId: string,
  signal?: AbortSignal
): Promise<DatasetProfileReport> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/profile`,
    {
      method: "GET",
      signal,
      headers: { Accept: "application/json" },
    }
  );
  return parseApiResponse<DatasetProfileReport>(response, "Failed to load dataset profile");
}

export async function previewCleaning(
  datasetId: string,
  operations: CleaningOperation[]
): Promise<CleaningResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/clean/preview`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ operations }),
    }
  );
  return parseApiResponse<CleaningResponse>(response, "Failed to preview cleaning changes");
}

export async function applyCleaning(
  datasetId: string,
  operations: CleaningOperation[]
): Promise<CleaningResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/clean/apply`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ operations }),
    }
  );
  invalidateEdaCache(datasetId);
  return parseApiResponse<CleaningResponse>(response, "Failed to apply cleaning changes");
}

/**
 * Commit the one-click fixes as a real, undoable version (minus any switched off), so recipes,
 * monthly checks, data checks and insights all use the cleaned file.
 */
export async function applyAutoClean(
  datasetId: string,
  options: { skipSteps?: number[]; expectedVersion?: number } = {}
): Promise<AutoCleanApplyResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/auto-clean/apply`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        skip_steps: options.skipSteps ?? [],
        expected_version: options.expectedVersion ?? null,
      }),
    }
  );
  invalidateEdaCache(datasetId);
  return parseApiResponse<AutoCleanApplyResponse>(response, "Failed to apply the fixes");
}

export async function undoCleaning(datasetId: string): Promise<CleaningResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/undo`,
    {
      method: "POST",
      headers: { Accept: "application/json" },
    }
  );
  invalidateEdaCache(datasetId);
  return parseApiResponse<CleaningResponse>(response, "Failed to undo cleaning step");
}

export async function resetDataset(datasetId: string): Promise<CleaningResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/reset`,
    {
      method: "POST",
      headers: { Accept: "application/json" },
    }
  );
  invalidateEdaCache(datasetId);
  return parseApiResponse<CleaningResponse>(response, "Failed to reset dataset");
}

// Client-side EDA cache – skips refetch on same-session navigation (2 min TTL).
// Version numbers are reused after undo, so any mutation must drop every cached
// report for that dataset (including "latest"), or Explore shows stale analysis.
const _edaClientCache = new Map<string, { report: EdaReportResponse; ts: number }>();
const _EDA_CLIENT_TTL_MS = 2 * 60 * 1000;

export function invalidateEdaCache(datasetId: string): void {
  for (const key of Array.from(_edaClientCache.keys())) {
    if (key.startsWith(`${datasetId}:`)) _edaClientCache.delete(key);
  }
}

/** Which file insights describe: the one-click cleaned file, or a stored version number. */
export type EdaSource = "cleaned" | number;

function edaSourceQuery(source: EdaSource | null | undefined): string {
  if (source === "cleaned") return "cleaned=true";
  if (typeof source === "number") return `version=${source}`;
  return "";
}

export async function fetchDatasetEda(
  datasetId: string,
  source?: EdaSource | null,
  signal?: AbortSignal
): Promise<EdaReportResponse> {
  const cacheKey = `${datasetId}:${source ?? "latest"}`;
  const hit = _edaClientCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < _EDA_CLIENT_TTL_MS) return hit.report;

  const qs = edaSourceQuery(source);
  const query = qs ? `?${qs}` : "";
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/eda${query}`,
    {
      method: "GET",
      signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    }
  );
  const report = await parseApiResponse<EdaReportResponse>(response, "Failed to load EDA report");
  _edaClientCache.set(cacheKey, { report, ts: Date.now() });
  return report;
}

/** Word (.docx) version of the Explore Insights summary for the chosen file. */
export function getInsightsWordUrl(datasetId: string, source?: EdaSource | null): string {
  const qs = edaSourceQuery(source);
  return `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/eda/report.docx${qs ? `?${qs}` : ""}`;
}

export async function fetchDatasetGroupBy(
  datasetId: string,
  groupBy: string,
  metric: string,
  source?: EdaSource | null,
  signal?: AbortSignal
): Promise<GroupByResult> {
  const params = new URLSearchParams({ group_by: groupBy, metric });
  if (source === "cleaned") params.set("cleaned", "true");
  else if (typeof source === "number") params.set("version", String(source));
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/eda/groupby?${params.toString()}`,
    {
      method: "GET",
      signal,
      headers: { Accept: "application/json" },
    }
  );
  return parseApiResponse<GroupByResult>(response, "Failed to compute GroupBy aggregation");
}

/**
 * Double-check the dashboard. DataPilot re-checks its own numbers, then (if the server has AI
 * review switched on) an AI reads the computed summaries. Rows from the file are never sent.
 */
export async function requestDashboardReview(
  datasetId: string,
  source: EdaSource | null | undefined,
  focus: { metric?: string | null; groupBy?: string | null },
  signal?: AbortSignal
): Promise<DashboardReviewResponse> {
  const params = new URLSearchParams();
  if (source === "cleaned") params.set("cleaned", "true");
  else if (typeof source === "number") params.set("version", String(source));
  const query = params.toString();
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/eda/review${query ? `?${query}` : ""}`,
    {
      method: "POST",
      signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ metric: focus.metric || null, group_by: focus.groupBy || null }),
    }
  );
  return parseApiResponse<DashboardReviewResponse>(response, "Couldn't run the check");
}

// Contracts are scoped per browser workspace until accounts exist: each browser keeps a random
// id and sends it with every contract request, so the server only shows this browser's contracts.
const WORKSPACE_ID_STORAGE_KEY = "datapilot_workspace_id_v1";

function contractWorkspaceHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    let id = window.localStorage.getItem(WORKSPACE_ID_STORAGE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID().replace(/-/g, "")
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(WORKSPACE_ID_STORAGE_KEY, id);
    }
    return { "X-DataPilot-Client": id };
  } catch {
    return {};
  }
}

export async function deleteDataset(datasetId: string): Promise<void> {
  const response = await safeFetch(`${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}`, {
    method: "DELETE",
  });
  invalidateEdaCache(datasetId);
  if (!response.ok && response.status !== 404) {
    await parseApiResponse<unknown>(response, "Failed to delete dataset");
  }
}

export async function listContracts(signal?: AbortSignal): Promise<DataContract[]> {
  const response = await safeFetch(`${API_BASE_URL}/api/contracts`, {
    method: "GET",
    signal,
    headers: { ...contractWorkspaceHeader(), Accept: "application/json" },
  });
  const parsed = await parseApiResponse<{ contracts: DataContract[] }>(
    response,
    "Failed to load saved contracts"
  );
  return parsed.contracts;
}

export async function createContract(payload: DataContractBase): Promise<DataContract> {
  const response = await safeFetch(`${API_BASE_URL}/api/contracts`, {
    method: "POST",
    headers: { ...contractWorkspaceHeader(), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<DataContract>(response, "Failed to create data contract");
}

export async function generateContractFromDataset(
  datasetId: string,
  options?: { name?: string; description?: string; monitored_kpi_columns?: string[]; include_recipe?: boolean }
): Promise<DataContract> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/contracts/from-dataset/${encodeURIComponent(datasetId)}`,
    {
      method: "POST",
      headers: { ...contractWorkspaceHeader(), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(options ?? {}),
    }
  );
  return parseApiResponse<DataContract>(response, "Failed to generate contract from dataset");
}

export async function updateContract(
  contractId: string,
  payload: DataContractBase
): Promise<DataContract> {
  const response = await safeFetch(`${API_BASE_URL}/api/contracts/${encodeURIComponent(contractId)}`, {
    method: "PUT",
    headers: { ...contractWorkspaceHeader(), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<DataContract>(response, "Failed to update data contract");
}

export async function deleteContract(contractId: string): Promise<void> {
  const response = await safeFetch(`${API_BASE_URL}/api/contracts/${encodeURIComponent(contractId)}`, {
    method: "DELETE",
    headers: { ...contractWorkspaceHeader(), Accept: "application/json" },
  });
  await parseApiResponse<{ status: string }>(response, "Failed to delete data contract");
}

export async function exportContractBundle(contractId: string): Promise<ContractExportBundle> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/contracts/${encodeURIComponent(contractId)}/export`,
    {
      method: "GET",
      headers: { ...contractWorkspaceHeader(), Accept: "application/json" },
    }
  );
  return parseApiResponse<ContractExportBundle>(response, "Failed to export data contract");
}

export async function importContractBundle(
  bundleOrContract: ContractExportBundle | DataContractBase
): Promise<DataContract> {
  const response = await safeFetch(`${API_BASE_URL}/api/contracts/import`, {
    method: "POST",
    headers: { ...contractWorkspaceHeader(), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(bundleOrContract),
  });
  return parseApiResponse<DataContract>(response, "Invalid data contract JSON");
}

export async function validateDatasetWithContract(
  contractId: string,
  datasetId: string,
  version?: number | null
): Promise<ContractRunRecord> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/contracts/${encodeURIComponent(contractId)}/validate/${encodeURIComponent(datasetId)}`,
    {
      method: "POST",
      headers: { ...contractWorkspaceHeader(), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(typeof version === "number" ? { version } : {}),
    }
  );
  return parseApiResponse<ContractRunRecord>(response, "Failed to run data quality checks");
}

export async function listContractRuns(
  contractId: string,
  signal?: AbortSignal
): Promise<ContractRunRecord[]> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/contracts/${encodeURIComponent(contractId)}/runs`,
    {
      method: "GET",
      signal,
      headers: { ...contractWorkspaceHeader(), Accept: "application/json" },
    }
  );
  const parsed = await parseApiResponse<{ runs: ContractRunRecord[] }>(
    response,
    "Failed to fetch contract run history"
  );
  return parsed.runs;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function splitFilename(filename: string): { stem: string; ext: string } {
  const dotIndex = filename.lastIndexOf(".");
  if (dotIndex <= 0) {
    return { stem: filename, ext: "" };
  }
  return {
    stem: filename.slice(0, dotIndex),
    ext: filename.slice(dotIndex),
  };
}

/** The signed-in user's plan and limits. */
export async function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  const response = await authedFetch(`${API_BASE_URL}/api/me`, {
    method: "GET",
    signal,
    headers: { Accept: "application/json" },
  });
  return parseApiResponse<MeResponse>(response, "Couldn't load your account");
}

/** Starts a Lemon Squeezy checkout for Pro and returns the URL to send the browser to. */
export async function startCheckout(): Promise<string> {
  const response = await authedFetch(`${API_BASE_URL}/api/billing/checkout`, {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  const data = await parseApiResponse<CheckoutResponse>(response, "Couldn't start the checkout");
  return data.url;
}

/** Turns the dataset's current (cleaned) version into a monthly check and its baseline. */
export async function createMonthlyCheck(
  datasetId: string,
  name: string
): Promise<CreateMonthlyCheckResponse> {
  const response = await safeFetch(`${API_BASE_URL}/api/monthly-checks`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ dataset_id: datasetId, name }),
  });
  return parseApiResponse<CreateMonthlyCheckResponse>(response, "Couldn't save the monthly check");
}

/** Re-applies a check's saved fixes to an uploaded dataset and compares it with last time. */
export async function runMonthlyCheck(
  datasetId: string,
  definition: MonthlyCheckDefinition,
  previous: RunDatasetStatsSnapshot | null,
  previousLabel: string | null,
  signal?: AbortSignal
): Promise<MonthlyCheckReport> {
  const response = await safeFetch(`${API_BASE_URL}/api/monthly-checks/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      dataset_id: datasetId,
      definition,
      previous,
      previous_label: previousLabel,
    }),
    signal,
  });
  return parseApiResponse<MonthlyCheckReport>(response, "Couldn't run the monthly check");
}
