# DataPilot Cleaning Engine — Accuracy Audit Report

**Date:** 2026-12-11 (revised after the final whole-branch review; see "Revision note" at the end)
**Scope:** Measures the real accuracy of DataPilot's CSV auto-clean pipeline (`app/services/profiler.py`, `app/services/cleaner.py`, `app/services/auto_clean.py`, `app/services/recipe_runtime.py`, `app/services/type_inference.py`, `app/services/dataset_store.py`) against ground-truth fixtures with known, deliberately injected errors. Every number in this report comes from `services/api/tests/accuracy_audit/benchmark_results.json`, written by `run_benchmark.py` running the real engine end-to-end (profile → auto-clean → re-profile) against 15 fixture runs. Rates are rounded to 3 decimals here for readability; the JSON holds full precision. A rate shown as **n/a** has a zero denominator (e.g. precision when the engine made no change that could be scored) and is deliberately not shown as 0 or 1.

---

## 1. Executive Summary

Where DataPilot's auto-clean has an operation for an error type, it applies that operation exactly as designed. In every fixture, missing-value imputation, whitespace trimming, case standardization, exact-duplicate removal and numeric-as-text conversion matched the engine's own intended output on every injected cell (recall 1.0 for those error types, including 450/450 and 700/700 such errors in the 10,000- and 100,000-row fixtures). "Matched the intended output" is not the same as "restored the original value"; see Section 4.

The audit found four genuine product findings:

1. **A protected near-duplicate row is silently deleted by multi-pass auto-clean.** In `duplicates`, `mixed_quality` and all four `realworld_*` fixtures, a near-duplicate row that differs from another row only by a trailing space gets removed. The first pass trims the whitespace, which makes the row byte-identical to its source. A later pass then drops it as an "exact duplicate". For example, `duplicates` goes from 17 rows to 15 via `remove_duplicates → trim_whitespace → remove_duplicates`. This defeats the separation between exact duplicates (safe to remove) and near-duplicates (must not be auto-removed). In each of these fixtures it shows up as `false_positives: 1`, `false_positive_rate: 1.0` (every protected cell was lost) and one whole row of valid data removed (Section 6, Finding 1).
2. **Date-format inconsistencies are never fixed.** `dates` recall = 0.0. The recommendation logic never proposes a datetime conversion.
3. **Outliers are never corrected.** No cleaning operation acts on outliers, so correction recall is 0.0 *by construction*. Detection is a separate question. The profiler's IQR fences flagged every implausible value injected (detection recall 1.0). They also flagged the legitimate extreme value the same way, plus many ordinary values in large data (Section 6, Finding 3).
4. **Boolean-as-text conversion is never applied.** `data_types` recall = 0.5. The numeric-as-text column (`revenue`) is converted 10/10. The boolean-as-text column (`is_active`) is converted 0/10 and stays `object` dtype after the pipeline runs.

An earlier version of this report attributed the `realworld_*` results to a scorer artifact and called the near-duplicate removal correct engine behavior. Both claims were wrong; see the Revision note.

---

## 2. Regression Gate Result

Command, run from `services/api` with the project's virtualenv Python:

```
python -m pytest -q
```

Result: **PASS — 141 passed, 2 warnings in 49.53s**. That is the pre-existing application tests plus 30 accuracy-audit tests, 18 of them added in the post-review fix wave. Neither warning indicates a failure:

- a `StarletteDeprecationWarning` about `httpx`/`starlette.testclient` (third-party dependency notice);
- a `UserWarning` from `pandas.to_datetime` about day-first parsing, raised inside a date-fixture test.

The accuracy-audit tooling (fixture generators, `pipeline_runner.py`, `metrics.py`, `run_benchmark.py`) only reads `app/services/*`. Nothing under `app/` was modified by this project.

---

## 3. Existing Architecture

DataPilot's cleaning pipeline is organized as a small set of pure, composable services:

