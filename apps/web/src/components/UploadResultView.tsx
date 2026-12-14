import Link from "next/link";
import { ArrowRight, Columns3, HardDrive, Rows3 } from "lucide-react";
import { formatBytes, splitFilename } from "@/lib/api";
import type { CellValue, UploadPreviewResponse } from "@/types/upload";
import { FileTypeIcon } from "@/components/FileTypeIcon";

interface UploadResultViewProps {
  result: UploadPreviewResponse;
}

/** What kind of file the dataset came from, for the badge (not every upload is a CSV). */
function sourceLabel(result: UploadPreviewResponse): string {
  const ext = result.filename.toLowerCase().split(".").pop();
  if (ext === "xlsx" || ext === "xlsm") {
    return result.sheet_name ? `Excel · ${result.sheet_name}` : "Excel workbook";
  }
  if (ext === "pdf") return "PDF table";
  return "Valid CSV";
}

function renderCellValue(value: CellValue) {
  if (value === null || value === undefined || value === "") {
    return <span className="italic text-[#86868b]">null</span>;
  }
  if (typeof value === "boolean") {
    return <span className="font-mono text-xs">{value ? "true" : "false"}</span>;
  }
  return String(value);
}

export function UploadResultView({ result }: UploadResultViewProps) {
  const { stem, ext } = splitFilename(result.filename);

  return (
    <section
      aria-labelledby="result-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/6 pb-5">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-[#0071e3]">
            Dataset Inspected
          </p>
          <h2
            id="result-heading"
            className="mt-1 flex items-center gap-2 text-xl font-semibold tracking-tight text-[#1d1d1f]"
          >
            <FileTypeIcon name={`${stem}${ext}`} className="size-6 shrink-0" />
            <span className="filename">
              <span>{stem}</span>
              {ext}
            </span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
            {sourceLabel(result)}
          </span>
          {result.dataset_id && (
            <>
              <Link
                href={`/quality?datasetId=${encodeURIComponent(result.dataset_id)}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-4 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#0077ed]"
              >
                <span>Inspect Data Quality &amp; Clean</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
              <Link
                href={`/eda?datasetId=${encodeURIComponent(result.dataset_id)}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 py-1.5 text-xs font-medium text-[#1d1d1f] shadow-2xs transition hover:border-[#0071e3] hover:text-[#0071e3]"
              >
                <span>Explore EDA</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
      </div>

      {result.notes && result.notes.length > 0 && (
        <ul className="mt-4 space-y-1 rounded-2xl bg-[#f5f5f7] px-4 py-3 text-xs text-[#6e6e73]">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {/* Summary Metrics */}
      <dl className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Rows3 className="size-3.5" aria-hidden="true" />
            <span>Total Rows</span>
          </dt>
          <dd className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
            {result.row_count.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <Columns3 className="size-3.5" aria-hidden="true" />
            <span>Total Columns</span>
          </dt>
          <dd className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
            {result.column_count.toLocaleString()}
          </dd>
        </div>

        <div className="rounded-2xl bg-[#f5f5f7] p-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-[#6e6e73]">
            <HardDrive className="size-3.5" aria-hidden="true" />
            <span>File Size</span>
          </dt>
          <dd className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-[#1d1d1f]">
            {formatBytes(result.file_size_bytes)}
          </dd>
        </div>
      </dl>

      {/* Column Names */}
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-[#1d1d1f]">
          Column Names ({result.columns.length})
        </h3>
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {result.columns.map((column, index) => (
            <li
              key={`${index}-${column}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/8 bg-[#fbfbfd] px-3 py-1 text-xs font-medium text-[#1d1d1f]"
            >
              <span className="font-mono text-[11px] text-[#86868b]">{index + 1}</span>
              <span className="font-mono">{column}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* 10-Row Preview Table */}
      <div className="mt-7">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="preview-table-title" className="text-sm font-semibold text-[#1d1d1f]">
            Preview of First {Math.min(10, result.preview_rows.length)} Rows
          </h3>
          <p className="text-xs text-[#6e6e73]">
            Showing {result.preview_rows.length} of {result.row_count.toLocaleString()} rows
          </p>
        </div>

        {result.preview_rows.length === 0 ? (
          <div className="rounded-2xl border border-black/8 bg-[#fbfbfd] p-6 text-center text-sm text-[#6e6e73]">
            Header row validated cleanly, but this CSV file contains 0 data rows.
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="preview-table-caption"
            className="table-wrapper"
          >
            <table className="csv-preview-table">
              <caption id="preview-table-caption" className="visually-hidden">
                Preview of the first {result.preview_rows.length} rows from {result.filename}
              </caption>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {result.columns.map((col) => (
                    <th key={col} scope="col">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.preview_rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    <th scope="row">Row {rowIndex + 1}</th>
                    {result.columns.map((col) => (
                      <td key={col} data-label={col}>
                        {renderCellValue(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
