type FileKind = "csv" | "excel" | "pdf" | "sheets" | "file";

const KINDS: Record<FileKind, { label: string; color: string }> = {
  csv: { label: "CSV", color: "#1f8f4e" },
  excel: { label: "XLS", color: "#107c41" },
  pdf: { label: "PDF", color: "#d93025" },
  sheets: { label: "", color: "#0f9d58" },
  file: { label: "", color: "#6e6e73" },
};

/** Works out the kind of file from its name, e.g. "sales.xlsx" → "excel". */
export function fileKindFromName(name: string | null | undefined): FileKind {
  const ext = name?.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "csv" || ext === "tsv" || ext === "txt") return "csv";
  if (ext === "xlsx" || ext === "xls" || ext === "xlsm") return "excel";
  if (ext === "pdf") return "pdf";
  if (name && /google sheet/i.test(name)) return "sheets";
  return "file";
}

interface FileTypeIconProps {
  /** A file name to read the kind from, or the kind itself. */
  name?: string | null;
  kind?: FileKind;
  className?: string;
}

/** A document with a coloured tag saying what kind of file it is. */
export function FileTypeIcon({ name, kind, className = "size-6" }: FileTypeIconProps) {
  const resolved = kind ?? fileKindFromName(name);
  const { label, color } = KINDS[resolved];
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      {/* Page with a folded corner */}
      <path d="M6 2h8.5L20 7.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="var(--bg-surface, #fff)" />
      <path
        d="M6 2h8.5L20 7.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"
        fill="none"
        stroke={color}
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      <path d="M14.5 2v4a1.5 1.5 0 0 0 1.5 1.5h4" fill="none" stroke={color} strokeOpacity="0.55" strokeWidth="1.2" />
      {resolved === "sheets" ? (
        <g fill="none" stroke={color} strokeWidth="1.3">
          <rect x="7.5" y="11" width="9" height="7.5" rx="0.6" fill={color} fillOpacity="0.12" />
          <path d="M7.5 13.6h9M7.5 16h9M11 11v7.5" />
        </g>
      ) : label ? (
        <>
          <rect x="1.5" y="12" width="15" height="7.5" rx="1.6" fill={color} />
          <text
            x="9"
            y="17.6"
            textAnchor="middle"
            fontSize="5.4"
            fontWeight="700"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fill="#fff"
            letterSpacing="0.2"
          >
            {label}
          </text>
        </>
      ) : (
        <path d="M8 12h8M8 15h8M8 18h5" stroke={color} strokeWidth="1.3" strokeLinecap="round" />
      )}
    </svg>
  );
}