- **`profiler.py`** (`profile_dataframe`) profiles a DataFrame without mutating it. It infers each column's semantic type (`numeric`/`categorical`/`boolean`/`datetime`/`text`). It computes missing-cell counts, duplicate-row counts, IQR outlier fences (`_compute_numeric_stats`: Q1/Q3 ± 1.5×IQR), whitespace-issue counts, case-collision groups and a deterministic 0-100 quality score (40 pts completeness + 25 uniqueness + 20 outlier stability + 15 formatting hygiene). It then emits `CleaningRecommendation`s, one rule per detected issue:
  - `remove_duplicates`
  - `fill_missing_numeric`: **median** if the column has any IQR outlier or |skewness| > 1, otherwise mean. Only proposed when the column has at least one non-null value.
  - `fill_missing_categorical` (mode)
  - `trim_whitespace`
  - `standardize_text_case`
  - `convert_dtype`, via `_detect_convertible_target`, which **only ever returns `"integer"` or `"float"`**. It never proposes a datetime or boolean conversion.
- **`cleaner.py`** (`run_cleaning_pipeline`) applies a list of `CleaningOperation`s to a deep copy of the source and computes exact before/after diffs. Its dispatch recognizes exactly seven operation types: `remove_duplicates`, `fill_missing_numeric`, `fill_missing_categorical`, `remove_columns`, `trim_whitespace`, `standardize_text_case`, `convert_dtype`. **There is no outlier operation.**
- **`recipe_runtime.py`** is the single source of truth for what each transformation does (pure `numpy`/`pandas`). Its `convert_dtype` *does* support `"datetime"` and `"boolean"` targets, but nothing in auto-clean ever requests them. `fill_missing_numeric`/`fill_missing_categorical` raise when a column is entirely missing; `cleaner.py` surfaces that as `CleaningValidationError`.
- **`type_inference.py`** (`infer_column`) does lossless upload-time typing. For example, it refuses to numeric-cast leading-zero codes.
- **`auto_clean.py`** (`build_auto_clean`) is the one-click pipeline. Starting from the immutable original, it repeats up to `MAX_PASSES = 3` times:
  - turn the current profile's recommendations into operations;
  - drop any operation that fails validation (`_usable_operations`);
  - re-run cleaning and re-profiling.

  It does this because "fixing one problem can reveal another (trimming spaces can create duplicate rows)". The final output is produced by replaying every pass's operations, in order, on the original. This mechanism is what deletes protected near-duplicates (Finding 1).
- **`dataset_store.py`** holds the immutable original and an append-only stack of reversible snapshots.

---

## 4. Testing Datasets and Methodology

Fixtures come from `services/api/tests/accuracy_audit/generators.py` (13 small fixtures) and `large_generators.py` (one vectorized fixture, run at 10,000 and 100,000 rows). Ground truth for every injected error (`InjectedError`: row, column, error type, expected fix, and whether the cell is *protected*, i.e. must not be changed) is recorded **inline at injection time**, never recovered by diffing afterwards.

**What "expected fix" means. Read this before interpreting any recall number.** For fill, trim and convert errors, `expected_fix` is the engine's *own intended output*. The generators compute it by calling `recipe_runtime.py`'s real functions, with the strategy and target dtype read from the real profiler's recommendation. It is **not** the value the cell held before it was corrupted, even though that value is known. So `missing_values` recall = 1.0 means "the pipeline applied its own documented fill strategy (e.g. the column median) to every missing cell". It does **not** mean "the original values were recovered". This harness measures whether the engine does what it says it does, plus whether it leaves alone what it must not touch. It does not measure whether its chosen strategy is the right one for the data.

These parameters are derived after *all* injections, including appended duplicate rows, through one shared helper (`generators.expected_numeric_fill`, also used by `large_generators.py`), because:

- the mean-vs-median choice depends on the final frame;
- the fill value is computed after the engine's first-pass duplicate removal.

