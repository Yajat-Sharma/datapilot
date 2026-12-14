"""Pure data transformations shared by the cleaning engine and exported recipe scripts.

This module is the single source of truth for what each cleaning step does to the data.
``cleaner.py`` calls these functions and adds validation and change counting around them, and
``recipe_generator.py`` embeds this module's source verbatim in every exported script, so a
replayed recipe produces exactly what the app produced.

Keep it self-contained: only ``numpy`` and ``pandas`` imports, no app imports. Functions raise
``ValueError`` with a user-facing message when a step cannot run without losing data.
"""

import re

import numpy as np
import pandas as pd

BOOLEAN_TRUE_TOKENS = frozenset({"true", "1", "yes", "y", "t"})
BOOLEAN_FALSE_TOKENS = frozenset({"false", "0", "no", "n", "f"})
SPREADSHEET_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
# Placeholder text that means "no value" when it shows up in a column of numbers.
MISSING_NUMBER_TOKENS = frozenset({"", "na", "n/a", "nan", "null", "none", "nil", "-", "--", "—"})
_CURRENCY_MARKS = re.compile(r"[$€£¥₹₩₽₺₦¢]|\b(?:USD|EUR|GBP|INR|JPY|CNY|CAD|AUD|CHF)\b|\s")
_FORMATTED_NUMBER = re.compile(r"^[+-]?(?:\d[\d.,]*|[.,]\d+)$")


def escape_spreadsheet_formulas(df: pd.DataFrame) -> pd.DataFrame:
    """Prefix text cells that Excel/Sheets would run as formulas with an apostrophe.

    Cells such as '=HYPERLINK(...)' in a client's file can execute when the exported CSV is
    opened in a spreadsheet (CSV injection). Only text cells are touched; numeric columns
    are left as numbers.
    """
    escaped = df.copy()
    for col in escaped.columns:
        series = escaped[col]
        if pd.api.types.is_numeric_dtype(series) or pd.api.types.is_bool_dtype(series):
            continue
        if pd.api.types.is_datetime64_any_dtype(series):
            continue
        escaped[col] = series.map(
            lambda v: "'" + v if isinstance(v, str) and v.startswith(SPREADSHEET_FORMULA_PREFIXES) else v
        )
    return escaped


def remove_duplicate_rows(df: pd.DataFrame) -> pd.DataFrame:
    """Drop exact duplicate rows, keeping the first occurrence."""
    return df.drop_duplicates(keep="first").reset_index(drop=True)


def fill_missing_numeric(series: pd.Series, strategy: str) -> pd.Series:
    """Fill missing numeric cells with the column mean or median (computed from present values)."""
    non_null = series.dropna()
    if non_null.empty:
        raise ValueError(
            f"Cannot compute {strategy} for '{series.name}' because all values are missing."
        )
    fill_val = float(non_null.mean()) if strategy == "mean" else float(non_null.median())
    if not bool(series.isna().any()):
        return series
    if pd.api.types.is_integer_dtype(series) and not fill_val.is_integer():
        return series.astype("float64").fillna(fill_val)
    if pd.api.types.is_integer_dtype(series):
        return series.fillna(int(fill_val))
    return series.fillna(fill_val)


def fill_missing_categorical(series: pd.Series, strategy: str, custom_value: str | None) -> pd.Series:
    """Fill missing cells with the most frequent value (mode) or a custom value."""
    if strategy == "mode":
        modes = series.dropna().mode()
        if modes.empty:
            raise ValueError(f"Cannot compute mode for '{series.name}' because all values are missing.")
        fill_val: object = modes.iloc[0]
    else:
        fill_val = custom_value
    if not bool(series.isna().any()):
        return series
    if pd.api.types.is_bool_dtype(series) and not isinstance(fill_val, (bool, np.bool_)):
        return series.astype(object).fillna(fill_val)
    return series.fillna(fill_val)


def default_text_columns(df: pd.DataFrame) -> list[str]:
    """Columns that 'trim whitespace in all text columns' applies to."""
    return [
        str(col)
        for col in df.columns
        if not pd.api.types.is_numeric_dtype(df[col])
        and not pd.api.types.is_bool_dtype(df[col])
        and not pd.api.types.is_datetime64_any_dtype(df[col])
    ]


def trim_whitespace(series: pd.Series) -> pd.Series:
    """Strip leading and trailing whitespace from text cells; other cells are unchanged."""
    values = [val.strip() if isinstance(val, str) else val for val in series.tolist()]
    return pd.Series(values, index=series.index, dtype=series.dtype, name=series.name)


