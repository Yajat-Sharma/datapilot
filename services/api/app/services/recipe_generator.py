"""Generate reproducible, standalone Pandas Python scripts from DataPilot cleaning recipes."""

from app.schemas.cleaning import CleaningOperation


def generate_pandas_recipe_script(filename: str, operations: list[CleaningOperation]) -> str:
    """Render a clean, runnable Pandas script reproducing the exact applied cleaning steps."""
    lines: list[str] = [
        '"""Auto-generated reproducible DataPilot cleaning recipe."""',
        "",
        "import pandas as pd",
        "",
        "",
        "def clean_dataset(df: pd.DataFrame) -> pd.DataFrame:",
        '    """Apply deterministic DataPilot transformations without mutating input df."""',
        "    cleaned = df.copy(deep=True)",
    ]

    if not operations:
        lines.append("    # No cleaning operations applied yet (returns exact original copy).")
        lines.append("    return cleaned")
    else:
        for idx, op in enumerate(operations, start=1):
            lines.append(f"")
            lines.append(f"    # Step {idx}: {op.operation_type}")
            if op.operation_type == "remove_duplicates":
                lines.append("    cleaned = cleaned.drop_duplicates(keep='first').reset_index(drop=True)")
            elif op.operation_type == "fill_missing_numeric":
                for col in op.columns:
                    col_r = repr(col)
                    if op.strategy == "median":
                        lines.append(f"    cleaned[{col_r}] = cleaned[{col_r}].fillna(cleaned[{col_r}].median())")
                    else:
                        lines.append(f"    cleaned[{col_r}] = cleaned[{col_r}].fillna(cleaned[{col_r}].mean())")
            elif op.operation_type == "fill_missing_categorical":
                for col in op.columns:
                    col_r = repr(col)
                    if op.strategy == "mode":
                        lines.append(f"    _modes = cleaned[{col_r}].dropna().mode()")
                        lines.append(f"    if not _modes.empty:")
                        lines.append(f"        cleaned[{col_r}] = cleaned[{col_r}].fillna(_modes.iloc[0])")
                    else:
                        val_r = repr(op.custom_value)
                        lines.append(f"    cleaned[{col_r}] = cleaned[{col_r}].fillna({val_r})")
            elif op.operation_type == "remove_columns":
                cols_r = repr(op.columns)
                lines.append(f"    cleaned = cleaned.drop(columns={cols_r})")
            elif op.operation_type == "trim_whitespace":
                if op.columns:
                    cols_r = repr(op.columns)
                    lines.append(f"    for _col in {cols_r}:")
                else:
                    lines.append("    for _col in cleaned.select_dtypes(include=['object', 'string']).columns:")
                lines.append(
                    "        cleaned[_col] = cleaned[_col].map(lambda v: v.strip() if isinstance(v, str) else v)"
                )
            elif op.operation_type == "standardize_text_case":
                method = "lower" if op.case_style == "lower" else "upper" if op.case_style == "upper" else "title"
                cols_r = repr(op.columns)
                lines.append(f"    for _col in {cols_r}:")
                lines.append(
                    f"        cleaned[_col] = cleaned[_col].map(lambda v: v.{method}() if isinstance(v, str) else v)"
                )
            elif op.operation_type == "convert_dtype":
                col_r = repr(op.columns[0])
                target = op.target_dtype
                if target == "integer":
                    lines.append(f"    cleaned[{col_r}] = pd.to_numeric(cleaned[{col_r}]).astype('Int64')")
                elif target == "float":
                    lines.append(f"    cleaned[{col_r}] = pd.to_numeric(cleaned[{col_r}]).astype('float64')")
                elif target == "datetime":
                    lines.append(f"    cleaned[{col_r}] = pd.to_datetime(cleaned[{col_r}])")
                elif target == "boolean":
                    lines.append(f"    cleaned[{col_r}] = cleaned[{col_r}].astype('boolean')")
                else:
                    lines.append(
                        f"    cleaned[{col_r}] = cleaned[{col_r}].map(lambda v: None if pd.isna(v) else str(v))"
                    )

        lines.append("")
        lines.append("    return cleaned")

    lines.extend(
        [
            "",
            "",
            'if __name__ == "__main__":',
            f"    raw_df = pd.read_csv({repr(filename)})",
            "    result_df = clean_dataset(raw_df)",
            '    result_df.to_csv("cleaned_output.csv", index=False)',
            '    print(f"Saved {len(result_df)} cleaned rows to cleaned_output.csv")',
        ]
    )
    return "\n".join(lines) + "\n"