Hardcoding "mean" was a real bug in this harness, found twice (Section 6, "Harness defects found and fixed").

| Dataset | Generator | Seed | Error categories injected |
|---|---|---|---|
| `clean` | `make_clean_dataset` | 1 | none (true-negative control) |
| `missing_values` | `make_missing_values_dataset` | 42 | missing numeric (salary), missing categorical (department) |
| `all_missing_column` | `make_all_missing_column_dataset` | 19 | two entirely empty columns (float NaN, object None), all 24 cells protected; 2 ordinary missing salaries |
| `duplicates` | `make_duplicates_dataset` | 7 | exact duplicate row; near-duplicate row (protected) |
| `dates` | `make_dates_dataset` | 3 | 3 single-format date columns (D/M/Y, ISO, M/D/Y); 6 genuinely ambiguous D/M vs M/D dates (protected) |
| `data_types` | `make_data_types_dataset` | 5 | numeric-as-text (revenue), boolean-as-text (is_active); leading-zero IDs deliberately not flagged |
| `formatting` | `make_formatting_dataset` | 11 | whitespace padding (city), case collisions (department) |
| `outliers` | `make_outliers_dataset` | 13 | implausible outlier (age=999); legitimate extreme salary (protected) |
| `mixed_quality` | `make_mixed_quality_dataset` | 17 | missing + whitespace + exact duplicate + near-duplicate (protected) |
| `realworld_{students,sales,employees,customers}` | `make_realworld_dataset(kind)` | 23 | missing numeric + whitespace + near-duplicate (protected), domain-specific column names |
| `large` (10,000 / 100,000 rows) | `make_large_dataset(n)` | 101 | missing (salary), whitespace (city), implausible outlier (age=999), exact duplicates; counts scaled to n |

The four `realworld_*` fixtures share seed 23 and the same generator, so their rows are corrupted at identical positions with identical structure; only the column names and value domains differ. Their identical results are **one structural observation repeated four times**, not four independent confirmations.

**Scoring (`metrics.py`).** The engine only ever drops rows; it never inserts or reorders them. So the scorer aligns input rows to output rows as an order-preserving subsequence, matching on row content while ignoring the cells the ground truth expects to change. This works for any number of dropped rows, including rows dropped in a later auto-clean pass. If no trustworthy alignment exists, the affected errors are reported as `unscored_errors` and excluded from every count and denominator. They are never silently counted as fixed or unfixed. In this run, `unscored_errors` is 0 for every fixture.

Per-error outcomes:

- A **fixable** cell error is a true positive (TP) if its surviving cell equals `expected_fix`, otherwise a false negative (FN). A dropped row also counts as FN.
- A **protected** cell that changed, or whose row was removed, is a false positive (FP).
- `issues_detected` counts only cells the engine actually changed.
- Outside the ground truth, any changed cell counts as `incorrectly_modified_valid_values`. Cells lost because a non-duplicate row was removed count as `valid_cells_removed`.

Derived rates:

- `data_preservation_rate = 1 − (FP + incorrectly_modified + valid_cells_removed) / scanned_cells`
- `precision = TP / (TP + FP)`
- `recall = TP / scored fixable errors`

**Outlier detection** is scored separately from correction: the profiler's own IQR fences (from `before_profile`) are compared with the `outlier_true`/`outlier_legitimate` ground truth.

---

## 5. Baseline Results

`quality_score_before/after` is **the application's own internal 0-100 score** (Section 3), not a ground-truth accuracy measure.

