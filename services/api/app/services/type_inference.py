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

The functions below are self-contained (only the standard library, ``numpy`` and ``pandas``) because the
recipe generator embeds their source in exported scripts, so a replay reads files exactly
the way the app does.
"""

import csv
import io
import re

import numpy as np
import pandas as pd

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
        if not rows or len(rows[0]) < 2:
            continue
        width = len(rows[0])
        consistency = sum(1 for row in rows if len(row) == width) / len(rows)
        score = (consistency, width)
        if score > best_score:
            best, best_score = candidate, score
    return best


def detect_text_encoding(raw: bytes) -> str:
    """Pick the encoding that decodes the whole file: UTF-8 (optional BOM) first, then Windows-1252."""
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            raw.decode(encoding)
            return encoding
        except UnicodeDecodeError:
            continue
    raise UnicodeDecodeError("utf-8", raw[:1], 0, 1, "file is neither UTF-8 nor Windows-1252")


def read_csv_lossless(path: str, encoding: str, sep: str | None = None) -> pd.DataFrame:
    """Read a CSV with every cell as text (only empty cells missing), then infer types losslessly.

    The delimiter is sniffed unless ``sep`` is given. ``index_col=False`` stops pandas from
    turning the first column into the index when rows have one more field than the header.
    """
    if sep is None:
        with open(path, encoding=encoding, newline="") as handle:
            sep = detect_delimiter(handle.read(_SNIFF_SAMPLE_CHARS))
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
    )
    raw_df = raw_df.reset_index(drop=True)
    raw_df.columns = [str(col) for col in raw_df.columns]
    return infer_column_types(raw_df, decimal_comma=sep != ",")
