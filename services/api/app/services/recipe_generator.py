"""Generate reproducible, standalone Pandas Python scripts from DataPilot cleaning recipes.

The script embeds the exact source of ``summary_rows`` and ``type_inference`` (how files are
read, including skipped title lines and left-out total rows) and
``recipe_runtime`` (what each step does), the same code the app runs. A replay therefore
reads the file and transforms it exactly as DataPilot did; ``tests/test_recipe_parity.py``
checks this for every operation type.
"""

import inspect
from pathlib import Path

from app.schemas.cleaning import CleaningOperation
from app.services import recipe_runtime, summary_rows, type_inference


def _step_lines(op: CleaningOperation) -> list[str]:
    """Render one cleaning operation as calls into the embedded runtime functions."""
    if op.operation_type == "remove_duplicates":
        return ["    cleaned = remove_duplicate_rows(cleaned)"]
    if op.operation_type == "fill_missing_numeric":
        return [
            f"    cleaned[{col!r}] = fill_missing_numeric(cleaned[{col!r}], {op.strategy!r})"
            for col in op.columns
        ]
    if op.operation_type == "fill_missing_categorical":
        return [
            f"    cleaned[{col!r}] = fill_missing_categorical("
            f"cleaned[{col!r}], {op.strategy!r}, {op.custom_value!r})"
            for col in op.columns
        ]
    if op.operation_type == "remove_columns":
        return [f"    cleaned = cleaned.drop(columns={list(op.columns)!r})"]
    if op.operation_type == "trim_whitespace":
        target = repr(list(op.columns)) if op.columns else "default_text_columns(cleaned)"
        return [
            f"    for _col in {target}:",
            "        cleaned[_col] = trim_whitespace(cleaned[_col])",
        ]
    if op.operation_type == "standardize_text_case":
        style = op.case_style or "most_frequent"
        return [
            f"    cleaned[{col!r}] = standardize_text_case(cleaned[{col!r}], {style!r})"
            for col in op.columns
        ]
    if op.operation_type == "standardize_dates":
        order = op.date_order or "auto"
        return [
            f"    cleaned[{col!r}] = standardize_dates(cleaned[{col!r}], {order!r})"
            for col in op.columns
        ]
    if op.operation_type == "merge_text_values":
        col = op.columns[0]
        return [f"    cleaned[{col!r}] = replace_text_values(cleaned[{col!r}], {dict(op.value_map or {})!r})"]
    if op.operation_type == "convert_dtype":
        col = op.columns[0]
        return [f"    cleaned[{col!r}] = convert_dtype(cleaned[{col!r}], {op.target_dtype!r})"]
    raise ValueError(f"Unsupported operation '{op.operation_type}'.")


def _embedded_module(module: object, title: str) -> list[str]:
    # Imports of DataPilot's own modules are dropped: those modules are embedded earlier in the
    # same script, and the person running it does not have DataPilot installed.
    source = "\n".join(
        line
        for line in inspect.getsource(module).rstrip().splitlines()  # type: ignore[arg-type]
        if not line.startswith("from app.")
    )
    return [
        "",
        "# " + "=" * 76,
        f"# {title} (copied verbatim from DataPilot so the replay matches the app exactly)",
        "# " + "=" * 76,
        source,
    ]


def csv_source_name(filename: str) -> str:
    """Default input path for a recipe: the source itself if it's a CSV, else its CSV export."""
    path = Path(filename)
    return path.name if path.suffix.lower() == ".csv" else f"{path.stem or 'dataset'}.csv"


def generate_pandas_recipe_script(
    filename: str, operations: list[CleaningOperation], keep_total_rows: bool = False
) -> str:
    """Render a runnable Pandas script reproducing the exact applied cleaning steps."""
    lines: list[str] = [
        '"""Auto-generated reproducible DataPilot cleaning recipe.',
        "",
        f"Source file: {filename}",
        f"Steps: {len(operations)}",
        "",
        "Usage: python recipe.py [input.csv] [output.csv]",
        "Reads the file the same way DataPilot does (lossless typing), applies every step in",
        "order, and writes the result. Requires pandas and numpy.",
        '"""',
        "",
        "import sys",
    ]
    lines += _embedded_module(summary_rows, "Total rows")
    lines += _embedded_module(type_inference, "File reading")
    lines += _embedded_module(recipe_runtime, "Cleaning steps")
    lines += [
        "",
        "",
        "# " + "=" * 76,
        "# Recipe",
        "# " + "=" * 76,
        "",
        "",
        "def load_dataset(path: str) -> pd.DataFrame:",
        '    """Read a CSV exactly as DataPilot does on upload."""',
        "    with open(path, 'rb') as handle:",
        "        raw = handle.read()",
        *(
            [
                "    # You kept rows that look like totals when importing, so they are kept here too.",
                "    # Any rows you left out in that review must be deleted from the input file first.",
                "    return read_csv_lossless(path, encoding=detect_text_encoding(raw), keep_total_rows=True)",
            ]
            if keep_total_rows
            else ["    return read_csv_lossless(path, encoding=detect_text_encoding(raw))"]
        ),
        "",
        "",
        "def clean_dataset(df: pd.DataFrame) -> pd.DataFrame:",
        '    """Apply the recorded DataPilot steps without mutating the input DataFrame."""',
        "    cleaned = df.copy(deep=True)",
    ]

    if not operations:
        lines.append("    # No cleaning operations applied yet (returns an exact copy).")
    for idx, op in enumerate(operations, start=1):
        lines.append("")
        lines.append(f"    # Step {idx}: {op.operation_type}")
        lines += _step_lines(op)

    lines += [
        "    return cleaned",
        "",
        "",
        'if __name__ == "__main__":',
        *(
            [f"    # The source was {Path(filename).suffix or 'not a CSV'}: export it as CSV first."]
            if Path(filename).suffix.lower() != ".csv"
            else []
        ),
        f"    source_path = sys.argv[1] if len(sys.argv) > 1 else {csv_source_name(filename)!r}",
        '    output_path = sys.argv[2] if len(sys.argv) > 2 else "cleaned_output.csv"',
        "    result_df = clean_dataset(load_dataset(source_path))",
        "    # Same spreadsheet-safety escaping as DataPilot's default export; drop it for raw values.",
        "    escape_spreadsheet_formulas(result_df).to_csv(output_path, index=False)",
        '    print(f"Saved {len(result_df)} cleaned rows to {output_path}")',
    ]
    return "\n".join(lines) + "\n"