| dataset | rows | errors | detected | TP | FN | FP | valid cells modified | rows removed unexpectedly | valid cells removed | precision | recall | f1 | FP rate | data preservation | quality before → after |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clean | 20 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | n/a | n/a | n/a | n/a | 1.000 | 100.0 → 100.0 |
| missing_values | 20 | 5 | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 1.000 | 1.000 | 1.000 | n/a | 1.000 | 98.3 → 100.0 |
| all_missing_column | 12 | 26 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 1.000 | 1.000 | 1.000 | 0.000 | 1.000 | 88.6 → 89.4 |
| duplicates | 17 | 2 | 1 | 1 | 0 | 1 | 0 | 1 | 5 | 0.500 | 1.000 | 0.667 | 1.000 | 0.938 | 98.2 → 100.0 |
| dates | 12 | 36 | 0 | 0 | 30 | 0 | 0 | 0 | 0 | n/a | 0.000 | 0.000 | 0.000 | 1.000 | 100.0 → 100.0 |
| data_types | 10 | 20 | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 1.000 | 0.500 | 0.667 | n/a | 1.000 | 100.0 → 100.0 |
| formatting | 16 | 5 | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 1.000 | 1.000 | 1.000 | n/a | 1.000 | 99.1 → 100.0 |
| outliers | 20 | 2 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | n/a | 0.000 | 0.000 | 0.000 | 1.000 | 99.3 → 99.3 |
| mixed_quality | 20 | 6 | 5 | 5 | 0 | 1 | 0 | 1 | 5 | 0.833 | 1.000 | 0.909 | 1.000 | 0.945 | 96.7 → 99.6 |
| realworld_students | 17 | 5 | 4 | 4 | 0 | 1 | 0 | 1 | 4 | 0.800 | 1.000 | 0.889 | 1.000 | 0.938 | 96.9 → 98.8 |
| realworld_sales | 17 | 5 | 4 | 4 | 0 | 1 | 0 | 1 | 4 | 0.800 | 1.000 | 0.889 | 1.000 | 0.938 | 96.9 → 98.8 |
| realworld_employees | 17 | 5 | 4 | 4 | 0 | 1 | 0 | 1 | 4 | 0.800 | 1.000 | 0.889 | 1.000 | 0.938 | 96.9 → 98.8 |
| realworld_customers | 17 | 5 | 4 | 4 | 0 | 1 | 0 | 1 | 4 | 0.800 | 1.000 | 0.889 | 1.000 | 0.938 | 96.9 → 98.8 |
| large (10,000 rows) | 10000 | 460 | 450 | 450 | 10 | 0 | 0 | 0 | 0 | 1.000 | 0.978 | 0.989 | n/a | 1.000 | 99.5 → 99.9 |
| large (100,000 rows) | 100000 | 750 | 700 | 700 | 50 | 0 | 0 | 0 | 0 | 1.000 | 0.933 | 0.966 | n/a | 1.000 | 99.9 → 100.0 |

`errors` counts all injected errors, fixable and protected. For example, `dates` has 30 fixable and 6 protected, and `all_missing_column` has 2 fixable and 24 protected. So FN + TP need not equal `errors`.

---

## 6. Problems Discovered

### Finding 1: Multi-pass auto-clean deletes protected near-duplicate rows (genuine engine finding)

Each of `duplicates`, `mixed_quality` and the four `realworld_*` fixtures contains one near-duplicate row: a copy of another row whose name has one trailing space appended. Under the ground truth it must not be auto-removed. The engine removes it in every case:

- In `duplicates`, the operations are `remove_duplicates → trim_whitespace(name) → remove_duplicates`, and the frame goes from 17 rows to 15. The trim makes the near-duplicate byte-identical to its source row. The next pass's `remove_duplicates` then drops it as an "exact duplicate".
- `mixed_quality` (20 → 18 rows) and each `realworld_*` fixture (17 → 16 rows; operations `trim_whitespace → fill_missing_numeric → trim_whitespace → remove_duplicates`) follow the same sequence.

Measured effect in each of these fixtures:

