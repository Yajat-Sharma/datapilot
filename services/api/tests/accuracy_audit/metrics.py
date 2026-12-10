"""Pure scoring logic: compare a PipelineResult's real engine output against ground truth.

No engine imports beyond ``to_json_safe_cell`` (the same cell-normalization helper
``app.services.cleaner`` uses), so float precision and NaN/NA representation differences
between the ground truth and the engine's actual output never produce spurious mismatches.

Scoring model (see the resolved-ambiguity notes in task-4-report.md for the reasoning):

- Every :class:`InjectedError` with ``must_not_autofix=False`` ("fixable") is scored against
  ``result.after_df``: the cell at (row, column) either equals ``expected_fix`` (a true
  positive) or it doesn't (a false negative) -- this is the binary check the task brief
  describes. A fixable error with ``column=None`` is a row-level fix (e.g. an exact duplicate
  row that should be dropped entirely); it is scored by checking whether an occurrence of that
  row's original content was removed between ``before_df`` and ``after_df``.
- Every :class:`InjectedError` with ``must_not_autofix=True`` ("protected") must NOT be
  touched. If its cell changed at all, that is counted as a false positive -- but only against
  ``data_preservation_rate``, never against recall (per the brief: "a changed cell is a false
  positive on data_preservation_rate, not recall").
- Any cell that is not recorded as an injected error at all, but changed between ``before_df``
  and ``after_df`` anyway, counts toward ``incorrectly_modified_valid_values`` -- a second,
  separate measure of unwanted modification, over cells the ground truth never flagged at all
  (as opposed to the protected cells above, which the ground truth explicitly flagged as
  "leave alone").
"""

from dataclasses import dataclass

import pandas as pd

from app.services.serializers import to_json_safe_cell
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError
from tests.accuracy_audit.pipeline_runner import PipelineResult

_MISSING = object()


@dataclass(frozen=True)
class AccuracyMetrics:
    dataset_name: str
    rows: int
    columns: int
    errors_injected: int
    issues_detected: int
    true_positives: int
    false_negatives: int
    false_positives: int
    correctly_cleaned: int
    incorrectly_modified_valid_values: int
    precision: float
    recall: float
    f1: float
    exact_correction_accuracy: float
    false_positive_rate: float
    data_preservation_rate: float
    quality_score_before: float
    quality_score_after: float
    elapsed_seconds: float
    peak_memory_bytes: int


def _build_row_alignment(before_df: pd.DataFrame, after_df: pd.DataFrame) -> list[int | None]:
    """Map each `before_df` row position to its corresponding `after_df` row position.

    `error.row` and the valid-value scan below are both recorded/iterated against `before_df`'s
    original row positions. But the only row-count-changing operation in the engine,
    `recipe_runtime.remove_duplicate_rows`, does `drop_duplicates(keep="first").reset_index(drop=True)`
    -- so once any row earlier than `error.row` is dropped, every later row's position in
    `after_df` shifts down, and a naive `after_df.iloc[error.row]` silently reads the wrong row.

    When no rows were removed (the common case), this is the identity mapping. When rows were
    removed, this mirrors `drop_duplicates(keep="first")`'s own logic directly on `before_df`
    (`before_df.duplicated(keep="first")` marks exactly the rows that call would drop) to recover
    which original row ended up at which new position. If the actual row-count change doesn't
    match what that mirrored logic predicts -- i.e. some row-count-changing behavior this model
    doesn't account for occurred -- every row is reported as unaligned (`None`) rather than
    guessing at a mapping that could be wrong.
    """
    if len(before_df) == len(after_df):
        return list(range(len(before_df)))

    dup_mask = before_df.duplicated(keep="first").to_numpy()
    survivor_count = int((~dup_mask).sum())
    if survivor_count != len(after_df):
        return [None] * len(before_df)

    mapping: list[int | None] = []
    next_position = 0
    for is_duplicate in dup_mask:
        if is_duplicate:
            mapping.append(None)
        else:
            mapping.append(next_position)
            next_position += 1
    return mapping


def _cell(df: pd.DataFrame, row: int, column: str):
    """The normalized value of df.loc[row, column], or _MISSING if out of range."""
    if row is None or row < 0 or row >= len(df) or column not in df.columns:
        return _MISSING
    return to_json_safe_cell(df.iloc[row][column])


def _row_tuple_count(df: pd.DataFrame, row: int) -> int:
    """How many rows in df share the exact (normalized) content of df's own row `row`."""
    if row < 0 or row >= len(df):
        return 0
    target = tuple(to_json_safe_cell(v) for v in df.iloc[row].tolist())
    count = 0
    for _, values in df.iterrows():
        if tuple(to_json_safe_cell(v) for v in values.tolist()) == target:
            count += 1
    return count


