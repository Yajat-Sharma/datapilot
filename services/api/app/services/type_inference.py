"""Lossless column type inference for raw text tables (CSV uploads and extracted PDF tables).

Files are read with every cell as text, then each column is converted only when the
conversion cannot change what a cell means:

* Leading-zero codes ("00501", "007") stay text, so ZIP codes, SKUs and account numbers
  survive a round trip.
* Integers outside the int64 range stay text instead of losing precision as floats.
* Missing-value placeholders ("NA", "null", "None", ...) are treated as missing only in
  columns that are otherwise numeric or boolean. In text columns they are kept verbatim,
  because there they may be real values.

* The delimiter is sniffed (comma, semicolon, tab or pipe). In files that are not
  comma-separated, plain decimal-comma numbers ("1.234,56") are read as numbers, the way a
  spreadsheet in that locale would show them.
* Report titles and notes above the column names ("Orders 01-Nov to 30-Nov") are skipped, and
  "Grand Total" / "Summe" rows are left out so they aren't counted as records.

The functions below are self-contained (the standard library, ``numpy``, ``pandas`` and the
equally self-contained ``summary_rows``) because the recipe generator embeds their source in
exported scripts, so a replay reads files exactly the way the app does.
"""

import csv
import io
import math
import re

import numpy as np
import pandas as pd

from app.services.summary_rows import SUMMARY_LABEL, split_summary_rows, summary_rows_note

NULL_PLACEHOLDER_TOKENS = frozenset({"", "na", "n/a", "nan", "null", "none", "nil", "-", "--"})
BOOLEAN_TRUE_LITERALS = frozenset({"true"})
BOOLEAN_FALSE_LITERALS = frozenset({"false"})
_LEADING_ZERO_PATTERN = re.compile(r"^[+-]?0\d")
_INTEGER_PATTERN = re.compile(r"^[+-]?\d+$")
_DECIMAL_COMMA_PATTERN = re.compile(r"^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$")
_DOT_THOUSANDS_PATTERN = re.compile(r"^[+-]?\d{1,3}(?:\.\d{3})+$")
CSV_DELIMITER_CANDIDATES = (",", ";", "\t", "|")
_SNIFF_SAMPLE_CHARS = 64 * 1024
_SNIFF_MAX_ROWS = 50
# Lines scanned for the column names: titles and notes above a table are only a few lines.
_HEADER_SCAN_ROWS = 30
_INT64_MIN = -(2**63)
_INT64_MAX = 2**63 - 1


def infer_column(series: pd.Series, decimal_comma: bool = False) -> pd.Series:
    """Return a typed version of a raw text column, or the column unchanged if typing could lose data.

    ``decimal_comma`` reads "1.234,56" as 1234.56; only pass it for files whose delimiter is
    not a comma, where a comma inside a number can only be a decimal mark.
    """
    if series.dtype != object:
        return series

    stripped = series.map(lambda v: v.strip() if isinstance(v, str) else v)
    is_null = stripped.isna() | stripped.map(
        lambda v: isinstance(v, str) and v.lower() in NULL_PLACEHOLDER_TOKENS
    )
    values = stripped[~is_null]
    if values.empty:
        return series

    texts = values.astype(str)
    has_nulls = bool(is_null.any())

    lowered = texts.str.lower()
    if lowered.isin(BOOLEAN_TRUE_LITERALS | BOOLEAN_FALSE_LITERALS).all():
        converted = pd.Series(pd.NA, index=series.index, dtype="boolean")
        converted[values.index] = lowered.isin(BOOLEAN_TRUE_LITERALS).to_numpy()
        return converted if has_nulls else converted.astype(bool)

    if texts.map(lambda v: bool(_LEADING_ZERO_PATTERN.match(v))).any():
        return series

    if texts.map(lambda v: bool(_INTEGER_PATTERN.match(v))).all():
        ints = [int(v) for v in texts]
        if min(ints) < _INT64_MIN or max(ints) > _INT64_MAX:
            return series
        converted = pd.Series(pd.NA, index=series.index, dtype="Int64")
        converted[values.index] = ints
        return converted if has_nulls else converted.astype("int64")

    if decimal_comma:
        if texts.str.contains(",", regex=False).any():
            if not texts.map(lambda v: bool(_DECIMAL_COMMA_PATTERN.match(v))).all():
                return series
            texts = texts.str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
        elif texts.str.contains(".", regex=False).any() and texts.map(
            lambda v: "." not in v or bool(_DOT_THOUSANDS_PATTERN.match(v))
        ).all():
            return series  # "1.500" here may be fifteen hundred or one and a half: keep the text

    parsed = pd.to_numeric(texts, errors="coerce")
    if parsed.isna().any():
        return series
    converted = pd.Series(np.nan, index=series.index, dtype="float64")
    converted[values.index] = parsed.to_numpy(dtype="float64")
    return converted


def infer_column_types(df: pd.DataFrame, decimal_comma: bool = False) -> pd.DataFrame:
    """Apply lossless type inference to every column of a text-only DataFrame."""
    typed = df.copy()
    for col in typed.columns:
        typed[col] = infer_column(typed[col], decimal_comma=decimal_comma)
    return typed