def most_frequent_case_map(values: list[object]) -> dict[str, str]:
    """Map each spelling in a case-collision group to that group's most frequent spelling.

    Only groups with more than one spelling (ignoring surrounding spaces) are touched, so
    values like 'USA' and 'McDonald's' keep their exact form. Ties go to the spelling seen first.
    """
    counts: dict[str, dict[str, int]] = {}
    for val in values:
        if not isinstance(val, str) or not val.strip():
            continue
        variant = val.strip()
        group = counts.setdefault(variant.lower(), {})
        group[variant] = group.get(variant, 0) + 1

    mapping: dict[str, str] = {}
    for val in values:
        if not isinstance(val, str) or not val.strip():
            continue
        group = counts[val.strip().lower()]
        if len(group) < 2:
            continue
        canonical = max(group, key=lambda v: group[v])  # dicts keep first-seen order for ties
        if val != canonical:
            mapping[val] = canonical
    return mapping


def standardize_text_case(series: pd.Series, case_style: str) -> pd.Series:
    """Apply a casing rule to text cells: most_frequent (merge collision groups), lower, upper or title."""
    values = series.tolist()
    if case_style == "most_frequent":
        mapping = most_frequent_case_map(values)
        after = [mapping.get(val, val) if isinstance(val, str) else val for val in values]
    else:
        def _transform(val: object) -> object:
            if not isinstance(val, str):
                return val
            if case_style == "lower":
                return val.lower()
            if case_style == "upper":
                return val.upper()
            return val.title()

        after = [_transform(val) for val in values]
    return pd.Series(after, index=series.index, dtype=series.dtype, name=series.name)


def _number_core(text: str) -> tuple[str, bool, bool] | None:
    """Strip currency marks, spaces, % and accounting brackets: (digits, negative, is_percent)."""
    core = _CURRENCY_MARKS.sub("", text)
    negative = False
    if core.startswith("(") and core.endswith(")"):
        core, negative = core[1:-1], True
    percent = core.endswith("%")
    if percent:
        core = core[:-1]
    if core.startswith("-"):
        core, negative = core[1:], not negative
    elif core.startswith("+"):
        core = core[1:]
    core = _CURRENCY_MARKS.sub("", core)  # "-$5" leaves the $ after the sign
    if not _FORMATTED_NUMBER.match(core):
        return None
    return core, negative, percent


def _decimal_vote(core: str) -> str | None:
    """Which mark this value proves is the decimal separator, if any."""
    if "," in core and "." in core:
        return "," if core.rfind(",") > core.rfind(".") else "."
    for mark in (",", "."):
        if core.count(mark) == 1:
            return None if len(core) - core.index(mark) - 1 == 3 else mark
    return None


def detect_decimal_mark(texts: list[str]) -> str | None:
    """'.' or ',' for a column of formatted numbers, or None if its values disagree."""
    votes = set()
    for text in texts:
        parts = _number_core(text)
        if parts is not None:
            vote = _decimal_vote(parts[0])
            if vote:
                votes.add(vote)
    if len(votes) > 1:
        return None
    return votes.pop() if votes else "."


def parse_formatted_number(text: str, decimal_mark: str = ".") -> float | None:
    """'$1,200.00' -> 1200.0, '€980,00' -> 980.0 (with ','), '(450)' -> -450.0, '42.5%' -> 42.5."""
    parts = _number_core(text.strip())
    if parts is None:
        return None
    core, negative, _percent = parts
    thousands = "," if decimal_mark == "." else "."
    whole, _, fraction = core.replace(thousands, "").partition(decimal_mark)
    if decimal_mark in fraction or not (whole or fraction):
        return None
    try:
        value = float(f"{whole or '0'}.{fraction or '0'}")
    except ValueError:
        return None
    return -value if negative else value


