"""Shared JSON-safe DataFrame cell and preview serialization helpers."""

import math
from datetime import date, datetime

import numpy as np
import pandas as pd

from app.schemas.upload import CellValue


def to_json_safe_cell(value: object) -> CellValue:
    """Convert Pandas/NumPy/datetime values (including NaN/Inf) into JSON-safe primitives."""
    if value is None:
        return None
    if isinstance(value, (pd.Timestamp, datetime, date)):
        if pd.isna(value):
            return None
        return value.isoformat()
    if isinstance(value, (np.floating, float)):
        float_val = float(value)
        if math.isnan(float_val) or math.isinf(float_val):
            return None
        return float_val
    if isinstance(value, (np.bool_, bool)):
        return bool(value)
    if isinstance(value, np.generic):
        return value.item()
    if pd.isna(value):
        return None
    if isinstance(value, (str, int)):
        return value
    return str(value)


def dataframe_to_preview_rows(df: pd.DataFrame, limit: int = 10) -> list[dict[str, CellValue]]:
    """Serialize the first `limit` rows of a DataFrame into JSON-safe dictionaries."""
    columns = [str(col) for col in df.columns.tolist()]
    preview_df = df.head(limit)
    rows: list[dict[str, CellValue]] = []
    for tuple_row in preview_df.itertuples(index=False, name=None):
        rows.append(
            {col: to_json_safe_cell(val) for col, val in zip(columns, tuple_row)}
        )
    return rows
