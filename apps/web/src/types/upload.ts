export type CellValue = string | number | boolean | null;

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  max_upload_mb: number;
}

export interface UploadPreviewResponse {
  dataset_id?: string | null;
  filename: string;
  file_size_bytes: number;
  row_count: number;
  column_count: number;
  columns: string[];
  preview_rows: Record<string, CellValue>[];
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
}
