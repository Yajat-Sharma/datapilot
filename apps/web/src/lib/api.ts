import type { EdaReportResponse, GroupByResult } from "@/types/eda";
import type {
  CleaningOperation,
  CleaningResponse,
  DatasetProfileReport,
  DatasetStateResponse,
} from "@/types/quality";
import type { HealthResponse, PdfUploadResponse, UploadPreviewResponse } from "@/types/upload";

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

async function safeFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      `Could not reach the DataPilot API at ${API_BASE_URL}. Make sure the FastAPI server is running.`,
      0
    );
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await safeFetch(`${API_BASE_URL}/health`, {
    method: "GET",
    signal,
    headers: { Accept: "application/json" },
  });
  return parseApiResponse<HealthResponse>(response, "Backend health check failed");
}

export async function uploadCsvFile(file: File): Promise<UploadPreviewResponse> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await safeFetch(`${API_BASE_URL}/api/upload`, {
    method: "POST",
    body: formData,
  });

  return parseApiResponse<UploadPreviewResponse>(response, "Upload failed");
}

export async function uploadPdfFile(file: File): Promise<PdfUploadResponse> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await safeFetch(`${API_BASE_URL}/api/upload/pdf`, {
    method: "POST",
    body: formData,
  });

  return parseApiResponse<PdfUploadResponse>(response, "PDF extraction failed");
}

export function getExportCsvUrl(datasetId: string, version?: number | null): string {
  const query = typeof version === "number" ? `?version=${version}` : "";
  return `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/export${query}`;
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
  return parseApiResponse<CleaningResponse>(response, "Failed to apply cleaning changes");
}

export async function undoCleaning(datasetId: string): Promise<CleaningResponse> {
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/undo`,
    {
      method: "POST",
      headers: { Accept: "application/json" },
    }
  );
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
  return parseApiResponse<CleaningResponse>(response, "Failed to reset dataset");
}

export async function fetchDatasetEda(
  datasetId: string,
  version?: number | null,
  signal?: AbortSignal
): Promise<EdaReportResponse> {
  const query = typeof version === "number" ? `?version=${version}` : "";
  const response = await safeFetch(
    `${API_BASE_URL}/api/datasets/${encodeURIComponent(datasetId)}/eda${query}`,
    {
      method: "GET",
      signal,
      headers: { Accept: "application/json" },
    }
  );
  return parseApiResponse<EdaReportResponse>(response, "Failed to load EDA report");
}

export async function fetchDatasetGroupBy(
  datasetId: string,
  groupBy: string,
  metric: string,
  version?: number | null,
  signal?: AbortSignal
): Promise<GroupByResult> {
  const params = new URLSearchParams({ group_by: groupBy, metric });
  if (typeof version === "number") {
    params.set("version", String(version));
  }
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
