"""Embed TrueType fonts in a PDF so any script prints as itself, not as "?".

A small reader for the TrueType tables a PDF needs (cmap, hmtx, glyf/loca), a subsetter that
keeps glyph ids stable and empties every glyph the document does not use (so the embedded file
stays small and the PDF can use glyph ids directly via Identity-H), and a minimal Arabic shaper
plus bidi reordering so right-to-left text reads correctly in a viewer.
"""

from __future__ import annotations

import struct
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


def _u16(data: bytes, offset: int) -> int:
    return struct.unpack_from(">H", data, offset)[0]


def _i16(data: bytes, offset: int) -> int:
    return struct.unpack_from(">h", data, offset)[0]


def _u32(data: bytes, offset: int) -> int:
    return struct.unpack_from(">I", data, offset)[0]


def _checksum(data: bytes) -> int:
    padded = data + b"\0" * (-len(data) % 4)
    return sum(struct.unpack(f">{len(padded) // 4}I", padded)) & 0xFFFFFFFF


@dataclass(frozen=True)
class TrueTypeFont:
    """One parsed .ttf file: what a PDF needs to embed, measure and look up glyphs."""

    name: str
    data: bytes
    tables: dict[str, tuple[int, int]]
    units_per_em: int
    bbox: tuple[int, int, int, int]
    ascent: int
    descent: int
    cap_height: int
    advances: list[int]
    cmap: dict[int, int]
    index_to_loc_format: int
    num_glyphs: int

    @classmethod
    def load(cls, path: Path, name: str) -> "TrueTypeFont":
        data = path.read_bytes()
        count = _u16(data, 4)
        tables: dict[str, tuple[int, int]] = {}
        for i in range(count):
            tag, _checksum_value, offset, length = struct.unpack_from(">4sIII", data, 12 + 16 * i)
            tables[tag.decode("latin-1")] = (offset, length)

        head = tables["head"][0]
        hhea = tables["hhea"][0]
        maxp = tables["maxp"][0]
        units_per_em = _u16(data, head + 18)
        bbox = (_i16(data, head + 36), _i16(data, head + 38), _i16(data, head + 40), _i16(data, head + 42))
        num_glyphs = _u16(data, maxp + 4)
        num_metrics = _u16(data, hhea + 34)
        hmtx = tables["hmtx"][0]
        metrics = [_u16(data, hmtx + 4 * i) for i in range(num_metrics)]
        advances = metrics + [metrics[-1]] * (num_glyphs - num_metrics)
        ascent, descent = _i16(data, hhea + 4), _i16(data, hhea + 6)
        cap_height = ascent
        if "OS/2" in tables:
            os2 = tables["OS/2"][0]
            if _u16(data, os2) >= 2 and tables["OS/2"][1] >= 90:
                cap_height = _i16(data, os2 + 88)
        return cls(
            name=name,
            data=data,
            tables=tables,
            units_per_em=units_per_em,
            bbox=bbox,
            ascent=ascent,
            descent=descent,
            cap_height=cap_height,
            advances=advances,
            cmap=_read_cmap(data, tables["cmap"][0]),
            index_to_loc_format=_i16(data, head + 50),
            num_glyphs=num_glyphs,
        )

    def scaled_advance(self, gid: int) -> float:
        """Advance width of a glyph in PDF text space units (1000 per em)."""
        return self.advances[gid] * 1000.0 / self.units_per_em

    def subset(self, used_glyphs: Iterable[int]) -> bytes:
        """A copy of the font in which only `used_glyphs` (and their components) keep outlines.

        Glyph ids do not change, so a PDF can keep addressing glyphs by their original ids.
        """
        data = self.data
        loca_offset = self.tables["loca"][0]
        glyf_offset = self.tables["glyf"][0]

        def location(gid: int) -> tuple[int, int]:
            if self.index_to_loc_format == 0:
                start = _u16(data, loca_offset + 2 * gid) * 2
                end = _u16(data, loca_offset + 2 * gid + 2) * 2
            else:
                start = _u32(data, loca_offset + 4 * gid)
                end = _u32(data, loca_offset + 4 * gid + 4)
            return start, end

        keep = {0} | set(used_glyphs)
        pending = list(keep)
        while pending:  # composite glyphs draw other glyphs; keep those too
            gid = pending.pop()
            start, end = location(gid)
            if end - start < 10 or _i16(data, glyf_offset + start) >= 0:
                continue
            pos = glyf_offset + start + 10
            while True:
                flags, component = _u16(data, pos), _u16(data, pos + 2)
                if component not in keep and component < self.num_glyphs:
                    keep.add(component)
                    pending.append(component)
                pos += 4 + (4 if flags & 0x0001 else 2)
                if flags & 0x0008:
                    pos += 2
                elif flags & 0x0040:
                    pos += 4
                elif flags & 0x0080:
                    pos += 8
                if not flags & 0x0020:
                    break

        glyf = bytearray()
        loca = [0]
        for gid in range(self.num_glyphs):
            if gid in keep:
                start, end = location(gid)
                glyf += data[glyf_offset + start : glyf_offset + end]
                glyf += b"\0" * (-len(glyf) % 4)
            loca.append(len(glyf))

        head_offset, head_length = self.tables["head"]
        head = bytearray(data[head_offset : head_offset + head_length])
        struct.pack_into(">I", head, 8, 0)  # checkSumAdjustment, set below
        struct.pack_into(">h", head, 50, 1)  # long loca offsets

        new_tables: dict[str, bytes] = {
            "head": bytes(head),
            "glyf": bytes(glyf),
            "loca": struct.pack(f">{len(loca)}I", *loca),
        }
        for tag in ("hhea", "maxp", "hmtx", "cvt ", "fpgm", "prep", "OS/2"):
            if tag in self.tables:
                offset, length = self.tables[tag]
                new_tables[tag] = data[offset : offset + length]
        if "post" in self.tables:  # glyph names are not needed: keep the version 3 header only
            offset, _length = self.tables["post"]
            new_tables["post"] = b"\x00\x03\x00\x00" + data[offset + 4 : offset + 32]

        tags = sorted(new_tables)
        num = len(tags)
        entry_selector = max(num.bit_length() - 1, 0)
        search_range = (1 << entry_selector) * 16
        out = bytearray(struct.pack(">IHHHH", 0x00010000, num, search_range, entry_selector, num * 16 - search_range))
        offset = 12 + 16 * num
        body = bytearray()
        for tag in tags:
            table = new_tables[tag]
            out += struct.pack(">4sIII", tag.encode("latin-1"), _checksum(table), offset + len(body), len(table))
            body += table + b"\0" * (-len(table) % 4)
        font = bytearray(out + body)
        head_at = 12 + 16 * num + sum(len(new_tables[t]) + (-len(new_tables[t]) % 4) for t in tags[: tags.index("head")])
        struct.pack_into(">I", font, head_at + 8, (0xB1B0AFBA - _checksum(bytes(font))) & 0xFFFFFFFF)
        return bytes(font)


