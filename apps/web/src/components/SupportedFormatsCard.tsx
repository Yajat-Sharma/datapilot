import { CheckCircle2, FileCode2, ShieldCheck } from "lucide-react";

interface SupportedFormatsCardProps {
  maxUploadMb: number;
}

export function SupportedFormatsCard({ maxUploadMb }: SupportedFormatsCardProps) {
  return (
    <section
      id="formats-section"
      aria-labelledby="formats-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#1d1d1f]"
        >
          <FileCode2 className="size-4" />
        </span>
        <h2 id="formats-heading" className="text-base font-semibold tracking-tight text-[#1d1d1f]">
          Supported File Format
        </h2>
      </div>

      <p className="mt-2.5 text-sm leading-relaxed text-[#6e6e73]">
        Phase 1 focuses on clean, reliable CSV ingestion before automated cleaning and profiling.
      </p>

      <dl className="mt-5 space-y-3 text-sm">
        <div className="flex items-start justify-between gap-4 border-b border-black/6 pb-3">
          <dt className="text-[#6e6e73]">File extension</dt>
          <dd className="font-mono text-xs font-medium text-[#1d1d1f]">.csv (comma-separated)</dd>
        </div>
        <div className="flex items-start justify-between gap-4 border-b border-black/6 pb-3">
          <dt className="text-[#6e6e73]">Text encodings</dt>
          <dd className="text-right font-medium text-[#1d1d1f]">UTF-8, UTF-8 BOM, CP1252</dd>
        </div>
        <div className="flex items-start justify-between gap-4 border-b border-black/6 pb-3">
          <dt className="text-[#6e6e73]">Maximum size</dt>
          <dd className="font-medium tabular-nums text-[#1d1d1f]">{maxUploadMb} MB</dd>
        </div>
        <div className="flex items-start justify-between gap-4">
          <dt className="text-[#6e6e73]">Preview window</dt>
          <dd className="font-medium text-[#1d1d1f]">First 10 rows</dd>
        </div>
      </dl>

      <div className="mt-5 space-y-2 rounded-2xl bg-[#f5f5f7] p-4 text-xs text-[#6e6e73]">
        <div className="flex items-center gap-2 font-medium text-[#1d1d1f]">
          <ShieldCheck className="size-4 text-[#0071e3]" aria-hidden="true" />
          <span>Built-in validation &amp; temporary cleanup</span>
        </div>
        <ul className="space-y-1.5 pl-6">
          <li className="flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>Rejects binary, empty, and malformed quote/row files</span>
          </li>
          <li className="flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>Deletes temporary upload directories immediately after parsing</span>
          </li>
        </ul>
      </div>
    </section>
  );
}
