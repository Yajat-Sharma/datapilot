"""Write a cleaned DataFrame as an Excel (.xlsx) workbook carrying the DataPilot logo.

The first sheet holds the data from cell A1 with a bold, frozen header row, so the file opens
ready to filter and re-imports cleanly anywhere; the logo floats beside the header row and
never occupies a cell. A second sheet, "About", repeats the logo with what the file is.
"""

import io
import math
import re
from datetime import date, datetime, time, timezone

import pandas as pd
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.drawing.image import Image
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.brand_logo import datapilot_logo_png

DATA_SHEET = "Cleaned data"
ABOUT_SHEET = "About"
LOGO_PX = 40
MAX_COL_WIDTH = 60
WIDTH_SAMPLE_ROWS = 2000
# Excel keeps 15 significant digits; longer integers (IDs, account numbers) stay as text.
_MAX_EXACT_INT = 10**15
# Control characters are not allowed in .xlsx cell text.
_ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
_HEADER_FONT = Font(bold=True, color="FFFFFF")
_HEADER_FILL = PatternFill("solid", fgColor="1D1D1F")


def _excel_value(value: object) -> object:
    """A value openpyxl stores as data: numbers stay numbers, text is never read as a formula."""
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    try:
        if pd.isna(value):  # type: ignore[arg-type]
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, bool):
        return value
    if hasattr(value, "item") and not isinstance(value, (str, bytes)):
        value = value.item()  # numpy scalar -> Python scalar
    if isinstance(value, pd.Timestamp):
        value = value.to_pydatetime()
    if isinstance(value, datetime) and value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    if isinstance(value, (datetime, date, time)):
        return value
    if isinstance(value, int):
        return value if abs(value) < _MAX_EXACT_INT else str(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    return _ILLEGAL.sub("", str(value))


def _text_cell(ws, value: object, **style) -> WriteOnlyCell:  # type: ignore[no-untyped-def]
    cell = WriteOnlyCell(ws, value=value)
    if isinstance(value, str):
        cell.data_type = "s"  # openpyxl would otherwise store "=..." as a live formula
    for key, val in style.items():
        setattr(cell, key, val)
    return cell


def _logo(anchor: str) -> Image:
    image = Image(io.BytesIO(datapilot_logo_png(128)))
    image.width = image.height = LOGO_PX
    image.anchor = anchor
    return image


def dataframe_to_xlsx(df: pd.DataFrame, title: str) -> bytes:
    """Return the DataFrame as .xlsx bytes: a data sheet plus an "About" sheet, both with the logo."""
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(DATA_SHEET)
    headers = [str(c) for c in df.columns]

    for i, header in enumerate(headers, start=1):
        sample = df.iloc[:WIDTH_SAMPLE_ROWS, i - 1].astype(str) if len(df) else pd.Series([], dtype=str)
        longest = max([len(header), *(len(v) for v in sample)], default=8)
        ws.column_dimensions[get_column_letter(i)].width = min(MAX_COL_WIDTH, max(8, longest + 2))
    ws.freeze_panes = "A2"
    # The logo sits just right of the table's header row, outside every data cell.
    ws.add_image(_logo(f"{get_column_letter(len(headers) + 2)}1"))

    ws.append([_text_cell(ws, h, font=_HEADER_FONT, fill=_HEADER_FILL) for h in headers])
    for row in df.itertuples(index=False, name=None):
        ws.append([_text_cell(ws, _excel_value(v)) for v in row])

    about = wb.create_sheet(ABOUT_SHEET)
    about.column_dimensions["A"].width = 8
    about.column_dimensions["B"].width = 70
    about.add_image(_logo("A1"))
    about.append([None, _text_cell(about, "DataPilot", font=Font(bold=True, size=16))])
    about.append([None, _text_cell(about, title, font=Font(size=12))])
    about.append([])
    about.append([None, _text_cell(about, f"{len(df):,} rows × {len(headers)} columns, on the '{DATA_SHEET}' sheet.")])
    about.append([None, _text_cell(about, f"Created {datetime.now(timezone.utc):%d %b %Y, %H:%M} UTC.")])
    about.append([])
    about.append([None, _text_cell(about, "Made with DataPilot", font=Font(italic=True, color="6E6E73"))])

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