def _read_cmap(data: bytes, cmap_offset: int) -> dict[int, int]:
    """Unicode code point -> glyph id, from the best Unicode subtable (format 12, else 4)."""
    best: tuple[int, int] | None = None
    for i in range(_u16(data, cmap_offset + 2)):
        platform, encoding, sub_offset = struct.unpack_from(">HHI", data, cmap_offset + 4 + 8 * i)
        if (platform, encoding) not in {(3, 1), (3, 10), (0, 3), (0, 4), (0, 6)}:
            continue
        fmt = _u16(data, cmap_offset + sub_offset)
        if fmt == 12 or (fmt == 4 and best is None):
            best = (fmt, cmap_offset + sub_offset)
    if best is None:
        return {}
    fmt, start = best
    mapping: dict[int, int] = {}
    if fmt == 12:
        for g in range(_u32(data, start + 12)):
            first, last, gid = struct.unpack_from(">III", data, start + 16 + 12 * g)
            for code in range(first, last + 1):
                mapping[code] = gid + code - first
        return mapping
    segments = _u16(data, start + 6) // 2
    ends_at = start + 14
    starts_at = ends_at + 2 * segments + 2
    deltas_at = starts_at + 2 * segments
    ranges_at = deltas_at + 2 * segments
    for i in range(segments):
        first, last = _u16(data, starts_at + 2 * i), _u16(data, ends_at + 2 * i)
        delta, range_offset = _i16(data, deltas_at + 2 * i), _u16(data, ranges_at + 2 * i)
        for code in range(first, last + 1):
            if code == 0xFFFF:
                continue
            if range_offset == 0:
                gid = (code + delta) & 0xFFFF
            else:
                gid = _u16(data, ranges_at + 2 * i + range_offset + 2 * (code - first))
                gid = (gid + delta) & 0xFFFF if gid else 0
            if gid:
                mapping[code] = gid
    return mapping


