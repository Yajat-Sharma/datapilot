"""Write a DataFrame as a plain, printable PDF table without third-party libraries.

Used when the upload was a PDF, so the cleaned file goes back in the same format. Pages are A4
landscape in a monospaced font; tables too wide for one page continue on later pages in column
groups, each repeating the first column so rows stay identifiable.
"""

import math
import zlib

import pandas as pd

PAGE_W, PAGE_H = 842.0, 595.0  # A4 landscape, in points
MARGIN = 36.0
FONT_SIZE = 7.0
LINE_H = FONT_SIZE * 1.4
CHAR_W = FONT_SIZE * 0.6  # Courier advance width
MAX_CELL_CHARS = 28
MIN_CELL_CHARS = 4
GAP = 2  # spaces between columns


def _cell_text(value: object) -> str:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return ""
    try:
        if pd.isna(value):  # type: ignore[arg-type]
            return ""
    except (TypeError, ValueError):
        pass
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return " ".join(str(value).split())


def _fit(text: str, width: int) -> str:
    return text if len(text) <= width else text[: max(width - 1, 1)] + "~"


def _pdf_string(text: str) -> bytes:
    raw = text.encode("cp1252", errors="replace")
    return b"(" + raw.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)") + b")"


def _column_groups(widths: list[int], max_chars: int) -> list[list[int]]:
    """Split column indexes into groups that fit the page width, repeating column 0 in each."""
    groups: list[list[int]] = []
    current = [0]
    used = widths[0]
    for idx in range(1, len(widths)):
        need = GAP + widths[idx]
        if used + need > max_chars and len(current) > 1:
            groups.append(current)
            current, used = [0], widths[0]
        current.append(idx)
        used += need
    groups.append(current)
    return groups


def dataframe_to_pdf(df: pd.DataFrame, title: str) -> bytes:
    headers = [str(c) for c in df.columns]
    rows = [[_cell_text(v) for v in row] for row in df.itertuples(index=False, name=None)]

    widths = []
    for i, header in enumerate(headers):
        longest = max([len(header), *(len(r[i]) for r in rows[:2000])] or [MIN_CELL_CHARS])
        widths.append(max(MIN_CELL_CHARS, min(MAX_CELL_CHARS, longest)))

    max_chars = int((PAGE_W - 2 * MARGIN) / CHAR_W)
    groups = _column_groups(widths, max_chars) if headers else [[]]
    lines_per_page = int((PAGE_H - 2 * MARGIN - 3 * LINE_H) / LINE_H) - 2

    def render(cols: list[int], values: list[str]) -> str:
        return (" " * GAP).join(_fit(values[c], widths[c]).ljust(widths[c]) for c in cols).rstrip()

    pages: list[list[str]] = []
    for g_index, cols in enumerate(groups):
        header_line = render(cols, headers)
        rule = "-" * min(len(header_line), max_chars)
        part = f"  (columns {g_index + 1} of {len(groups)})" if len(groups) > 1 else ""
        chunks = [rows[i : i + lines_per_page] for i in range(0, len(rows), lines_per_page)] or [[]]
        for chunk in chunks:
            pages.append([f"{title}{part}", "", header_line, rule, *(render(cols, r) for r in chunk)])

    objects: list[bytes] = []

    def add(obj: bytes) -> int:
        objects.append(obj)
        return len(objects)

    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
    bold_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>")
    pages_id = add(b"")  # placeholder, filled once page ids are known
    page_ids: list[int] = []

    for number, lines in enumerate(pages, start=1):
        ops = [b"BT", f"{MARGIN} {PAGE_H - MARGIN} Td {LINE_H} TL".encode()]
        for i, line in enumerate(lines):
            font = b"/F2" if i in (0, 2) else b"/F1"
            size = FONT_SIZE + 2 if i == 0 else FONT_SIZE
            ops.append(font + f" {size} Tf".encode())
            ops.append(_pdf_string(line) + b" Tj T*")
        ops.append(b"ET")
        footer = f"Page {number} of {len(pages)}"
        ops.append(f"BT /F1 {FONT_SIZE} Tf {PAGE_W - MARGIN - len(footer) * CHAR_W} {MARGIN / 2} Td".encode())
        ops.append(_pdf_string(footer) + b" Tj ET")
        stream = zlib.compress(b"\n".join(ops))
        content_id = add(
            f"<< /Length {len(stream)} /Filter /FlateDecode >>\nstream\n".encode() + stream + b"\nendstream"
        )
        page_ids.append(
            add(
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {PAGE_W} {PAGE_H}] "
                f"/Resources << /Font << /F1 {font_id} 0 R /F2 {bold_id} 0 R >> >> "
                f"/Contents {content_id} 0 R >>".encode()
            )
        )

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode()
    catalog_id = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode())

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref_at = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_at}\n%%EOF\n".encode()
    return bytes(out)