- `false_positives: 1` and `false_positive_rate: 1.0`: the only protected cell was lost.
- `unexpected_rows_removed: 1`.
- `valid_cells_removed` 5 (6-column fixtures) or 4 (5-column fixtures): the rest of that row's data.
- That loss is the entire gap between `data_preservation_rate` (0.938, or 0.945 for `mixed_quality`) and 1.0.

**Why this is a defect, not correct behavior.** The engine's own duplicate rule is "remove *exact* duplicates". In the uploaded file, the near-duplicate row is not an exact duplicate of anything, and the first pass correctly leaves it alone. It becomes one only because the engine itself rewrote it. The multi-pass loop then treats the engine-created match as if it had been in the user's data. The user is never told that a row which was distinct in their file was merged away.

These fixtures use the mildest possible near-duplicate (whitespace only). The same mechanism applies to any near-duplicate that one of the engine's own normalizations (trim, case standardization) turns into an exact match. Whether such rows *should* be merged is a product decision. It should be an explicit, surfaced decision, not a side effect of re-running recommendations. This is the regression the near-duplicate ground truth exists to catch, and it catches it today.

### Finding 2: Date-format inconsistencies are never fixed (genuine product gap)

`dates`: 30 fixable date cells, `issues_detected: 0`, `true_positives: 0`, recall 0.0. Precision is n/a because the engine changed nothing that could be scored. `profiler.py`'s `_detect_convertible_target`, the only function that decides whether `convert_dtype` is recommended, only ever returns `"integer"` or `"float"`. `recipe_runtime.convert_dtype("datetime")` exists and parses all three single-format columns correctly when called directly (verified by `test_generators.py`'s three date-parse tests), but auto-clean never reaches it. On the positive side, the 6 genuinely ambiguous D/M vs M/D cells were left untouched (`false_positive_rate: 0.0`).

### Finding 3: Outliers are never corrected; detection works but cannot tell implausible from legitimate

- **Correction.** `cleaner.py` has no outlier operation, so every `outlier_true` error is a false negative **by construction**. `outliers` recall = 0.0. This also accounts for *all* of `large`'s false negatives (10 at 10k, 50 at 100k). This number measures the absence of a feature, not the quality of one.
- **Detection**, measured separately against the profiler's IQR fences:

| dataset | implausible values flagged | legitimate extremes flagged | other cells flagged | detection recall | flag precision |
|---|---|---|---|---|---|
| outliers | 1 / 1 | 1 / 1 | 0 | 1.000 | 0.500 |
| large (10,000 rows) | 10 / 10 | — (none injected) | 63 | 1.000 | 0.137 |
| large (100,000 rows) | 50 / 50 | — (none injected) | 676 | 1.000 | 0.069 |

  "Flag precision" is the share of all flagged cells that are injected implausible values. It is n/a for fixtures without outlier ground truth.
  - Every implausible value is flagged.
  - The legitimate extreme salary in `outliers` is flagged the same way, as expected from a pure IQR rule that has no notion of plausibility.
  - In large data, the fences also flag ordinary tail values of the normally distributed salary column (63 and 676 cells, about 0.6-0.7% of rows), so most flags in large files are not errors.
  - Small fixtures flag natural extremes too. For example, two low GPA values in each `realworld_*` fixture are flagged. That flag is what switches their missing-value fill from mean to median.

### Finding 4: Boolean-as-text is never converted (genuine product gap)

`data_types`: recall 0.5. `revenue` (numeric stored as text): 10/10 converted. `is_active` (`"true"/"false"/"yes"/"no"` stored as text): **0/10 converted**; the column is still `object` dtype after the pipeline runs. The profiler infers it as categorical, and `_detect_convertible_target` never proposes a boolean conversion. Leading-zero employee IDs were correctly left as text (`incorrectly_modified_valid_values: 0`).

### Finding 5: All-missing columns are handled safely