# --- Arabic shaping ---------------------------------------------------------------------------
# Isolated presentation form for each letter, and whether it joins on both sides ("D") or only
# to the letter before it ("R"). Forms follow as isolated, final, initial, medial.
_ARABIC_FORMS: dict[int, tuple[int, str]] = {
    0x0621: (0xFE80, "U"), 0x0622: (0xFE81, "R"), 0x0623: (0xFE83, "R"), 0x0624: (0xFE85, "R"),
    0x0625: (0xFE87, "R"), 0x0626: (0xFE89, "D"), 0x0627: (0xFE8D, "R"), 0x0628: (0xFE8F, "D"),
    0x0629: (0xFE93, "R"), 0x062A: (0xFE95, "D"), 0x062B: (0xFE99, "D"), 0x062C: (0xFE9D, "D"),
    0x062D: (0xFEA1, "D"), 0x062E: (0xFEA5, "D"), 0x062F: (0xFEA9, "R"), 0x0630: (0xFEAB, "R"),
    0x0631: (0xFEAD, "R"), 0x0632: (0xFEAF, "R"), 0x0633: (0xFEB1, "D"), 0x0634: (0xFEB5, "D"),
    0x0635: (0xFEB9, "D"), 0x0636: (0xFEBD, "D"), 0x0637: (0xFEC1, "D"), 0x0638: (0xFEC5, "D"),
    0x0639: (0xFEC9, "D"), 0x063A: (0xFECD, "D"), 0x0641: (0xFED1, "D"), 0x0642: (0xFED5, "D"),
    0x0643: (0xFED9, "D"), 0x0644: (0xFEDD, "D"), 0x0645: (0xFEE1, "D"), 0x0646: (0xFEE5, "D"),
    0x0647: (0xFEE9, "D"), 0x0648: (0xFEED, "R"), 0x0649: (0xFEEF, "R"), 0x064A: (0xFEF1, "D"),
    0x067E: (0xFB56, "D"), 0x0686: (0xFB7A, "D"), 0x0698: (0xFB8A, "R"), 0x06A9: (0xFB8E, "D"),
    0x06AF: (0xFB92, "D"), 0x06CC: (0xFBFC, "D"),
}
_LAM = 0x0644
_LAM_ALEF = {0x0622: 0xFEF5, 0x0623: 0xFEF7, 0x0625: 0xFEF9, 0x0627: 0xFEFB}
_TATWEEL = 0x0640


def _is_transparent(ch: str) -> bool:
    return unicodedata.category(ch) == "Mn"


def _joins(code: int | None, side: str) -> bool:
    """Whether a letter connects to its neighbour after it ("next") or before it ("prev")."""
    if code is None:
        return False
    if code == _TATWEEL:
        return True
    form = _ARABIC_FORMS.get(code)
    if form is None:
        return False
    return form[1] == "D" or (side == "prev" and form[1] == "R")


