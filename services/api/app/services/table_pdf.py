"""Write a DataFrame as a plain, printable PDF table without third-party libraries.

Used when the upload was a PDF, so the cleaned file goes back in the same format. Pages are A4
landscape in a bundled monospaced Unicode font (see ``pdf_font``), so ₹, Cyrillic, Arabic and,
when the CJK fallback font is bundled, Chinese/Japanese/Korean print as themselves. Long cells
wrap onto more lines instead of being cut. Tables too wide for one page continue on later pages
in column groups, each repeating the first column so rows stay identifiable. Every group is
stretched to the full page width.
"""

import hashlib
import math
import unicodedata
import zlib
from dataclasses import dataclass, field

import pandas as pd

from app.services.pdf_font import TrueTypeFont, prepare_line, table_fonts

PAGE_W, PAGE_H = 842.0, 595.0  # A4 landscape, in points
MARGIN = 36.0
FONT_SIZE = 7.0
TITLE_SIZE = FONT_SIZE + 2
LINE_H = FONT_SIZE * 1.4
CHAR_W = FONT_SIZE * 0.602  # advance of one character of the monospaced font
MAX_CELL_CHARS = 28  # widest a column counts as when choosing which columns share a page
MIN_CELL_CHARS = 4
GAP = 2  # character widths between columns
WIDTH_SAMPLE_ROWS = 2000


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


@dataclass
class _FontUse:
    """One bundled font and the glyphs this document draws with it."""

    font: TrueTypeFont
    resource: str
    used: dict[int, str] = field(default_factory=dict)  # glyph id -> character it shows


class _Typesetter:
    """Maps characters to glyphs across the main and fallback fonts, and measures text."""

    def __init__(self) -> None:
        self.fonts = [_FontUse(font, f"/F{i + 1}") for i, font in enumerate(table_fonts())]
        self._cache: dict[str, tuple[int, int]] = {}

    def glyph(self, ch: str) -> tuple[int, int]:
        """(font index, glyph id) for a character; the main font's empty box if no font has it."""
        found = self._cache.get(ch)
        if found is None:
            code = ord(ch)
            found = (0, 0)
            for index, use in enumerate(self.fonts):
                gid = use.font.cmap.get(code)
                if gid:
                    found = (index, gid)
                    break
            self._cache[ch] = found
        return found

    def width(self, text: str, size: float = FONT_SIZE) -> float:
        total = 0.0
        for ch in text:
            index, gid = self.glyph(ch)
            total += self.fonts[index].font.scaled_advance(gid)
        return total * size / 1000.0

    def show(self, text: str, size: float) -> bytes:
        """Text operators that draw an already shaped, visually ordered line."""
        ops: list[bytes] = []
        run_font: int | None = None
        run: list[str] = []

        def flush() -> None:
            if run_font is not None and run:
                ops.append(f"{self.fonts[run_font].resource} {size:g} Tf <{''.join(run)}> Tj".encode())

        for ch in text:
            index, gid = self.glyph(ch)
            # A character no font has prints as an empty box and copies out as U+FFFD.
            self.fonts[index].used.setdefault(gid, ch if gid else "\ufffd")
            if index != run_font:
                flush()
                run_font, run = index, []
            run.append(f"{gid:04X}")
        flush()
        return b" ".join(ops)


def _wrap(text: str, max_width: float, typesetter: _Typesetter) -> list[str]:
    """Break text into lines no wider than `max_width`, at spaces where possible."""
    if typesetter.width(text) <= max_width:
        return [text]
    lines: list[str] = []
    current = ""
    for word in text.split(" "):
        candidate = f"{current} {word}" if current else word
        if typesetter.width(candidate) <= max_width:
            current = candidate
            continue
        if current:
            lines.append(current)
        current = ""
        # A word wider than the column is broken between characters.
        for ch in word:
            if current and typesetter.width(current + ch) > max_width:
                lines.append(current)
                current = ""
            current += ch
    if current:
        lines.append(current)
    return lines or [""]


def _column_groups(widths: list[float], max_width: float) -> list[list[int]]:
    """Split column indexes into groups that fit the page width, repeating column 0 in each."""
    gap = GAP * CHAR_W
    groups: list[list[int]] = []
    current = [0]
    used = widths[0]
    for idx in range(1, len(widths)):
        need = gap + widths[idx]
        if used + need > max_width and len(current) > 1:
            groups.append(current)
            current, used = [0], widths[0]
        current.append(idx)
        used += need
    groups.append(current)
    return groups


