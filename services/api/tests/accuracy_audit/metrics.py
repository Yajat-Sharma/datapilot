"""Pure scoring logic: compare a PipelineResult's real engine output against ground truth.

No engine imports beyond ``to_json_safe_cell`` (the same cell-normalization helper
``app.services.cleaner`` uses), so float precision and NaN/NA representation differences
between the ground truth and the engine's actual output never produce spurious mismatches.

Scoring model:

- Rows. The engine only ever *drops* rows (``drop_duplicates(keep="first")``, possibly in a
  later auto-clean pass after trimming made two rows identical); it never inserts or reorders
  them. So every ``before_df`` row either survives, at a position that preserves relative
  order, or is gone. :func:`_build_row_alignment` recovers that order-preserving mapping by
  matching row *content* (ignoring cells the ground truth says should change), not by assuming
  any particular number of rows was dropped. If no consistent mapping exists, the alignment is
  reported as failed and the affected cells are **unscored** -- excluded from every count and
  denominator -- rather than silently guessed in either direction.
- Every :class:`InjectedError` with ``must_not_autofix=False`` ("fixable") on a column is scored
  on its surviving cell: equal to ``expected_fix`` is a true positive, anything else (including
  the row being dropped) a false negative. ``issues_detected`` counts only cells the engine
  actually changed. A fixable error with ``column=None`` is a row-level fix (an exact duplicate
  row that should be dropped), scored by whether one occurrence of that row's content was
  removed.
- Every :class:`InjectedError` with ``must_not_autofix=True`` ("protected") must survive
  unchanged. A changed protected cell, or a protected cell whose whole row was removed, is a
  false positive.
- Cells the ground truth never mentions are "valid values". A changed one counts toward
  ``incorrectly_modified_valid_values``; one lost because its row was removed even though that
  row was not an exact duplicate in the input counts toward ``valid_cells_removed``.
- Any rate whose denominator is zero is ``None`` (rendered "n/a"), never a fabricated 1.0/0.0.
- ``expected_fix`` for fill/trim/convert errors is the engine's own intended output (see
  generators.py), so a true positive means "the engine applied its documented fix", not "the
  original pre-corruption value was recovered".

Outlier *detection* is scored separately from correction (no cleaning operation acts on
outliers at all, so an ``outlier_true`` error is a correction false negative by construction).
The detection fields compare the profiler's own IQR fences, as recorded in ``before_profile``,
against the ``outlier_true``/``outlier_legitimate`` ground truth: ``outlier_detection_recall`` is
the share of implausible values flagged, and ``outlier_flag_precision`` the share of all flagged
cells that are implausible values (``None`` on fixtures that inject no outlier ground truth).
Flagged legitimate extremes and flagged ordinary cells are reported as raw counts.
"""

from collections import Counter
from dataclasses import dataclass

import pandas as pd

from app.services.serializers import to_json_safe_cell
from tests.accuracy_audit.ground_truth import GroundTruth
from tests.accuracy_audit.pipeline_runner import PipelineResult

# When the row at the current position doesn't match, look at most this many rows ahead for
# the one that does (only ever up to the number of rows actually dropped).
_ALIGNMENT_LOOKAHEAD = 50
# A mapped row pair must agree on at least this share of its comparable cells; anything lower
# means the alignment is guessing, so it is rejected and the cells are left unscored.
_MIN_ROW_SIMILARITY = 0.5

_OUTLIER_TYPES = ("outlier_true", "outlier_legitimate")


@dataclass(frozen=True)
class AccuracyMetrics:
    dataset_name: str
    rows: int
    columns: int
    errors_injected: int
    # Errors whose outcome could not be determined because the before/after row alignment
    # failed. They are excluded from every count and denominator below.
    unscored_errors: int
    issues_detected: int
    true_positives: int
    false_negatives: int
    false_positives: int
    correctly_cleaned: int
    incorrectly_modified_valid_values: int
    # Rows removed that were not exact duplicates in the input, and the valid cells lost with them.
    unexpected_rows_removed: int
    valid_cells_removed: int
    # Denominator of data_preservation_rate: protected cells plus valid cells whose fate is known.
    scanned_cells: int
    precision: float | None
    recall: float | None
    f1: float | None
    exact_correction_accuracy: float | None
    false_positive_rate: float | None
    data_preservation_rate: float | None
    # Outlier detection (the profiler's IQR flags vs ground truth), independent of correction.
    outlier_true_injected: int
    outlier_true_flagged: int
    outlier_legitimate_injected: int
    outlier_legitimate_flagged: int
    other_cells_flagged_as_outliers: int
    outlier_detection_recall: float | None
    outlier_flag_precision: float | None
    quality_score_before: float
    quality_score_after: float
    elapsed_seconds: float
    peak_memory_bytes: int