def shape_arabic(text: str) -> str:
    """Replace Arabic letters with the contextual presentation forms a plain font can draw."""
    codes = [ord(ch) for ch in text]
    if not any(code in _ARABIC_FORMS for code in codes):
        return text

    def neighbour(index: int, step: int) -> int | None:
        j = index + step
        while 0 <= j < len(text) and _is_transparent(text[j]):
            j += step
        return j if 0 <= j < len(text) else None

    out: list[str] = []
    consumed: set[int] = set()
    for i, ch in enumerate(text):
        if i in consumed:
            continue
        code = codes[i]
        form = _ARABIC_FORMS.get(code)
        if form is None:
            out.append(ch)
            continue
        prev_i, next_i = neighbour(i, -1), neighbour(i, 1)
        joins_prev = prev_i is not None and _joins(codes[prev_i], "next") and _joins(code, "prev")
        if code == _LAM and next_i is not None and codes[next_i] in _LAM_ALEF:
            out.append(chr(_LAM_ALEF[codes[next_i]] + (1 if joins_prev else 0)))
            consumed.add(next_i)
            continue
        isolated, kind = form
        joins_next = kind == "D" and next_i is not None and _joins(codes[next_i], "prev")
        if kind == "U":
            out.append(chr(isolated))
        elif joins_prev and joins_next:
            out.append(chr(isolated + 3))
        elif joins_next:
            out.append(chr(isolated + 2))
        elif joins_prev:
            out.append(chr(isolated + 1))
        else:
            out.append(chr(isolated))
    return "".join(out)


# --- Bidi ------------------------------------------------------------------------------------
def _direction(ch: str) -> str:
    bidi = unicodedata.bidirectional(ch)
    if bidi in ("R", "AL"):
        return "R"
    if bidi in ("L", "EN", "AN"):  # digits stay left-to-right
        return "L"
    return "N"


def visual_order(text: str) -> str:
    """Reorder one line for display: right-to-left runs reversed, digits and Latin kept as typed."""
    dirs = [_direction(ch) for ch in text]
    if "R" not in dirs:
        return text
    base = next((d for d in dirs if d != "N"), "L")
    # Neutrals take the direction of their neighbours when both agree, else the line's base.
    resolved = list(dirs)
    i = 0
    while i < len(dirs):
        if dirs[i] != "N":
            i += 1
            continue
        j = i
        while j < len(dirs) and dirs[j] == "N":
            j += 1
        before = dirs[i - 1] if i > 0 else base
        after = dirs[j] if j < len(dirs) else base
        fill = before if before == after else base
        for k in range(i, j):
            resolved[k] = fill
        i = j
    runs: list[tuple[str, str]] = []
    for ch, d in zip(text, resolved):
        if runs and runs[-1][0] == d:
            runs[-1] = (d, runs[-1][1] + ch)
        else:
            runs.append((d, ch))
    pieces = [run[::-1] if d == "R" else run for d, run in runs]
    if base == "R":
        pieces.reverse()
    return "".join(pieces)


def prepare_line(text: str) -> str:
    """Shape and reorder a logical line of text so it can be drawn left to right."""
    return visual_order(shape_arabic(text))


FONT_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
# The main font, then fallbacks tried in order for characters it lacks (e.g. CJK).
FONT_FILES = ("DejaVuSansMono.ttf", "DroidSansFallbackFull.ttf")


@lru_cache(maxsize=1)
def table_fonts() -> tuple[TrueTypeFont, ...]:
    """The bundled fonts that exist, main font first."""
    fonts = []
    for filename in FONT_FILES:
        path = FONT_DIR / filename
        if path.exists():
            fonts.append(TrueTypeFont.load(path, path.stem))
    if not fonts:
        raise RuntimeError(f"No PDF font found in {FONT_DIR}")
    return tuple(fonts)