def detect_delimiter(sample: str) -> str:
    """Pick the delimiter (comma, semicolon, tab or pipe) that splits the sample most consistently.

    A candidate must give the header at least two fields; the winner is the one whose rows most
    often have the header's field count, then the one giving more fields. Ties keep the comma.
    """
    truncated = len(sample) >= _SNIFF_SAMPLE_CHARS
    best, best_score = ",", (0.0, 0)
    for candidate in CSV_DELIMITER_CANDIDATES:
        try:
            rows = [
                row
                for row in csv.reader(io.StringIO(sample), delimiter=candidate)
                if any(cell.strip() for cell in row)
            ][:_SNIFF_MAX_ROWS]
        except csv.Error:
            continue
        if truncated and len(rows) > 2:
            rows = rows[:-1]  # the last row may be cut off by the sample limit
        # Skip one-cell report titles to reach the header, but still count them as rows this
        # candidate does not split: in "Item;Price" / "Chair;12,50" the comma would otherwise tie.
        total = len(rows)
        while len(rows) > 1 and sum(1 for cell in rows[0] if cell.strip()) <= 1:
            rows = rows[1:]
        if not rows or len(rows[0]) < 2:
            continue
        width = len(rows[0])
        consistency = sum(1 for row in rows if len(row) == width) / total
        score = (consistency, width)
        if score > best_score:
            best, best_score = candidate, score
    return best


def _looks_like_number(cell: str) -> bool:
    try:
        float(cell.strip().replace(",", ""))
        return True
    except ValueError:
        return False


def find_header_line(sample: str, sep: str) -> int:
    """How many lines to skip to reach the column names (0 for an ordinary CSV).

    The header is the first row that fills at least half of the table's width, mostly with text
    rather than numbers. The lines above it are skipped only if every one of them is a title,
    a note or blank: at most one filled cell, or fewer fields than the header has.
    """
    reader = csv.reader(io.StringIO(sample), delimiter=sep)
    records: list[tuple[int, list[str]]] = []
    start = 0
    try:
        for row in reader:
            records.append((start, row))
            start = reader.line_num
            if len(records) >= _HEADER_SCAN_ROWS:
                break
    except csv.Error:
        return 0
    filled = [sum(1 for cell in row if cell.strip()) for _, row in records]
    width = max(filled, default=0)
    if width < 2:
        return 0
    needed = max(2, math.ceil(width * 0.5))
    for index, (line, row) in enumerate(records):
        if filled[index] < needed:
            continue
        labels = [cell for cell in row if cell.strip()]
        if sum(1 for cell in labels if not _looks_like_number(cell)) / len(labels) < 0.6:
            return 0  # the first full row is data: there is no title above it
        above = range(index)
        if all(filled[i] <= 1 or len(records[i][1]) < len(row) for i in above):
            return line
        return 0
    return 0


def _drop_summary_rows(raw_df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """Leave out "Grand Total" / "Summe" rows; most files have none, so check cheaply first."""
    if raw_df.empty:
        return raw_df, 0
    has_label = raw_df.apply(lambda col: col.str.match(SUMMARY_LABEL, na=False)).to_numpy().any()
    if not has_label:
        return raw_df, 0
    body = [[None if pd.isna(v) else v for v in row] for row in raw_df.itertuples(index=False, name=None)]
    kept, removed = split_summary_rows(body)
    if not removed:
        return raw_df, 0
    kept_df = pd.DataFrame(kept, columns=raw_df.columns, dtype=object)
    return kept_df.where(kept_df.notna(), np.nan), len(removed)


def detect_text_encoding(raw: bytes) -> str:
    """Pick the encoding that decodes the whole file: UTF-8 (optional BOM) first, then Windows-1252."""
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            raw.decode(encoding)
            return encoding
        except UnicodeDecodeError:
            continue
    raise UnicodeDecodeError("utf-8", raw[:1], 0, 1, "file is neither UTF-8 nor Windows-1252")


def read_csv_lossless(
    path: str,
    encoding: str,
    sep: str | None = None,
    notes: list[str] | None = None,
    keep_total_rows: bool = False,
) -> pd.DataFrame:
    """Read a CSV with every cell as text (only empty cells missing), then infer types losslessly.

    The delimiter is sniffed unless ``sep`` is given. ``index_col=False`` stops pandas from
    turning the first column into the index when rows have one more field than the header.
    Title lines above the column names and total rows are left out; when ``notes`` is given, a
    plain-language line is added for each. ``keep_total_rows`` keeps rows that look like totals,
    for when the user reviewed them and chose to.
    """
    with open(path, encoding=encoding, newline="") as handle:
        sample = handle.read(_SNIFF_SAMPLE_CHARS)
    if sep is None:
        sep = detect_delimiter(sample)
    skip = find_header_line(sample, sep)
    raw_df = pd.read_csv(
        path,
        encoding=encoding,
        sep=sep,
        index_col=False,
        dtype=str,
        keep_default_na=False,
        na_values=[""],
        on_bad_lines="error",
        skip_blank_lines=True,
        skiprows=skip,
    )
    raw_df = raw_df.reset_index(drop=True)
    raw_df.columns = [str(col) for col in raw_df.columns]
    raw_df, removed = (raw_df, 0) if keep_total_rows else _drop_summary_rows(raw_df)
    if notes is not None:
        # Blank lines above the table are skipped too, but only the titles are worth a mention.
        titles = sum(1 for line in sample.splitlines()[:skip] if line.strip(" \t,;|\ufeff"))
        if titles:
            lines = "line" if titles == 1 else "lines"
            notes.append(f"Skipped {titles} title {lines} above the column names.")
        note = summary_rows_note(removed)
        if note:
            notes.append(note)
    return infer_column_types(raw_df, decimal_comma=sep != ",")