This was Review Focus #1, and the new `all_missing_column` fixture covers it. An entirely empty float column and an entirely empty object column did not crash the pipeline and were not given invented values (all 24 protected cells untouched, `false_positive_rate: 0.0`). The ordinary missing salary cells in the same file were still filled (recall 1.0). The `CleaningValidationError` that `recipe_runtime` raises for an all-missing fill is never reached through auto-clean, because `profiler.py` only recommends a fill when the column has at least one non-null value. A direct test (`test_usable_operations_skips_a_fill_on_an_all_missing_column_and_keeps_the_rest`) also confirms the second line of defense: when such a fill is forced into `_usable_operations`, only that operation is dropped and the valid one is kept.

### Harness defects found and fixed during this project (not engine findings)

- **Hardcoded "mean" fill expectation** (fixed twice). The real engine switches `fill_missing_numeric` to median whenever a column has an IQR outlier or |skewness| > 1.
  - `large_generators.py` was fixed first.
  - `generators.py` had the same bug in `make_realworld_dataset` and `make_mixed_quality_dataset`. The engine used median in all five of those fixtures while the ground truth said mean.
  - Both now use the shared `expected_numeric_fill` helper. A parametrized test checks that every missing-numeric expected fix equals what the real pipeline writes.
  - Scored against the old mean-based ground truth with the corrected scorer, `realworld_students` would show TP 2 / FN 2 on its missing+whitespace cells and `mixed_quality` TP 3 / FN 2. The corrected ground truth gives 4/0 and 5/0.
- **Row-alignment fallback fabricated numbers.** The scorer previously only understood rows dropped by a single `drop_duplicates` on the input. When the engine dropped more (Finding 1), it marked every row unaligned. That forced every fixable cell error to FN, counted failed cell lookups as "issues detected" (e.g. `realworld_students` reported 4 detections with 0 true positives), and reported `data_preservation_rate: 0.0` for files where 16 of 17 rows survived and not one valid cell was changed. The order-preserving content alignment described in Section 4 replaces it.
- **Perfect-looking rates on empty denominators.** Precision was reported as 1.0 when TP + FP = 0 (`clean`, `dates`, `outliers`). These rates are now n/a.

### `quality_score_before/after` is not an accuracy measure

The app's own score can rise while the ground truth records a defect. In every `realworld_*` fixture the score rises from 96.9 to 98.8 even though a protected row was deleted. `outliers` stays at 99.3 because nothing was changed.

---

## 7. Accuracy Metrics per Category

| Error category | Fixture evidence | Correction result | Notes |
|---|---|---|---|
| Missing-value imputation (numeric and categorical) | `missing_values` 5/5, `all_missing_column` 2/2, `mixed_quality` 2/2, each `realworld_*` 2/2, `large` 200/200 and 300/300 | recall 1.0 everywhere | "Correct" = engine's own mean/median/mode (Section 4), not the original value. |
| Whitespace trimming | `formatting` 3/3, `mixed_quality` 2/2, each `realworld_*` 2/2, `large` 200/200 and 300/300 | recall 1.0 everywhere | Trimming is also the trigger for Finding 1. |
| Case standardization | `formatting` 2/2 | recall 1.0 | Merged to each group's most frequent spelling. |
| Exact-duplicate removal | `duplicates` 1/1, `mixed_quality` 1/1, `large` 50/50 and 100/100 | recall 1.0 | Exact duplicates are removed correctly. |
| Near-duplicate protection | `duplicates`, `mixed_quality`, 4× `realworld_*` | **failed in 6/6 fixtures** | Finding 1: removed after trimming makes them identical. |
| Numeric-as-text conversion | `data_types` `revenue` 10/10 | recall 1.0 | |
| Boolean-as-text conversion | `data_types` `is_active` 0/10 | recall 0.0 | Finding 4; overall `data_types` recall 0.5. |
| Date-format conversion | `dates` 0/30 | recall 0.0 | Finding 2; 6 ambiguous dates correctly untouched. |
| Outlier correction | `outliers` 0/1, `large` 0/10 and 0/50 | recall 0.0 by construction | No operation exists (Finding 3). |
| Outlier detection (IQR flagging) | `outliers`, `large` | detection recall 1.0; flag precision 0.500 / 0.137 / 0.069 | Flags legitimate extremes and normal tails too. |
| All-missing columns | `all_missing_column` | 24/24 cells correctly left empty | Finding 5. |
| No errors (control) | `clean` | no changes; preservation 1.0 | Precision/recall n/a (nothing to score). |

