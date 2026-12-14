"""Cell-level before/after diffs for the cleaned-file preview, plus its sort, search and filters.

Cleaning keeps row order and only ever drops whole rows (duplicates), so every cleaned row comes
from exactly one row of the original upload. ``trace_row_origins`` replays the steps to find that
row; ``compute_row_diff`` then compares each cell as the person sees it (the JSON value the
preview shows), so a cell counts as changed only when what is on screen changed.
"""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from app.core.exceptions import CleaningValidationError
from app.schemas.cleaning import CleaningOperation
from app.schemas.upload import CellValue
from app.services.cleaner import apply_operation
from app.services.serializers import to_json_safe_cell


@dataclass(frozen=True)
class RowDiff:
    """Where each cleaned row came from and which of its cells differ from the original."""

    origins: np.ndarray  # original row position for each cleaned row
    changed: np.ndarray  # bool [cleaned rows x cleaned columns]
    base_column_index: dict[str, int]  # cleaned column name -> position in the original

    @property
    def row_changed(self) -> np.ndarray:
        if self.changed.size == 0:
            return np.zeros(self.changed.shape[0], dtype=bool)
        return self.changed.any(axis=1)

    @property
    def changed_cell_count(self) -> int:
        return int(self.changed.sum())


def _kept_positions(before: pd.DataFrame, after: pd.DataFrame) -> np.ndarray | None:
    """Positions in ``before`` of the rows ``after`` kept, if ``after`` is an in-order subset of it."""
    if list(before.columns) != list(after.columns) or len(after) > len(before):
        return None
    try:
        before_hash = pd.util.hash_pandas_object(before, index=False).to_numpy()
        after_hash = pd.util.hash_pandas_object(after, index=False).to_numpy()
    except TypeError:
        return None
    kept: list[int] = []
    j = 0
    # Greedy earliest match: with keep-first de-duplication the earliest equal row is the survivor.
    for i, value in enumerate(before_hash):
        if j < len(after_hash) and value == after_hash[j]:
            kept.append(i)
            j += 1
    if j != len(after_hash):
        return None
    return np.asarray(kept, dtype=np.int64)


def trace_row_origins(source: pd.DataFrame, operations: list[CleaningOperation]) -> np.ndarray | None:
    """Original row position of every row the operations produce, or None if it can't be traced."""
    working = source.reset_index(drop=True)
    origins = np.arange(len(working), dtype=np.int64)
    for op in operations:
        try:
            result, _summary = apply_operation(working, op)
        except (CleaningValidationError, ValueError):
            return None
        result = result.reset_index(drop=True)
        if len(result) != len(working):
            kept = _kept_positions(working, result)
            if kept is None:
                return None
            origins = origins[kept]
        working = result
    return origins


def _same_display(a: CellValue, b: CellValue) -> bool:
    """Whether two preview values look the same on screen (5 and 5.0 do; 1 and True don't)."""
    if a is None or b is None:
        return a is None and b is None
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    return type(a) is type(b) and a == b


def compute_row_diff(
    base: pd.DataFrame, cleaned: pd.DataFrame, operations: list[CleaningOperation]
) -> RowDiff | None:
    """Compare ``cleaned`` with the original ``base`` it was made from, cell by cell."""
    origins = trace_row_origins(base, operations)
    if origins is None or len(origins) != len(cleaned):
        return None

    base_columns = [str(c) for c in base.columns]
    base_column_index = {name: idx for idx, name in reversed(list(enumerate(base_columns)))}
    changed = np.zeros((len(cleaned), cleaned.shape[1]), dtype=bool)
    aligned_base = base.iloc[origins] if len(origins) else base.iloc[0:0]

    for col_pos, name in enumerate(str(c) for c in cleaned.columns):
        base_pos = base_column_index.get(name)
        after_values = cleaned.iloc[:, col_pos].tolist()
        if base_pos is None:
            changed[:, col_pos] = True  # a column the original never had
            continue
        before_values = aligned_base.iloc[:, base_pos].tolist()
        changed[:, col_pos] = [
            not _same_display(to_json_safe_cell(after), to_json_safe_cell(before))
            for after, before in zip(after_values, before_values)
        ]

    return RowDiff(origins=origins, changed=changed, base_column_index=base_column_index)


def original_values(
    diff: RowDiff, base: pd.DataFrame, cleaned_columns: list[str], position: int
) -> dict[str, CellValue]:
    """The original values of the cells that changed in one cleaned row."""
    result: dict[str, CellValue] = {}
    origin = int(diff.origins[position])
    for col_pos in np.flatnonzero(diff.changed[position]):
        name = cleaned_columns[col_pos]
        base_pos = diff.base_column_index.get(name)
        result[name] = None if base_pos is None else to_json_safe_cell(base.iat[origin, base_pos])
    return result


def _search_mask(df: pd.DataFrame, query: str) -> np.ndarray:
    mask = np.zeros(len(df), dtype=bool)
    for col_pos in range(df.shape[1]):
        text = df.iloc[:, col_pos].astype("string")
        mask |= text.str.contains(query, case=False, regex=False, na=False).to_numpy(dtype=bool)
    return mask


def _sort_positions(series: pd.Series, descending: bool) -> np.ndarray:
    """Stable order for one column: numbers as numbers, text case-insensitively, blanks last."""
    values = series.reset_index(drop=True)
    if not (
        pd.api.types.is_numeric_dtype(values)
        or pd.api.types.is_datetime64_any_dtype(values)
        or pd.api.types.is_bool_dtype(values)
    ):
        numeric = pd.to_numeric(values, errors="coerce")
        if values.notna().sum() > 0 and numeric.notna().sum() == values.notna().sum():
            values = numeric
        else:
            values = values.astype("string").str.lower()
    ordered = values.sort_values(ascending=not descending, kind="mergesort", na_position="last")
    return ordered.index.to_numpy(dtype=np.int64)


def select_rows(
    df: pd.DataFrame,
    diff: RowDiff | None,
    *,
    search: str | None = None,
    changed_only: bool = False,
    sort_by: str | None = None,
    descending: bool = False,
) -> np.ndarray:
    """Positions of the rows to show, filtered and sorted, before paging."""
    mask = np.ones(len(df), dtype=bool)
    if changed_only:
        mask &= diff.row_changed if diff is not None else np.zeros(len(df), dtype=bool)
    query = (search or "").strip()
    if query:
        mask &= _search_mask(df, query)
    positions = np.flatnonzero(mask)

    if sort_by is not None:
        columns = [str(c) for c in df.columns]
        if sort_by not in columns:
            raise CleaningValidationError(f"Column '{sort_by}' does not exist in the dataset.")
        series = df.iloc[positions, columns.index(sort_by)]
        positions = positions[_sort_positions(series, descending)]
    return positions
