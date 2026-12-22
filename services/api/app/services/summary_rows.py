"""Find "Total" / "Subtotal" rows in spreadsheet and PDF tables, so they aren't counted as data.

Reports built in Excel (and the PDFs printed from them) often end with a "Grand Total" row, or
carry "Subtotal" rows between sections. Kept as data they double every sum and average, and
auto-clean then fills their blank category cells, so they look like real records.

A row is treated as a summary row only when its label reads like one AND either
* its numbers add up to the rows above it (the section since the last subtotal, or all data
  rows for a grand total), or
* it sits at the very bottom of the table and its other text cells are blank.
A product called "Total Gym" with a filled-in row therefore stays.
"""

import re

# English, German ("Summe", "Gesamt") and bank-statement ("Statement Summary") labels.
_SUMMARY_LABEL = re.compile(
    r"^\s*(grand\s*total|sub[\s-]*total|totals?|sum|summe|gesamt\w*|insgesamt|(?:statement\s+)?summary)"
    r"\b(?:\s*[:\-–]?.*)?$",
    re.IGNORECASE,
)
# Public so a reader can check a whole column at once before scanning row by row.
SUMMARY_LABEL = _SUMMARY_LABEL
_NUMBER_CLEANUP = re.compile(r"[\s,$€£¥₹]")


def _as_number(cell: str | None) -> float | None:
    if cell is None:
        return None
    text = _NUMBER_CLEANUP.sub("", cell.strip())
    negative = text.startswith("(") and text.endswith(")")
    if negative:
        text = text[1:-1]
    if not text:
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    return -value if negative else value


def _label_cell(row: list[str | None]) -> int | None:
    """Index of the summary label: the first non-empty cell, if it reads like 'Total'."""
    for idx, cell in enumerate(row):
        if cell is not None and cell.strip():
            return idx if _SUMMARY_LABEL.match(cell) and _as_number(cell) is None else None
    return None


def _sums_match(row: list[str | None], label_idx: int, sums: dict[int, float]) -> bool:
    checked = False
    for idx, cell in enumerate(row):
        if idx == label_idx:
            continue
        value = _as_number(cell)
        if value is None:
            continue
        expected = sums.get(idx)
        if expected is None:
            return False
        if abs(value - expected) > max(0.01, abs(expected) * 0.005):
            return False
        checked = True
    return checked


def _other_text_blank(row: list[str | None], label_idx: int) -> bool:
    return all(
        cell is None or not cell.strip() or _as_number(cell) is not None
        for idx, cell in enumerate(row)
        if idx != label_idx
    )


def split_summary_rows(
    body: list[list[str | None]],
) -> tuple[list[list[str | None]], list[list[str | None]]]:
    """Split table body rows into (data rows, summary rows), keeping data rows in order."""
    kept: list[list[str | None]] = []
    removed: list[list[str | None]] = []
    section: dict[int, float] = {}
    grand: dict[int, float] = {}

    last_data = len(body) - 1
    while last_data >= 0 and _label_cell(body[last_data]) is not None:
        last_data -= 1

    for position, row in enumerate(body):
        label_idx = _label_cell(row)
        if label_idx is not None:
            trailing = position > last_data
            if (
                _sums_match(row, label_idx, section)
                or _sums_match(row, label_idx, grand)
                or (trailing and _other_text_blank(row, label_idx) and kept)
            ):
                removed.append(row)
                section = {}
                continue
        kept.append(row)
        for idx, cell in enumerate(row):
            value = _as_number(cell)
            if value is not None:
                section[idx] = section.get(idx, 0.0) + value
                grand[idx] = grand.get(idx, 0.0) + value
    return kept, removed


def summary_rows_note(removed_count: int) -> str | None:
    if removed_count == 0:
        return None
    rows = "row" if removed_count == 1 else "rows"
    return (
        f"Left out {removed_count} total/subtotal {rows} so sums and averages aren't "
        "counted twice."
    )
