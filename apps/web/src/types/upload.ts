export type CellValue = string | number | boolean | null;

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  /** Free plan limit. */
  max_upload_mb: number;
  pro_max_upload_mb?: number;
  auth_enabled?: boolean;
  billing_enabled?: boolean;
}

export interface UploadPreviewResponse {
  dataset_id?: string | null;
  filename: string;
  file_size_bytes: number;
  row_count: number;
  column_count: number;
  columns: string[];
  preview_rows: Record<string, CellValue>[];
  /** Worksheet the data came from, for Excel uploads. */
  sheet_name?: string | null;
}

export interface ExcelSheetInfo {
  name: string;
  row_count_estimate: number;
  column_count_estimate: number;
}

export interface ExcelSheetListResponse {
  sheets: ExcelSheetInfo[];
  default_sheet: string;
}

export interface PdfUploadResponse {
  source_type: "pdf";
  dataset_id: string | null;
  filename: string;
  file_size_bytes: number;
  page_count: number;
  table_count: number;
  has_tables: boolean;
  is_scanned: boolean;
  word_count: number;
  extracted_text_preview: string;
  row_count: number;
  column_count: number;
  columns: string[];
  preview_rows: Record<string, CellValue>[];
}

export interface RecentAnalysisRecord extends UploadPreviewResponse {
  id: string;
  uploaded_at: string;
  /** The Google Sheets link it was imported from, if any. */
  source_url?: string | null;
}