def _fill_width(widths: list[float], natural: list[float], max_width: float) -> list[float]:
    """Widen one group's columns to span the page.

    Columns whose text would wrap get the spare width first, shared evenly and only up to what
    their text needs. What is left is spread in proportion to the column widths.
    """
    out = list(widths)
    spare = max_width - sum(out) - GAP * CHAR_W * (len(out) - 1)
    wrapped = sorted((i for i in range(len(out)) if natural[i] > out[i]), key=lambda i: natural[i] - out[i])
    for done, i in enumerate(wrapped):
        if spare <= 0:
            break
        extra = min(natural[i] - out[i], spare / (len(wrapped) - done))
        out[i] += extra
        spare -= extra
    if spare > 0:
        scale = 1 + spare / sum(out)
        out = [w * scale for w in out]
    return out


@dataclass
class _Line:
    """One printed line: (x, text) pieces, its style, and whether a row ends under it."""

    pieces: list[tuple[float, str]]
    size: float = FONT_SIZE
    bold: bool = False
    rule_to: float | None = None  # right end of the line ruled under a row's last line


def _row_lines(cells: list[list[str]], xs: list[float], right: float, bold: bool = False) -> list[_Line]:
    height = max((len(c) for c in cells), default=1)
    lines = [
        _Line([(x, c[i]) for x, c in zip(xs, cells) if i < len(c) and c[i]], bold=bold)
        for i in range(height)
    ]
    lines[-1].rule_to = right
    return lines


def _paginate(blocks: list[list[_Line]], capacity: int) -> list[list[_Line]]:
    """Fill pages with whole rows; a row taller than a page continues on the next."""
    pages: list[list[_Line]] = [[]]
    for block in blocks:
        room = capacity - len(pages[-1])
        if len(block) > room and pages[-1] and len(block) <= capacity:
            pages.append([])
        for line in block:
            if len(pages[-1]) >= capacity:
                pages.append([])
            pages[-1].append(line)
    return pages


def dataframe_to_pdf(df: pd.DataFrame, title: str) -> bytes:
    typesetter = _Typesetter()
    headers = [_cell_text(c) for c in df.columns]
    rows = [[_cell_text(v) for v in row] for row in df.itertuples(index=False, name=None)]

    min_w, max_w = MIN_CELL_CHARS * CHAR_W, MAX_CELL_CHARS * CHAR_W
    natural, widths = [], []
    for i, header in enumerate(headers):
        longest = max([typesetter.width(header), *(typesetter.width(r[i]) for r in rows[:WIDTH_SAMPLE_ROWS])])
        natural.append(longest)
        widths.append(max(min_w, min(max_w, longest)))

    usable_w = PAGE_W - 2 * MARGIN
    groups = _column_groups(widths, usable_w) if headers else [[]]
    if not headers:
        rows = []
    body_capacity = int((PAGE_H - 2 * MARGIN - 2 * LINE_H) / LINE_H) - 2

    pages: list[list[_Line]] = []
    for g_index, cols in enumerate(groups):
        fitted = _fill_width([widths[c] for c in cols], [natural[c] for c in cols], usable_w) if cols else []
        xs, x = [], MARGIN
        for width in fitted:
            xs.append(x)
            x += width + GAP * CHAR_W
        part = f"  (columns {g_index + 1} of {len(groups)})" if len(groups) > 1 else ""
        title_line = _Line([(MARGIN, f"{title}{part}")], size=TITLE_SIZE, bold=True)
        right = x - GAP * CHAR_W
        header = _row_lines([_wrap(headers[c], w, typesetter) for c, w in zip(cols, fitted)], xs, right, bold=True)
        blocks = [_row_lines([_wrap(r[c], w, typesetter) for c, w in zip(cols, fitted)], xs, right) for r in rows]
        capacity = max(body_capacity - len(header), 1)
        for chunk in _paginate(blocks, capacity) if blocks else [[]]:
            pages.append([title_line, _Line([]), *header, *chunk])

    return _write_pdf(pages, typesetter)


