export async function readCsvSliceText(file: File): Promise<string> {
  const chunk = file.slice(0, 32768);
  if (typeof chunk.text === "function") {
    return chunk.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(chunk);
  });
}

const CSV_DELIMITER_CANDIDATES = [",", ";", "\t", "|"] as const;

/** Find the first table row even when a report title appears above the header. */
function detectCsvDelimiter(text: string): string {
  let best = ",";
  let bestScore: [number, number] = [0, 0];
  for (const candidate of CSV_DELIMITER_CANDIDATES) {
    const rows = splitCsvRows(text, candidate, 50);
    const headerIndex = rows.findIndex((row) => row.length >= 2);
    if (headerIndex < 0) continue;
    const width = rows[headerIndex].length;
    const tableRows = rows.slice(headerIndex);
    // Count skipped lines too: in "Item;Price" / "Chair;12,50" the comma would otherwise tie.
    const consistency = tableRows.filter((r) => r.length === width).length / rows.length;
    if (consistency > bestScore[0] || (consistency === bestScore[0] && width > bestScore[1])) {
      best = candidate;
      bestScore = [consistency, width];
    }
  }
  return best;
}

export function parseCsvPreviewRows(text: string, maxRows = 7): string[][] {
  const rows = splitCsvRows(text, detectCsvDelimiter(text), maxRows + 20);
  const headerIndex = rows.findIndex((row) => row.length >= 2);
  return (headerIndex >= 0 ? rows.slice(headerIndex) : rows).slice(0, maxRows);
}

function splitCsvRows(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  for (const { cells } of csvRecords(text, delimiter)) {
    rows.push(cells);
    if (rows.length >= maxRows) break;
  }
  return rows;
}

// Keep record offsets so a reviewed copy preserves the untouched bytes, including
// quoted newlines, leading zeros, delimiters and Windows-1252 characters.
function* csvRecords(text: string, delimiter: string) {
  let start = 0;
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      if (row.some((v) => v.length > 0)) yield { cells: row, start, end: i + 1 };
      start = i + 1;
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.length > 0)) yield { cells: row, start, end: text.length };
  }
}


const summary = /^(?:grand\s*total|sub[\s-]*total|totals?|sum|summe|gesamt(?:summe)?|insgesamt|(?:statement\s+)?summary|opening balance)\s*:?$/i;

export function summaryLabel(cells: unknown[]) {
  return cells.find((v): v is string => typeof v === "string" && summary.test(v.trim()));
}

type Candidate = { warning?: string; start: number; end: number; label: string; values: string; row: number };

export interface ImportCheck {
  file: File;
  header: string[];
  headerStart: number;
  rows: number;
  candidates: Candidate[];
}

async function bytesOf(file: File) {
  if (file.arrayBuffer) return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

// Advisory check only. Compare an explicit two-decimal footer against
// unambiguous amounts in that column. Never convert the uploaded cells.
function cents(value: string, comma: boolean) {
  const normalized = comma ? value.replace(/\./g, "").replace(",", ".") : value.replace(/,/g, "");
  if (!/^-?\d{1,12}\.\d{2}$/.test(normalized)) return null;
  return Number(normalized.replace(".", ""));
}

function footerWarning(text: string, delimiter: string, check: ImportCheck) {
  const footer = check.candidates.at(-1);
  if (!footer || footer.row !== check.rows || check.candidates.length !== 1) return;
  const last = splitCsvRows(text.slice(footer.start), delimiter, 1)[0];
  for (const [i, value] of last.entries()) {
    if (!/^-?[\d.,]+[.,]\d{2}$/.test(value)) continue;
    const comma = value.at(-3) === ",";
    const stated = cents(value, comma);
    if (stated === null) continue;
    let sum = 0;
    let index = 0;
    for (const { cells } of csvRecords(text.slice(check.headerStart, footer.start), delimiter)) {
      if (!index++) continue;
      const amount = cents(cells[i] ?? "", comma);
      if (amount === null || !Number.isSafeInteger(sum + amount)) {
        sum = NaN;
        break;
      }
      sum += amount;
    }
    if (Number.isFinite(sum) && sum !== stated && index > 1) {
      const total = (sum / 100).toLocaleString(comma ? "de-DE" : "en-US", { minimumFractionDigits: 2 });
      footer.warning = check.header[i] + " adds up to " + total + ". The source total is " + value + ". Check the original.";
      return;
    }
  }
}

export async function inspectCsv(file: File): Promise<ImportCheck> {
  const bytes = new Uint8Array(await bytesOf(file));
  // One code unit per byte for slicing. Only decode the text displayed to the user.
  const binary = new TextDecoder("windows-1252").decode(bytes);
  const delimiter = detectCsvDelimiter(binary.slice(0, 32768));
  const check: ImportCheck = { file, header: [], headerStart: 0, rows: 0, candidates: [] };
  const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? 3 : 0;
  for (const { cells, start, end } of csvRecords(binary.slice(bom), delimiter)) {
    if (!check.header.length) {
      if (cells.length < 2) continue;
      check.headerStart = start ? start + bom : 0;
      const headerBytes = bytes.subarray(start + bom, end + bom);
      const decoded = new TextDecoder().decode(headerBytes);
      check.header = splitCsvRows(decoded.includes("�") ? binary.slice(start + bom, end + bom) : decoded, delimiter, 1)[0];
      continue;
    }
    check.rows++;
    const label = summaryLabel(cells);
    if (label) {
      const values = cells.filter((v) => v && v !== label && /\d/.test(v)).slice(0, 4).join(" · ");
      check.candidates.push({ start: start + bom, end: end + bom, row: check.rows, label, values });
    }
  }
  footerWarning(binary, delimiter, check);
  return check;
}

export function reviewedFile(check: ImportCheck, excluded: Set<number>) {
  const parts: Blob[] = [];
  let start = check.headerStart;
  for (const row of check.candidates) {
    if (!excluded.has(row.row)) continue;
    parts.push(check.file.slice(start, row.start));
    start = row.end;
  }
  parts.push(check.file.slice(start));
  return new File(parts, check.file.name, { type: "text/csv" });
}

export function sampleSurvey() {
  const rows = Array.from({ length: 47 }, (_, i) => [
    "R" + (i + 1).toString().padStart(3, "0"),
    ["Design", "Science", "Arts", "Business"][i % 4] + (i % 7 === 0 ? " " : ""),
    i % 13 === 0 ? "" : 1 + (i * 3) % 5,
    1 + (i * 7) % 5,
  ].join(","));
  return new File([["Response,Department,Facilities rating (1-5),Teaching rating (1-5)", ...rows, rows[4]].join("\n")],
    "sample-campus-survey.csv", { type: "text/csv" });
}