def parse_number_column(series: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Parse a column of numbers written as text, currency, percent or accounting values.

    Returns (float values, mask of cells that are present but are not numbers). Missing-value
    placeholders such as 'N/A' or '--' count as missing, not as bad values. Each distinct value
    is parsed once, so long columns with repeated values stay fast.
    """
    distinct = pd.unique(series.dropna())
    texts = [v.strip() for v in distinct if isinstance(v, str)]
    decimal_mark = detect_decimal_mark(texts) or "."
    lookup: dict[object, tuple[float, bool]] = {}
    for val in distinct:
        if isinstance(val, (bool, np.bool_)):
            lookup[val] = (np.nan, True)
        elif isinstance(val, (int, float, np.integer, np.floating)):
            lookup[val] = (float(val), False)
        elif str(val).strip().lower() in MISSING_NUMBER_TOKENS:
            lookup[val] = (np.nan, False)
        else:
            number = parse_formatted_number(str(val), decimal_mark)
            lookup[val] = (np.nan, True) if number is None else (number, False)
    present = series.notna()
    parsed = pd.Series(np.nan, index=series.index, dtype="float64", name=series.name)
    invalid = pd.Series(False, index=series.index, dtype=bool)
    if bool(present.any()):
        pairs = series[present].map(lookup)
        parsed[present] = [p[0] for p in pairs]
        invalid[present] = [p[1] for p in pairs]
    return parsed, invalid


def _strip_text(series: pd.Series) -> pd.Series:
    return series.apply(lambda v: v.strip() if isinstance(v, str) else v)


def convert_dtype(series: pd.Series, target: str) -> pd.Series:
    """Convert a column to integer, float, boolean, datetime or string without dropping any value."""
    col = series.name
    non_null_mask = series.notna()
    has_nulls = bool(series.isna().any())

    if target in ("integer", "float"):
        parsed = pd.to_numeric(_strip_text(series), errors="coerce")
        invalid_mask = non_null_mask & parsed.isna()
        if bool(invalid_mask.any()):
            # Not plain numbers: try currency, percent, accounting and placeholder forms.
            parsed, invalid_mask = parse_number_column(series)
            has_nulls = bool(parsed.isna().any())
        if bool(invalid_mask.any()):
            samples = [repr(v) for v in series[invalid_mask].head(3).tolist()]
            raise ValueError(
                f"Cannot convert '{col}' to {target} without dropping data. "
                f"Unparseable value(s): {', '.join(samples)}."
            )
        non_na_vals = parsed.dropna()
        if not non_na_vals.empty and bool(np.isinf(non_na_vals.to_numpy(dtype=float)).any()):
            raise ValueError(f"Column '{col}' contains infinite values.")
        if target == "integer":
            fractional_mask = parsed.notna() & ((parsed % 1) != 0)
            if bool(fractional_mask.any()):
                samples = [repr(v) for v in series[fractional_mask].head(3).tolist()]
                raise ValueError(
                    f"Cannot convert '{col}' to integer because decimal values exist: "
                    f"{', '.join(samples)}."
                )
            return parsed.astype("Int64" if has_nulls else "int64")
        return parsed.astype("float64")

    if target == "boolean":
        converted: list[object] = []
        invalid_samples: list[str] = []
        for val in series.tolist():
            if pd.isna(val):
                converted.append(pd.NA)
            elif isinstance(val, (bool, np.bool_)):
                converted.append(bool(val))
            elif isinstance(val, (int, np.integer)) and val in (0, 1):
                converted.append(bool(val))
            else:
                token = str(val).strip().lower()
                if token in BOOLEAN_TRUE_TOKENS:
                    converted.append(True)
                elif token in BOOLEAN_FALSE_TOKENS:
                    converted.append(False)
                else:
                    if len(invalid_samples) < 3:
                        invalid_samples.append(repr(val))
                    converted.append(pd.NA)
        if invalid_samples:
            raise ValueError(
                f"Cannot convert '{col}' to boolean without dropping data. "
                f"Invalid value(s): {', '.join(invalid_samples)}."
            )
        return pd.Series(converted, index=series.index, dtype="boolean" if has_nulls else "bool", name=col)

    if target == "datetime":
        parsed = pd.to_datetime(_strip_text(series), errors="coerce")
        invalid_mask = non_null_mask & parsed.isna()
        if bool(invalid_mask.any()):
            samples = [repr(v) for v in series[invalid_mask].head(3).tolist()]
            raise ValueError(
                f"Cannot convert '{col}' to datetime without dropping data. "
                f"Invalid date value(s): {', '.join(samples)}."
            )
        return parsed

    if target == "string":
        converted_text = [None if pd.isna(v) else str(v) for v in series.tolist()]
        return pd.Series(converted_text, index=series.index, dtype="object", name=col)

    raise ValueError(f"Unsupported target dtype '{target}'.")


# ---------------------------------------------------------------------------------------------
# Dates written as text
# ---------------------------------------------------------------------------------------------

_MONTH_NUMBERS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3, "apr": 4, "april": 4,
    "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7, "aug": 8, "august": 8, "sep": 9,
    "sept": 9, "september": 9, "oct": 10, "october": 10, "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
_YEAR_FIRST_DATE = re.compile(r"^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$")
_YEAR_LAST_DATE = re.compile(r"^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$")
_MONTH_NAME_FIRST = re.compile(r"^([A-Za-z]{3,9})\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{4})$")
_DAY_FIRST_NAMED = re.compile(r"^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4})$")
DATE_ORDERS = ("auto", "DMY", "MDY")


def date_parts(text: str) -> tuple[str, int, int, int] | None:
    """Split a date written as text into (form, year, a, b) without deciding anything yet.

    form is 'ymd' (2026-01-20, 2026/1/20), 'named' (Mar 19, 2026 / 19 March 2026), both with
    (a, b) = (month, day), or 'numeric' (01/20/2026, 20.01.2026) with (a, b) = the first and
    second numbers, whose order is the column's to decide. Times, two-digit years and anything
    else return None, so they are never rewritten.
    """
    text = text.strip()
    match = _YEAR_FIRST_DATE.match(text)
    if match:
        return "ymd", int(match.group(1)), int(match.group(3)), int(match.group(4))
    match = _YEAR_LAST_DATE.match(text)
    if match:
        return "numeric", int(match.group(4)), int(match.group(1)), int(match.group(3))
    match = _MONTH_NAME_FIRST.match(text)
    if match and match.group(1).lower() in _MONTH_NUMBERS:
        return "named", int(match.group(3)), _MONTH_NUMBERS[match.group(1).lower()], int(match.group(2))
    match = _DAY_FIRST_NAMED.match(text)
    if match and match.group(2).lower() in _MONTH_NUMBERS:
        return "named", int(match.group(3)), _MONTH_NUMBERS[match.group(2).lower()], int(match.group(1))
    return None


def iso_date(year: int, month: int, day: int) -> str | None:
    """'YYYY-MM-DD' for a real calendar date, None for an impossible one such as Feb 30."""
    if not (1 <= month <= 12 and 1 <= day <= 31 and 1 <= year <= 9999):
        return None
    days_in_month = [31, 29 if (year % 4 == 0 and year % 100 != 0) or year % 400 == 0 else 28,
                     31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    if day > days_in_month:
        return None
    return f"{year:04d}-{month:02d}-{day:02d}"


def date_order_evidence(texts: list[str]) -> tuple[bool, bool, int]:
    """For numeric dates: (a day-first value exists, a month-first value exists, ambiguous count).

    '25/03/2026' proves day-first and '03/25/2026' month-first. '05/03/2026' reads both ways:
    it is counted as ambiguous, and never used as evidence.
    """
    day_first = month_first = False
    ambiguous = 0
    for text in texts:
        parts = date_parts(text)
        if parts is None or parts[0] != "numeric":
            continue
        _, _year, first, second = parts
        if 12 < first <= 31 and 1 <= second <= 12:
            day_first = True
        elif 12 < second <= 31 and 1 <= first <= 12:
            month_first = True
        elif first <= 12 and second <= 12 and first != second:
            ambiguous += 1
    return day_first, month_first, ambiguous


def resolve_date_order(texts: list[str], date_order: str) -> str:
    """The order ('DMY' or 'MDY') numeric dates are read in; refuses to guess under 'auto'."""
    if date_order in ("DMY", "MDY"):
        return date_order
    if date_order != "auto":
        raise ValueError(f"Unsupported date order '{date_order}'. Use 'auto', 'DMY' or 'MDY'.")
    day_first, month_first, ambiguous = date_order_evidence(texts)
    if day_first and month_first:
        raise ValueError(
            "This column mixes day-first dates (like 25/03) and month-first dates (like 03/25), "
            "so no single reading is safe. Fix the source or pick the order to use."
        )
    if day_first:
        return "DMY"
    if month_first:
        return "MDY"
    if ambiguous:
        raise ValueError(
            "Every date in this column reads both ways (day/month or month/day). "
            "Pick the order the file uses instead of letting DataPilot guess."
        )
    return "MDY"  # only dates like 03/03/2026 or no numeric dates at all: the order changes nothing


def standardize_date_text(text: str, order: str) -> str | None:
    """One text date as 'YYYY-MM-DD', or None when it isn't a date or is impossible."""
    parts = date_parts(text)
    if parts is None:
        return None
    form, year, a, b = parts
    if form == "numeric" and order == "DMY":
        a, b = b, a
    return iso_date(year, a, b)


def standardize_dates(series: pd.Series, date_order: str = "auto") -> pd.Series:
    """Rewrite text dates as ISO 'YYYY-MM-DD'; anything not a real date is left exactly as it was.

    Impossible dates (2026-02-30), times, two-digit years and other text are never touched.
    Numeric dates are read in one order for the whole column ('DMY' or 'MDY'); 'auto' takes the
    order the values themselves prove and raises instead of guessing when they prove none.
    """
    distinct = [v for v in pd.unique(series.dropna()) if isinstance(v, str)]
    order = resolve_date_order([v.strip() for v in distinct], date_order)
    mapping: dict[str, str] = {}
    for val in distinct:
        iso = standardize_date_text(val, order)
        if iso is not None and iso != val:
            mapping[val] = iso
    values = [mapping.get(v, v) if isinstance(v, str) else v for v in series.tolist()]
    return pd.Series(values, index=series.index, dtype=series.dtype, name=series.name)


def replace_text_values(series: pd.Series, mapping: dict[str, str]) -> pd.Series:
    """Replace exact text values (e.g. spelling variants) with the value the user chose."""
    values = [mapping.get(v, v) if isinstance(v, str) else v for v in series.tolist()]
    return pd.Series(values, index=series.index, dtype=series.dtype, name=series.name)