def _ratio(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator > 0 else None


def _normalized_columns(df: pd.DataFrame, columns: list) -> dict:
    """Every cell of ``columns`` passed through to_json_safe_cell once, as plain lists."""
    return {c: [to_json_safe_cell(v) for v in df[c].tolist()] for c in columns}


def _build_row_alignment(
    before_cols: dict,
    after_cols: dict,
    n_before: int,
    n_after: int,
    error_cells: set,
) -> list[int | None] | None:
    """Map each ``before_df`` row position to its ``after_df`` position (None = row removed).

    Returns None if no trustworthy mapping can be found.

    Rows are only ever dropped, never inserted or reordered, so the survivors form an
    order-preserving subsequence. This walks both frames in order, comparing each pair on the
    cells the ground truth does NOT expect to change. On a mismatch it looks ahead (no further
    than the number of rows still to be dropped) for the row that best matches the current
    output row; the skipped rows are the dropped ones. If no later row matches better, the
    current row is kept as a survivor with modified cells (picked up later as incorrectly
    modified values). This handles any number of dropped rows, including rows dropped by a later
    auto-clean pass that a single ``drop_duplicates`` on the input would not predict.
    """
    if n_after > n_before:
        return None
    if n_before == n_after:
        return list(range(n_before))

    columns = list(after_cols.keys())

    def similarity(i: int, j: int) -> float:
        anchors = [c for c in columns if (i, c) not in error_cells]
        if not anchors:
            return 1.0
        equal = sum(1 for c in anchors if before_cols[c][i] == after_cols[c][j])
        return equal / len(anchors)

    mapping: list[int | None] = [None] * n_before
    i = j = 0
    while i < n_before and j < n_after:
        budget = (n_before - i) - (n_after - j)  # rows still to be dropped from here on
        current = similarity(i, j)
        if current < 1.0 and budget > 0:
            best_skip, best = 0, current
            for skip in range(1, min(budget, _ALIGNMENT_LOOKAHEAD) + 1):
                candidate = similarity(i + skip, j)
                if candidate > best:
                    best_skip, best = skip, candidate
                    if candidate == 1.0:
                        break
            i += best_skip
        mapping[i] = j
        i += 1
        j += 1

    if j != n_after:
        return None  # some output rows were never matched: the mapping is not consistent
    for i, j in enumerate(mapping):
        if j is not None and similarity(i, j) < _MIN_ROW_SIMILARITY:
            return None
    return mapping


def _outlier_flags(result: PipelineResult) -> set[tuple[int, str]]:
    """(row, column) cells of ``before_df`` outside the profiler's own IQR fences.

    Uses the fences exactly as recorded in ``before_profile`` -- the same rounded bounds
    profiler.py itself uses to build its flagged-row list.
    """
    flags: set[tuple[int, str]] = set()
    before_df = result.before_df
    for column_profile in result.before_profile.columns:
        stats = column_profile.numeric_stats
        if stats is None or stats.outlier_lower_bound is None or stats.outlier_upper_bound is None:
            continue
        if column_profile.name not in before_df.columns:
            continue
        values = pd.to_numeric(before_df[column_profile.name], errors="coerce").to_numpy()
        mask = (values < stats.outlier_lower_bound) | (values > stats.outlier_upper_bound)
        for row in mask.nonzero()[0]:
            flags.add((int(row), column_profile.name))
    return flags


def score(gt: GroundTruth, result: PipelineResult) -> AccuracyMetrics:
    before_df = result.before_df
    after_df = result.after_df
    n_before, n_after = len(before_df), len(after_df)
    common_columns = [c for c in before_df.columns if c in after_df.columns]

    before_cols = _normalized_columns(before_df, list(before_df.columns))
    after_cols = _normalized_columns(after_df, common_columns)
    error_cells = {(e.row, e.column) for e in gt.errors if e.column is not None}

    row_alignment = _build_row_alignment(
        {c: before_cols[c] for c in common_columns}, after_cols, n_before, n_after, error_cells
    )
    alignment_ok = row_alignment is not None

    def before_row(row: int) -> tuple:
        return tuple(before_cols[c][row] for c in before_df.columns)

    # Rows that were exact duplicates in the input: removing one of them is expected behavior,
    # not data loss. Any other removed row is an unexpected removal.
    # Row-content counts are hashed once (not re-scanned per duplicate error). If a column was
    # removed, no output row can equal an input row, so the row-level check below fails safe.
    before_row_counts = Counter(before_row(r) for r in range(n_before))
    after_row_counts = (
        Counter(tuple(after_cols[c][r] for c in before_df.columns) for r in range(n_after))
        if list(before_df.columns) == common_columns
        else None
    )

    removed = (
        {r for r, pos in enumerate(row_alignment) if pos is None} if alignment_ok else set()
    )
    unexpected_removed = {r for r in removed if before_row_counts[before_row(r)] < 2}

    fixable = [e for e in gt.errors if not e.must_not_autofix]
    protected = [e for e in gt.errors if e.must_not_autofix]

    true_positives = false_negatives = issues_detected = unscored = 0
    for error in fixable:
        if error.column is None:
            # Row-level fix (exact duplicate): scored on content, independent of alignment.
            target = before_row(error.row) if 0 <= error.row < n_before else None
            if target is None or after_row_counts is None:
                correct = False
            else:
                correct = after_row_counts[target] < before_row_counts[target]
            if correct:
                issues_detected += 1
                true_positives += 1
            else:
                false_negatives += 1
            continue

        if not alignment_ok or error.column not in after_cols:
            unscored += 1
            continue
        position = row_alignment[error.row]
        if position is None:
            false_negatives += 1  # row gone: the cell was never fixed
            continue
        before_val = before_cols[error.column][error.row]
        after_val = after_cols[error.column][position]
        if after_val != before_val:
            issues_detected += 1
        if after_val == to_json_safe_cell(error.expected_fix):
            true_positives += 1
        else:
            false_negatives += 1

    false_positives = scored_protected = 0
    for error in protected:
        # Only column-level protected errors are produced by the generators today.
        if error.column is None:
            continue
        if not alignment_ok or error.column not in after_cols:
            unscored += 1
            continue
        scored_protected += 1
        position = row_alignment[error.row]
        if position is None:
            false_positives += 1  # the protected cell's whole row was removed
        elif after_cols[error.column][position] != before_cols[error.column][error.row]:
            false_positives += 1

    incorrectly_modified_valid_values = valid_cells_removed = scanned_valid_cells = 0
    if alignment_ok:
        for row in range(n_before):
            position = row_alignment[row]
            if position is None and row not in unexpected_removed:
                continue  # an expected duplicate drop, scored by the row-level check above
            for column in common_columns:
                if (row, column) in error_cells:
                    continue
                scanned_valid_cells += 1
                if position is None:
                    valid_cells_removed += 1
                elif before_cols[column][row] != after_cols[column][position]:
                    incorrectly_modified_valid_values += 1

    scored_fixable = len(fixable) - sum(
        1 for e in fixable if e.column is not None and (not alignment_ok or e.column not in after_cols)
    )
    scanned_cells = scored_protected + scanned_valid_cells
    lost_or_changed = false_positives + incorrectly_modified_valid_values + valid_cells_removed

    precision = _ratio(true_positives, true_positives + false_positives)
    recall = _ratio(true_positives, scored_fixable)
    f1 = _ratio(2 * true_positives, 2 * true_positives + false_positives + false_negatives)
    data_preservation_rate = (
        None if scanned_cells == 0 else 1.0 - lost_or_changed / scanned_cells
    )

    flags = _outlier_flags(result)
    outlier_true = [e for e in gt.errors if e.error_type == "outlier_true"]
    outlier_legit = [e for e in gt.errors if e.error_type == "outlier_legitimate"]
    outlier_true_flagged = sum(1 for e in outlier_true if (e.row, e.column) in flags)
    outlier_legit_flagged = sum(1 for e in outlier_legit if (e.row, e.column) in flags)
    gt_outlier_cells = {(e.row, e.column) for e in gt.errors if e.error_type in _OUTLIER_TYPES}
    other_flagged = len(flags - gt_outlier_cells)

    return AccuracyMetrics(
        dataset_name=gt.dataset_name,
        rows=n_before,
        columns=len(before_df.columns),
        errors_injected=len(gt.errors),
        unscored_errors=unscored,
        issues_detected=issues_detected,
        true_positives=true_positives,
        false_negatives=false_negatives,
        false_positives=false_positives,
        correctly_cleaned=true_positives,
        incorrectly_modified_valid_values=incorrectly_modified_valid_values,
        unexpected_rows_removed=len(unexpected_removed),
        valid_cells_removed=valid_cells_removed,
        scanned_cells=scanned_cells,
        precision=precision,
        recall=recall,
        f1=f1,
        exact_correction_accuracy=_ratio(true_positives, scored_fixable),
        false_positive_rate=_ratio(false_positives, scored_protected),
        data_preservation_rate=data_preservation_rate,
        outlier_true_injected=len(outlier_true),
        outlier_true_flagged=outlier_true_flagged,
        outlier_legitimate_injected=len(outlier_legit),
        outlier_legitimate_flagged=outlier_legit_flagged,
        other_cells_flagged_as_outliers=other_flagged,
        outlier_detection_recall=_ratio(outlier_true_flagged, len(outlier_true)),
        # Only meaningful on fixtures that inject outlier ground truth; elsewhere every flag is a
        # natural extreme of random data that the fixture makes no claim about.
        outlier_flag_precision=(
            _ratio(outlier_true_flagged, len(flags)) if gt_outlier_cells else None
        ),
        quality_score_before=result.before_profile.quality_score,
        quality_score_after=result.after_profile.quality_score,
        elapsed_seconds=result.elapsed_seconds,
        peak_memory_bytes=result.peak_memory_bytes,
    )