def _page_stream(lines: list[_Line], number: int, total: int, typesetter: _Typesetter) -> bytes:
    ops: list[bytes] = [b"0 g"]
    rules: list[tuple[float, float]] = []
    y = PAGE_H - MARGIN
    for line in lines:
        for x, text in line.pieces:
            # Faux bold: fill and outline each glyph, so one font file covers both weights.
            style = b"2 Tr 0.25 w" if line.bold else b"0 Tr"
            ops.append(b"BT " + style + f" {x:.2f} {y:.2f} Td ".encode() + typesetter.show(prepare_line(text), line.size) + b" ET")
        if line.rule_to is not None:
            rules.append((y - LINE_H * 0.3, line.rule_to))
        y -= LINE_H
    if rules:
        ops.append(b"0.8 G 0.3 w")
        ops.extend(f"{MARGIN:.2f} {ry:.2f} m {rx:.2f} {ry:.2f} l S".encode() for ry, rx in rules)
    footer = f"Page {number} of {total}"
    fx = PAGE_W - MARGIN - typesetter.width(footer)
    ops.append(b"BT 0 Tr " + f"{fx:.2f} {MARGIN / 2:.2f} Td ".encode() + typesetter.show(footer, FONT_SIZE) + b" ET")
    return b"\n".join(ops)


def _to_unicode_cmap(used: dict[int, str]) -> bytes:
    """Map glyph ids back to text, so copying from or searching the PDF gives real characters."""
    entries = []
    for gid, ch in sorted(used.items()):
        # Arabic presentation forms copy out as the letters they show.
        text = unicodedata.normalize("NFKC", ch) if 0xFB50 <= ord(ch) <= 0xFEFF else ch
        entries.append(f"<{gid:04X}> <{text.encode('utf-16-be').hex().upper()}>")
    chunks = [entries[i : i + 100] for i in range(0, len(entries), 100)]
    body = "\n".join(f"{len(chunk)} beginbfchar\n" + "\n".join(chunk) + "\nendbfchar" for chunk in chunks)
    return (
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
        "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n"
        "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
        f"{body}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend"
    ).encode()


def _write_pdf(pages: list[list[_Line]], typesetter: _Typesetter) -> bytes:
    objects: list[bytes] = []

    def add(obj: bytes) -> int:
        objects.append(obj)
        return len(objects)

    def stream(data: bytes, extra: str = "") -> bytes:
        packed = zlib.compress(data)
        return f"<< /Length {len(packed)} /Filter /FlateDecode{extra} >>\nstream\n".encode() + packed + b"\nendstream"

    pages_id = add(b"")  # placeholder, filled once page ids are known
    content_ids = [
        add(stream(_page_stream(lines, n, len(pages), typesetter))) for n, lines in enumerate(pages, start=1)
    ]

    font_refs = []
    for use in typesetter.fonts:
        if not use.used:
            continue
        font = use.font
        gids = sorted(use.used)
        tag = "".join(chr(65 + b % 26) for b in hashlib.sha1(repr(gids).encode()).digest()[:6])
        base = f"{tag}+{font.name}"
        sub = font.subset(gids)
        file_id = add(stream(sub, f" /Length1 {len(sub)}"))
        scale = 1000.0 / font.units_per_em
        bbox = " ".join(str(round(v * scale)) for v in font.bbox)
        descriptor_id = add(
            f"<< /Type /FontDescriptor /FontName /{base} /Flags 4 /FontBBox [{bbox}] /ItalicAngle 0 "
            f"/Ascent {round(font.ascent * scale)} /Descent {round(font.descent * scale)} "
            f"/CapHeight {round(font.cap_height * scale)} /StemV 80 /FontFile2 {file_id} 0 R >>".encode()
        )
        widths = " ".join(f"{gid} [{round(font.scaled_advance(gid))}]" for gid in gids)
        cid_id = add(
            f"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{base} "
            f"/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
            f"/FontDescriptor {descriptor_id} 0 R /W [{widths}] /CIDToGIDMap /Identity >>".encode()
        )
        cmap_id = add(stream(_to_unicode_cmap(use.used)))
        font_id = add(
            f"<< /Type /Font /Subtype /Type0 /BaseFont /{base} /Encoding /Identity-H "
            f"/DescendantFonts [{cid_id} 0 R] /ToUnicode {cmap_id} 0 R >>".encode()
        )
        font_refs.append(f"{use.resource} {font_id} 0 R")

    resources = f"/Resources << /Font << {' '.join(font_refs)} >> >>"
    page_ids = [
        add(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {PAGE_W} {PAGE_H}] "
            f"{resources} /Contents {content_id} 0 R >>".encode()
        )
        for content_id in content_ids
    ]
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