**On the 10k vs 100k recall difference (0.978 vs 0.933).** This is **not** degradation at scale. Both runs fix 100% of the missing-value, whitespace and exact-duplicate errors (450/450 and 700/700). The only misses are the `outlier_true` injections, which cannot be corrected at any size (Finding 3). The fixture caps each error count separately, so outliers make up a larger share of the injected errors at 100k (50 of 750, 6.7%) than at 10k (10 of 460, 2.2%). Recall falls by exactly that composition change.

---

## 8. Performance Benchmarks

| Dataset | Rows | elapsed_seconds | peak_memory_bytes |
|---|---|---|---|
| clean | 20 | 0.098 | 168,639 |
| missing_values | 20 | 0.184 | 171,531 |
| all_missing_column | 12 | 0.142 | 185,707 |
| duplicates | 17 | 0.194 | 198,311 |
| dates | 12 | 0.048 | 83,627 |
| data_types | 10 | 0.068 | 117,737 |
| formatting | 16 | 0.126 | 155,345 |
| outliers | 20 | 0.081 | 127,255 |
| mixed_quality | 20 | 0.226 | 194,061 |
| realworld_students | 17 | 0.172 | 173,023 |
| realworld_sales | 17 | 0.174 | 174,004 |
| realworld_employees | 17 | 0.173 | 175,541 |
| realworld_customers | 17 | 0.172 | 179,455 |
| **large (10,000 rows)** | 10000 | **2.863** | **3,190,982** |
| **large (100,000 rows)** | 100000 | **23.362** | **29,771,267** |

Small fixtures finish in well under 0.25 s. From 10,000 to 100,000 rows (10× the data), elapsed time grows about 8.2× (2.9 s → 23.4 s) and peak traced memory about 9.3× (≈3.2 MB → ≈29.8 MB). That is roughly linear, with no sign of quadratic blowup in this range.

Caveats:

- **Timings were taken with `tracemalloc` active** for the whole timed region (`pipeline_runner.py`). Allocation tracing adds overhead, so these elapsed times are upper bounds relative to an untraced production run. Peak memory counts only allocations visible to `tracemalloc`.
- Timings vary between runs on the same machine. An earlier run of this benchmark recorded 32.96 s for the 100k fixture.
- Behavior beyond 100,000 rows is unmeasured (`--include-500k` exists but was not run for this report).

---

## 9. Remaining Limitations

- **Near-duplicates can be silently removed by multi-pass auto-clean** (Finding 1). This is an engine defect still present in the app; this project measures it but does not fix it.
- **No date-format fix** (Finding 2), **no outlier correction** (Finding 3), **no boolean-as-text conversion** (Finding 4).
- **Ground truth is partly circular by design.** For fill, trim and convert errors, the expected fix is the engine's own intended output (Section 4). This harness therefore cannot tell whether a chosen strategy (e.g. median imputation) is the *right* one for the data. It only confirms the strategy is applied consistently.
- **Outlier detection is measured only against the IQR rule's own flags** on two fixture families. There is no ground truth for which naturally occurring extremes a user would consider errors.
- **Near-duplicate coverage is whitespace-only.** No fixture tests a near-duplicate that differs by case, by a typo, or in a numeric field. Case-only near-duplicates are likely to hit the same mechanism as Finding 1 via `standardize_text_case`, but this is not measured.
- **The four `realworld_*` fixtures are structurally identical** (Section 4) and should be counted as one observation.
- **All-missing columns are covered only for one numeric and one object column in one small fixture** (Finding 5).
- **Performance beyond 100,000 rows is unmeasured**, and timings include `tracemalloc` overhead (Section 8).