def _row_level_fix_applied(before_df: pd.DataFrame, after_df: pd.DataFrame, row: int) -> bool:
    """True if an occurrence of `before_df`'s row `row` content was removed in `after_df`.

    Used for fixable, column=None errors (e.g. "this exact-duplicate row should be dropped").
    Row positions are not stable across row-dropping operations (duplicate removal resets the
    index), so this compares row *content*, not position, in the cleaned output.
    """
    if row < 0 or row >= len(before_df):
        return False
    target = tuple(to_json_safe_cell(v) for v in before_df.iloc[row].tolist())
    before_count = sum(
        1 for _, values in before_df.iterrows()
        if tuple(to_json_safe_cell(v) for v in values.tolist()) == target
    )
    after_count = sum(
        1 for _, values in after_df.iterrows()
        if tuple(to_json_safe_cell(v) for v in values.tolist()) == target
    )
    return after_count < before_count


def score(gt: GroundTruth, result: PipelineResult) -> AccuracyMetrics:
    before_df = result.before_df
    after_df = result.after_df
    # `error.row` and the valid-value scan below both index into `before_df`'s original row
    # positions; `row_alignment[row]` translates that into `after_df`'s position (or None if
    # that row didn't survive), so a row dropped earlier in the frame never causes a later
    # row's lookup to silently read an unrelated row. See _build_row_alignment's docstring.
    row_alignment = _build_row_alignment(before_df, after_df)

    def after_row_position(row: int) -> int | None:
        if row < 0 or row >= len(row_alignment):
            return None
        return row_alignment[row]

    fixable = [e for e in gt.errors if not e.must_not_autofix]
    protected = [e for e in gt.errors if e.must_not_autofix]

    true_positives = 0
    false_negatives = 0
    issues_detected = 0

    for error in fixable:
        if error.column is not None:
            before_val = _cell(before_df, error.row, error.column)
            after_val = _cell(after_df, after_row_position(error.row), error.column)
            expected = to_json_safe_cell(error.expected_fix)
            detected = after_val is _MISSING or after_val != before_val
            correct = after_val is not _MISSING and after_val == expected
        else:
            correct = _row_level_fix_applied(before_df, after_df, error.row)
            detected = correct
        if detected:
            issues_detected += 1
        if correct:
            true_positives += 1
        else:
            false_negatives += 1

    false_positives = 0  # must_not_autofix cells that got changed anyway (data preservation)
    for error in protected:
        # Only column-level must_not_autofix errors occur in the fixtures; row-level (column is
        # None) protected errors are not produced by any generator today.
        if error.column is None:
            continue
        before_val = _cell(before_df, error.row, error.column)
        after_val = _cell(after_df, after_row_position(error.row), error.column)
        if after_val is _MISSING or after_val != before_val:
            false_positives += 1

    error_cells = {(e.row, e.column) for e in gt.errors if e.column is not None}
    incorrectly_modified_valid_values = 0
    scanned_non_error_cells = 0
    common_columns = [c for c in before_df.columns if c in after_df.columns]
    for row in range(len(before_df)):
        after_position = after_row_position(row)
        if after_position is None:
            # Row was removed (or its alignment is unknown) -- not a "valid value" question,
            # and already accounted for by the row-level duplicate-removal scoring above.
            continue
        for column in common_columns:
            if (row, column) in error_cells:
                continue
            scanned_non_error_cells += 1
            before_val = to_json_safe_cell(before_df.iloc[row][column])
            after_val = to_json_safe_cell(after_df.iloc[after_position][column])
            if before_val != after_val:
                incorrectly_modified_valid_values += 1

    correctly_cleaned = true_positives
    errors_injected = len(gt.errors)
    fixable_count = len(fixable)
    protected_count = len(protected)

    precision = (
        true_positives / (true_positives + false_positives)
        if (true_positives + false_positives) > 0
        else 1.0
    )
    recall = true_positives / fixable_count if fixable_count > 0 else 1.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    exact_correction_accuracy = correctly_cleaned / fixable_count if fixable_count > 0 else 1.0
    false_positive_rate = false_positives / protected_count if protected_count > 0 else 0.0

    preserved_total = protected_count + scanned_non_error_cells
    data_preservation_rate = (
        1.0
        if preserved_total == 0
        else 1.0 - (false_positives + incorrectly_modified_valid_values) / preserved_total
    )

    return AccuracyMetrics(
        dataset_name=gt.dataset_name,
        rows=len(before_df),
        columns=len(before_df.columns),
        errors_injected=errors_injected,
        issues_detected=issues_detected,
        true_positives=true_positives,
        false_negatives=false_negatives,
        false_positives=false_positives,
        correctly_cleaned=correctly_cleaned,
        incorrectly_modified_valid_values=incorrectly_modified_valid_values,
        precision=precision,
        recall=recall,
        f1=f1,
        exact_correction_accuracy=exact_correction_accuracy,
        false_positive_rate=false_positive_rate,
        data_preservation_rate=data_preservation_rate,
        quality_score_before=result.before_profile.quality_score,
        quality_score_after=result.after_profile.quality_score,
        elapsed_seconds=result.elapsed_seconds,
        peak_memory_bytes=result.peak_memory_bytes,
    )
