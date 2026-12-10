"""Benchmark CLI for the cleaning-accuracy audit.

Runs the real DataPilot cleaning engine (via ``pipeline_runner.run_pipeline``) against every
fixture dataset produced by ``generators.py``/``large_generators.py``, scores each run against
its ground truth (via ``metrics.score``), writes the collected :class:`AccuracyMetrics` as a
JSON list to ``OUTPUT_PATH``, and prints a one-line-per-dataset summary table to stdout.

Usage:
    python -m tests.accuracy_audit.run_benchmark [--include-500k]
"""

import argparse
import dataclasses
import json
from pathlib import Path

from tests.accuracy_audit.generators import (
    make_all_missing_column_dataset,
    make_clean_dataset,
    make_data_types_dataset,
    make_dates_dataset,
    make_duplicates_dataset,
    make_formatting_dataset,
    make_missing_values_dataset,
    make_mixed_quality_dataset,
    make_outliers_dataset,
    make_realworld_dataset,
)
from tests.accuracy_audit.large_generators import make_large_dataset
from tests.accuracy_audit.metrics import AccuracyMetrics, score
from tests.accuracy_audit.pipeline_runner import run_pipeline

# Relative to this file's own directory, so this works regardless of the caller's cwd.
OUTPUT_PATH = Path(__file__).resolve().parent / "benchmark_results.json"

# Each entry is a zero-arg callable returning (df, ground_truth), matched 1:1 against the
# dataset names the brief expects in the printed summary table.
_SMALL_DATASET_FACTORIES = [
    ("clean", make_clean_dataset),
    ("missing_values", make_missing_values_dataset),
    ("all_missing_column", make_all_missing_column_dataset),
    ("duplicates", make_duplicates_dataset),
    ("dates", make_dates_dataset),
    ("data_types", make_data_types_dataset),
    ("formatting", make_formatting_dataset),
    ("outliers", make_outliers_dataset),
    ("mixed_quality", make_mixed_quality_dataset),
    ("students", lambda: make_realworld_dataset("students")),
    ("sales", lambda: make_realworld_dataset("sales")),
    ("employees", lambda: make_realworld_dataset("employees")),
    ("customers", lambda: make_realworld_dataset("customers")),
]

_LARGE_LABELS_AND_ROW_COUNTS = [("large_10k", 10_000), ("large_100k", 100_000)]
_LARGE_500K_LABEL_AND_ROW_COUNT = ("large_500k", 500_000)


def _run_one(df, gt) -> AccuracyMetrics:
    result = run_pipeline(df)
    return score(gt, result)


def main(include_500k: bool = False) -> list[AccuracyMetrics]:
    # (printed-summary label, metrics) pairs. The label is only for the stdout table -- it
    # disambiguates the two (or three) large-dataset runs, whose GroundTruth.dataset_name is
    # "large" regardless of row count. The JSON written to OUTPUT_PATH is unaffected: it holds
    # the AccuracyMetrics dataclasses as-is, dataset_name included.
    labeled_metrics: list[tuple[str, AccuracyMetrics]] = []

    for label, factory in _SMALL_DATASET_FACTORIES:
        df, gt = factory()
        labeled_metrics.append((label, _run_one(df, gt)))

    for label, row_count in _LARGE_LABELS_AND_ROW_COUNTS:
        df, gt = make_large_dataset(row_count)
        labeled_metrics.append((label, _run_one(df, gt)))

    if include_500k:
        label, row_count = _LARGE_500K_LABEL_AND_ROW_COUNT
        df, gt = make_large_dataset(row_count)
        labeled_metrics.append((label, _run_one(df, gt)))

    metrics = [m for _label, m in labeled_metrics]
    OUTPUT_PATH.write_text(json.dumps([dataclasses.asdict(m) for m in metrics], indent=2) + "\n")

    _print_summary(labeled_metrics)
    return metrics


def _print_summary(labeled_metrics: list[tuple[str, AccuracyMetrics]]) -> None:
    header = (
        f"{'dataset':<20} {'rows':>8} {'errors':>7} {'tp':>5} {'fn':>5} {'fp':>5} "
        f"{'precision':>9} {'recall':>7} {'f1':>7} {'data_pres':>9} {'elapsed_s':>9}"
    )
    print(header)
    print("-" * len(header))
    for label, m in labeled_metrics:
        print(
            f"{label:<20} {m.rows:>8} {m.errors_injected:>7} {m.true_positives:>5} "
            f"{m.false_negatives:>5} {m.false_positives:>5} {_rate(m.precision):>9} "
            f"{_rate(m.recall):>7} {_rate(m.f1):>7} {_rate(m.data_preservation_rate):>9} "
            f"{m.elapsed_seconds:>9.3f}"
        )


def _rate(value: float | None) -> str:
    """A rate for the summary table; None (zero denominator) prints as n/a, never 0 or 1."""
    return "n/a" if value is None else f"{value:.3f}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the DataPilot cleaning-accuracy benchmark.")
    parser.add_argument(
        "--include-500k",
        action="store_true",
        help="Also run the 500k-row large dataset (slow; off by default).",
    )
    args = parser.parse_args()
    main(include_500k=args.include_500k)
