"""Pure data transformations shared by the cleaning engine and exported recipe scripts.

This module is the single source of truth for what each cleaning step does to the data.
``cleaner.py`` calls these functions and adds validation and change counting around them, and
``recipe_generator.py`` embeds this module's source verbatim in every exported script, so a
replayed recipe produces exactly what the app produced.

Keep it self-contained: only ``numpy`` and ``pandas`` imports, no app imports. Functions raise
``ValueError`` with a user-facing message when a step cannot run without losing data.
"""

import numpy as np
import pandas as pd

BOOLEAN_TRUE_TOKENS = frozenset({"true", "1", "yes", "y", "t"})
BOOLEAN_FALSE_TOKENS = frozenset({"false", "0", "no", "n", "f"})
SPREADSHEET_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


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
            samples = [repr(v) for v in series[invalid_mask].head(3).tolist()]
            raise ValueError(
                f"Cannot convert '{col}' to {target} without dropping data. "
                f"Unparseable value(s): {', '.join(samples)}."
            )
        non_na_vals = parsed.dropna()
        if not non_na_vals.empty and bool(np.isinf(non_na_vals.to_numpy(dtype=float)).any()):
            raise ValueError(f"Column '{col}' contains infinite values.")
        if target == "integer":
            fractional_mask = non_null_mask & ((parsed % 1) != 0)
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