---

## 10. Recommended Next Improvements

Derived from the verified findings above:

1. **Stop multi-pass auto-clean from silently deleting near-duplicates** (Finding 1). Options:
   - Compute the exact-duplicate set once, from the uploaded data, and do not let later passes add `remove_duplicates` for rows that became identical only through the engine's own normalization.
   - Or surface such rows to the user as "became duplicates after cleaning" for explicit approval.

   The `duplicates`, `mixed_quality` and `realworld_*` fixtures will show `false_positives: 0` once this is fixed.
2. **Recommend datetime conversion** for columns that parse cleanly under one consistent format (Finding 2). The `recipe_runtime.convert_dtype("datetime")` path already works. Any detector must refuse genuinely ambiguous D/M vs M/D columns, which the `dates` fixture's protected cells already test.
3. **Recommend boolean conversion** for text columns made entirely of boolean tokens (Finding 4). `data_types`' `is_active` column is a ready test.
4. **Add an outlier-handling operation** (e.g. user-approved "flag for review" / "cap at fence" / "remove row") (Finding 3). Two things need fixing in this harness at the same time:
   - **Correction recall for outliers is 0 by construction today.** Once an operation exists, the `outlier_true` errors need an `expected_fix` defined by that operation's semantics before correction recall means anything.
   - **IQR detection alone cannot separate implausible values from legitimate extremes.** It flagged both in `outliers` and flagged hundreds of ordinary tail values at 100k rows (flag precision 0.069). The `outlier_true`/`outlier_legitimate` fixtures are useful test cases for a smarter detector (e.g. domain plausibility bounds). They are not a ready-made validation of the current one.
5. **Broaden near-duplicate fixtures** (case-only, typo, numeric differences), use independent seeds for the `realworld_*` fixtures, and **measure 500k-row performance** without `tracemalloc` overhead.

---

## 11. Conclusion

DataPilot's implemented operations do what they are designed to do. Every missing-value fill, whitespace trim, case merge, exact-duplicate removal and numeric-as-text conversion in every fixture matched the engine's own intended output, from 10-row fixtures to 100,000 rows, with no valid cell incorrectly modified.

Boolean-as-text conversion, date conversion and outlier correction are not available in auto-clean at all (`data_types` recall 0.5, `dates` 0.0, outlier correction 0.0 by construction). The most important finding is a correctness defect in an existing feature: multi-pass auto-clean deletes near-duplicate rows that its own whitespace trim turned into exact duplicates. It did so in all six fixtures that contain one, without telling the user.

These four findings, not an aggregate accuracy score, are this report's primary deliverable for planning the next phase of engine work.

---

### Revision note

The first version of this report (commit `584913e`) contained errors that the final whole-branch review identified. They are corrected above:

- **The near-duplicate removal was mischaracterized.** It was described as "not removed, only modified" and as "correct engine behavior". It is a genuine engine finding (Finding 1).
- **The `realworld_*` recall of 0.0 was dismissed as a scorer artifact.** It was in fact the product of two real harness bugs: a mean-vs-median ground-truth error, and a row-alignment fallback that fabricated detections and reported 0% data preservation. With both fixed, those fixtures score recall 1.0, precision 0.800, and preservation 0.938. The non-perfect precision and preservation are entirely Finding 1.
- **Type conversion was overclaimed.** "Numeric/boolean type conversion are accurate" was wrong: boolean conversion is 0/10.
- **Precision showed 1.0 on empty denominators.** It is now n/a.
- **The ground-truth circularity was not disclosed.** Section 4 now states it.
- **The 10k→100k recall drop was framed in a way that invited a scaling reading.** Section 7 now explains it as fixture composition.
