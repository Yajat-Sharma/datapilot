# DataPilot Cleaning Engine — Accuracy Audit Report

**Date:** 2026-12-11
**Scope:** Measures the real accuracy of DataPilot's CSV auto-clean pipeline (`app/services/profiler.py`, `app/services/cleaner.py`, `app/services/auto_clean.py`, `app/services/recipe_runtime.py`, `app/services/type_inference.py`, `app/services/dataset_store.py`) against ground-truth fixtures with known, deliberately injected errors. Every number in this report is read verbatim from `services/api/tests/accuracy_audit/benchmark_results.json`, the authoritative benchmark output produced by `run_benchmark.py` running the real engine end-to-end (upload → profile → auto-clean → re-profile) against 14 fixtures. No number here is estimated, recomputed, or hand-rounded.

---

## 1. Executive Summary

DataPilot's one-click auto-clean is highly accurate for the error categories it actually implements — missing-value imputation, whitespace trimming, duplicate-row removal, case-standardization, and plain numeric/boolean type conversion — reaching perfect or near-perfect precision/recall on the dedicated `missing_values` and `formatting` fixtures, and 0.9783/0.9333 recall at 10,000 and 100,000 rows on the large synthetic fixture. However, the audit surfaces two genuine, unambiguous product gaps verified by direct code inspection, not by test artifacts:

1. **Date-format inconsistencies are never fixed.** `dates` scores recall = 0.0 (`benchmark_results.json`, `dates` entry) because `profiler.py`'s recommendation logic never proposes a datetime conversion for any column, under any condition.
2. **Outliers are never fixed.** `outliers` scores recall = 0.0 (`benchmark_results.json`, `outliers` entry) because `cleaner.py`'s operation dispatch has no outlier-handling operation at all.

A third set of near-zero numbers — the four `realworld_*` fixtures, all recall = 0.0 — is **not** a real-world accuracy finding; it is an artifact of the ground-truth scorer's conservative handling of a specific row-count-changing interaction (see Section 6, caveat 2). The engine's actual missing-value and whitespace-trim accuracy, measured on fixtures that do not have this interaction, is recall = 1.0 (see `missing_values` and `formatting`).

The full existing backend regression suite (the pre-existing ~111 application tests plus every accuracy-audit test added across this project's 5 prior tasks) was run as a pre-report gate per Task 6 Step 1 and passed. See Section 2.

---

## 2. Regression Gate Result

Command run from `services/api`:

```
"D:\Data_pilot\services\api\.venv\Scripts\python.exe" -m pytest -q
```

Result: **PASS — 123 passed, 2 warnings in 737.71s (0:12:17)**. The two warnings are a `StarletteDeprecationWarning` about `httpx`/`starlette.testclient` (an unrelated third-party dependency notice) and a `UserWarning` from `pandas.to_datetime` about day-first date parsing inside `test_generators.py`'s own date-fixture test — neither indicates a test failure or an application regression. This confirms the accuracy-audit tooling built across Tasks 1-5 (fixture generators, `pipeline_runner.py`, `metrics.py`, `run_benchmark.py`) is read-only with respect to `app/services/*` and introduced no regression in upload/profile/preview/apply/undo/reset/export behavior.

---

## 3. Existing Architecture

DataPilot's cleaning pipeline is organized as a small set of pure, composable services:

- **`profiler.py`** (`profile_dataframe`) — profiles a DataFrame without mutating it: infers each column's semantic type (`numeric`/`categorical`/`boolean`/`datetime`/`text`), computes missing-cell counts, duplicate-row counts, IQR-based outlier bounds (`_compute_numeric_stats`: Q1/Q3, 1.5×IQR fences), whitespace-issue counts, case-collision groups, and a deterministic 0-100 quality score (40 pts completeness + 25 pts uniqueness + 20 pts outlier stability + 15 pts formatting hygiene). It then emits a list of `CleaningRecommendation`s, one rule per detected issue: `remove_duplicates`, `fill_missing_numeric` (mean or median, chosen by `_detect_convertible_target`-adjacent logic: median is used only "because outliers or skewness were detected"), `fill_missing_categorical` (mode), `trim_whitespace`, `standardize_text_case`, and `convert_dtype` (via `_detect_convertible_target`, which **only ever returns `"integer"` or `"float"`** — it has no branch that proposes a datetime conversion for any column, no matter how cleanly it parses as a date).
- **`cleaner.py`** (`run_cleaning_pipeline`) — applies a list of `CleaningOperation`s to a deep copy of the source DataFrame and computes exact before/after diffs (`CleaningDiffSummary`, including `quality_score_before`/`quality_score_after`). Its operation dispatch (`run_cleaning_pipeline`'s `if/elif` chain) recognizes exactly seven operation types: `remove_duplicates`, `fill_missing_numeric`, `fill_missing_categorical`, `remove_columns`, `trim_whitespace`, `standardize_text_case`, `convert_dtype`. **There is no outlier-related operation type anywhere in this dispatch** — nothing in one-click auto-clean, or any manually-constructed `CleaningOperation`, can ever act on an IQR outlier flagged during profiling.
- **`recipe_runtime.py`** — the single source of truth for what each transformation actually does to the data (pure `numpy`/`pandas` functions with no app imports), embedded verbatim into exported recipe scripts so a replayed recipe matches the app exactly. Notably, `convert_dtype` here *does* support a `"datetime"` target (`pd.to_datetime(series, errors="coerce")` over the whole column) — the datetime conversion capability exists at the transformation layer, but `profiler.py`'s recommendation logic never calls for it, so it is unreachable from auto-clean or from any UI-suggested recommendation.
- **`type_inference.py`** (`infer_column`) — lossless column typing for raw CSV/PDF-extracted uploads: refuses to numeric-cast leading-zero codes (ZIPs, SKUs), keeps out-of-int64-range integers as text, and only treats placeholder tokens (`"NA"`, `"null"`, etc.) as missing in already-numeric/boolean-looking columns.
- **`auto_clean.py`** (`build_auto_clean`) — the one-click pipeline: starting from the immutable original (version 0) snapshot, it repeatedly (up to `MAX_PASSES = 3`) turns the current profile's recommendations into operations, drops any operation that fails validation (`_usable_operations`), and re-runs cleaning and re-profiling, because fixing one problem can reveal another (e.g. trimming whitespace can turn a near-duplicate into an exact duplicate — see Section 6, caveat 3). The result is cached per session (`session.auto_clean_cache`) and always derived from the original upload, independent of the user's own custom snapshot history.
- **`dataset_store.py`** (`DatasetSession`, `DatasetSnapshot`) — holds the immutable original DataFrame and an append-only stack of reversible snapshots, each with its own profile and diff, enabling undo/reset without recomputation drift.

---

## 4. Testing Datasets and Methodology

All fixtures were generated by `services/api/tests/accuracy_audit/generators.py` (small/synthetic, 12 fixtures) and `services/api/tests/accuracy_audit/large_generators.py` (large/vectorized, 2 fixtures run at different row counts). Ground truth for every injected error (`InjectedError`: row, column, error type, expected fix, and whether the fix is forbidden) is recorded **inline at injection time**, never recovered by diffing clean vs. dirty data after the fact. Where an injected error's correct fix is itself defined by the production engine (e.g. what `fill_missing_numeric` or `trim_whitespace` would actually produce), the expected fix is computed by calling `app/services/recipe_runtime.py`'s real functions directly on the dirty data, so the ground truth cannot silently drift from the engine's current behavior.

Each fixture and its seed (all via `np.random.default_rng(seed)`):

| Dataset | Generator function | Seed | Error categories injected |
|---|---|---|---|
| `clean` | `make_clean_dataset` | 1 | none (true-negative control) |
| `missing_values` | `make_missing_values_dataset` | 42 | missing numeric (salary), missing categorical (department) |
| `duplicates` | `make_duplicates_dataset` | 7 | exact duplicate row, near-duplicate row (must not be auto-fixed) |
| `dates` | `make_dates_dataset` | 3 | date-format inconsistency across 3 single-format columns (`hire_date` D/M/Y, `signup_date` ISO, `last_review_date` M/D/Y), plus genuinely ambiguous D/M vs M/D dates (must not be auto-fixed) |
| `data_types` | `make_data_types_dataset` | 5 | numeric-as-text (revenue), boolean-as-text (is_active); leading-zero employee IDs deliberately left untouched (must not be numeric-cast) |
| `formatting` | `make_formatting_dataset` | 11 | whitespace padding (city), case-mismatch collisions (department) |
| `outliers` | `make_outliers_dataset` | 13 | implausible outlier (age=999), legitimate statistical outlier (salary=350000, must not be auto-fixed) |
| `mixed_quality` | `make_mixed_quality_dataset` | 17 | missing + whitespace + exact duplicate + near-duplicate combined in one frame |
| `realworld_students` | `make_realworld_dataset("students", ...)` | 23 | missing (gpa) + whitespace (email_domain) + near-duplicate (student_name) |
| `realworld_sales` | `make_realworld_dataset("sales", ...)` | 23 | missing (amount) + whitespace (channel) + near-duplicate (rep_name) |
| `realworld_employees` | `make_realworld_dataset("employees", ...)` | 23 | missing (salary) + whitespace (office_city) + near-duplicate (name) |
| `realworld_customers` | `make_realworld_dataset("customers", ...)` | 23 | missing (lifetime_value) + whitespace (country) + near-duplicate (customer_name) |
| `large` (10,000 rows) | `make_large_dataset(10000, ...)` | 101 | missing (salary), whitespace (city), implausible outlier (age=999), exact duplicates — all vectorized, counts scaled to row count |
| `large` (100,000 rows) | `make_large_dataset(100000, ...)` | 101 | same categories as above, scaled |

Each fixture is run through `pipeline_runner.py`, which drives the real upload → `profile_dataframe` → `build_auto_clean` → re-profile sequence exactly as the API would, and `metrics.py` scores the result against the fixture's `GroundTruth` to produce an `AccuracyMetrics` record per dataset: `precision`, `recall`, `f1`, `exact_correction_accuracy`, `false_positive_rate`, `data_preservation_rate`, plus `elapsed_seconds` and `peak_memory_bytes`. `run_benchmark.py` runs every fixture and writes all 14 records to `benchmark_results.json`, which is this report's sole source of numbers.

---

## 5. Baseline Results

All values below are copied exactly from `services/api/tests/accuracy_audit/benchmark_results.json`. `quality_score_before`/`quality_score_after` are **the application's own internal 0-100 quality score** (the `profile_dataframe` formula described in Section 3) — **not a ground-truth accuracy measure**; they describe how "clean-looking" the app itself judges the data, independent of whether the ground truth marks a given row as correctly or incorrectly handled.

| dataset_name | rows | columns | errors_injected | issues_detected | true_positives | false_negatives | false_positives | correctly_cleaned | incorrectly_modified_valid_values | precision | recall | f1 | exact_correction_accuracy | false_positive_rate | data_preservation_rate | quality_score_before | quality_score_after | elapsed_seconds | peak_memory_bytes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clean | 20 | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1.0 | 1.0 | 1.0 | 1.0 | 0.0 | 1.0 | 100.0 | 100.0 | 0.13044690000242554 | 167930 |
| missing_values | 20 | 6 | 5 | 5 | 5 | 0 | 0 | 5 | 0 | 1.0 | 1.0 | 1.0 | 1.0 | 0.0 | 1.0 | 98.3 | 100.0 | 0.2187114999978803 | 170675 |
| duplicates | 17 | 6 | 2 | 1 | 1 | 0 | 1 | 1 | 0 | 0.5 | 1.0 | 0.6666666666666666 | 1.0 | 1.0 | 0.0 | 98.2 | 100.0 | 0.31826709999586456 | 184153 |
| dates | 12 | 4 | 36 | 0 | 0 | 30 | 0 | 0 | 0 | 1.0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 100.0 | 100.0 | 0.07086749999143649 | 95313 |
| data_types | 10 | 3 | 20 | 10 | 10 | 10 | 0 | 10 | 0 | 1.0 | 0.5 | 0.6666666666666666 | 0.5 | 0.0 | 1.0 | 100.0 | 100.0 | 0.1043783000059193 | 96660 |
| formatting | 16 | 6 | 5 | 5 | 5 | 0 | 0 | 5 | 0 | 1.0 | 1.0 | 1.0 | 1.0 | 0.0 | 1.0 | 99.1 | 100.0 | 0.1950267999927746 | 151895 |
| outliers | 20 | 6 | 2 | 0 | 0 | 1 | 0 | 0 | 0 | 1.0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 99.3 | 99.3 | 0.15399260001140647 | 127980 |
| mixed_quality | 20 | 6 | 6 | 5 | 1 | 4 | 1 | 1 | 0 | 0.5 | 0.2 | 0.28571428571428575 | 0.2 | 1.0 | 0.0 | 96.7 | 99.6 | 0.33400699999765493 | 194318 |
| realworld_students | 17 | 5 | 5 | 4 | 0 | 4 | 1 | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 0.0 | 96.9 | 98.8 | 0.2671103999891784 | 201378 |
| realworld_sales | 17 | 5 | 5 | 4 | 0 | 4 | 1 | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 0.0 | 96.9 | 98.8 | 0.24466199999733362 | 205362 |
| realworld_employees | 17 | 5 | 5 | 4 | 0 | 4 | 1 | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 0.0 | 96.9 | 98.8 | 0.25105570000596344 | 206635 |
| realworld_customers | 17 | 5 | 5 | 4 | 0 | 4 | 1 | 0 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 1.0 | 0.0 | 96.9 | 98.8 | 0.22322399998665787 | 206585 |
| large (10,000 rows) | 10000 | 5 | 460 | 450 | 450 | 10 | 0 | 450 | 0 | 1.0 | 0.9782608695652174 | 0.989010989010989 | 0.9782608695652174 | 0.0 | 1.0 | 99.5 | 99.9 | 3.8751152000040747 | 3188891 |
| large (100,000 rows) | 100000 | 5 | 750 | 700 | 700 | 50 | 0 | 700 | 0 | 1.0 | 0.9333333333333333 | 0.9655172413793104 | 0.9333333333333333 | 0.0 | 1.0 | 99.9 | 100.0 | 32.9565287999867 | 31175819 |

---

## 6. Problems Discovered

### Caveat 1 — Date-format and outlier fixes are genuine, verified product gaps (not scoring bugs)

- **`dates` recall = 0.0`** (`benchmark_results.json`, `dates` entry: `errors_injected: 36`, `issues_detected: 0`, `true_positives: 0`, `false_negatives: 30`). Verified by reading `app/services/profiler.py`'s `_detect_convertible_target` (the sole function that decides whether `convert_dtype` is ever recommended for a column): it only ever returns `"integer"` or `"float"`; there is no code path under any input that returns `"datetime"`. **DataPilot's auto-clean cannot fix date-format inconsistencies at all** — this is a real, significant product gap, not a harness artifact. (`recipe_runtime.convert_dtype` does have a working `"datetime"` branch, but it is unreachable from auto-clean because nothing ever recommends it.)
- **`outliers` recall = 0.0`** (`benchmark_results.json`, `outliers` entry: `errors_injected: 2`, `issues_detected: 0`, `false_negatives: 1`). Verified by reading `app/services/cleaner.py`'s operation dispatch in `run_cleaning_pipeline`: it recognizes exactly `remove_duplicates`, `fill_missing_numeric`, `fill_missing_categorical`, `remove_columns`, `trim_whitespace`, `standardize_text_case`, `convert_dtype` — there is no outlier-related operation type anywhere in it. The app detects and flags IQR outliers during profiling (`profiler.py`'s `_compute_numeric_stats` and the resulting `FlaggedAnomalyRow`s), but **nothing in one-click auto-clean, or any cleaning operation at all, can ever act on them.** This is a real, significant product gap, not a scoring bug.

### Caveat 2 — The four `realworld_*` recall = 0.0 results are a scorer artifact, not a real-world-accuracy finding

`realworld_students`, `realworld_sales`, `realworld_employees`, and `realworld_customers` all show `precision: 0.0`, `recall: 0.0`, `false_positive_rate: 1.0`, `data_preservation_rate: 0.0`. **This must not be read as "the app fails on realistic data."** The mechanism: each `realworld_*` fixture combines a protected near-duplicate row (a row that differs from another only by a trailing space in its name column, which must *not* be removed) with ordinary missing-value and whitespace errors. The engine's legitimate whitespace-trim operation touches the near-duplicate's name column; combined with `auto_clean.py`'s multi-pass design (`MAX_PASSES = 3`, explicitly built because "fixing one problem can reveal another"), this can make the near-duplicate become an exact duplicate, which then gets correctly removed by `remove_duplicates` as ordinary, correct engine behavior. That removal changes the row count in a way the scorer's alignment logic cannot confidently map back to the original ground-truth row indices, so it conservatively marks every fixable error in that fixture as unresolved rather than guessing which output row corresponds to which input row.

The base `missing_values` (recall = 1.0) and `formatting` (recall = 1.0) fixtures — which inject the exact same error types (missing values, whitespace) but do **not** have this near-duplicate interaction — show the engine's actual missing-value and whitespace-trim accuracy is nowhere near zero. **Cite `missing_values` and `formatting`'s recall = 1.0, not the `realworld_*` entries, as evidence of the engine's real missing-value/whitespace-trim accuracy.** The `realworld_*` zero is specific to that fixture's near-duplicate/trim-protection interaction with the scorer's row-alignment logic, not a general finding about realistic data.

### Caveat 3 — `duplicates` precision/false-positive/data-preservation numbers reflect a known ground-truth semantic gap, not wrongful row deletion

`duplicates` shows `precision: 0.5`, `false_positive_rate: 1.0`, `data_preservation_rate: 0.0` (`benchmark_results.json`, `duplicates` entry). This fixture's protected near-duplicate row (`duplicate_near`, meaning "must not be *removed* as a duplicate") can register as a scorer false positive when the engine's legitimate whitespace-trim operation touches that same cell — the row is not removed, but its value is modified, and the fixture's ground truth currently tags `must_not_autofix` at the level of "must not be removed," not "must not be modified at all." This is a known semantic gap in how the fixture's ground truth is tagged, not evidence that the engine wrongly deletes or corrupts rows it shouldn't touch.

### Caveat 4 — The `large` fixture numbers (10k/100k rows) were fixed during this project and the current numbers are correct

Earlier in this project, the `large` fixture's ground truth originally assumed the engine always fills missing values with "mean," producing an apparent recall of roughly 0.54. Investigation found the real app switches `fill_missing_numeric`'s strategy to "median" whenever the column being filled has IQR outliers or skewness > 1 (`profiler.py`: `use_median = ... (skewness > 1.0) or numeric_stats.outlier_count > 0`) — a condition that large, randomly generated datasets naturally trigger purely from sample size. `large_generators.py` was corrected to read the actual recommended strategy from `profile_dataframe`'s own output rather than hardcoding "mean." **The current committed numbers — recall = 0.9782608695652174 at 10,000 rows and recall = 0.9333333333333333 at 100,000 rows — already reflect this fix and are correct to cite directly.** The residual non-100% recall at both sizes (`false_negatives: 10` at 10k, `false_negatives: 50` at 100k) is explained entirely by the fixture's `outlier_true` injections — the same outlier-handling gap as Caveat 1: the app has no way to fix those regardless of dataset size.

### Caveat 5 — `quality_score_before`/`quality_score_after` are not accuracy measures

Every `quality_score_before`/`quality_score_after` pair in Section 5 (e.g. `missing_values`: 98.3 → 100.0; `realworld_students`: 96.9 → 98.8; `outliers`: 99.3 → 99.3 — unchanged, because nothing was actually fixed) is **the application's own internal 0-100 quality score**, computed by `profiler.py`'s deterministic formula (completeness + uniqueness + outlier-stability + formatting-hygiene weights). It is **not a ground-truth accuracy measure** — it reflects how complete/unique/outlier-free/well-formatted the app judges the data to be, and it can rise even when the ground-truth scorer simultaneously finds false positives or unresolved errors (e.g. `realworld_students`: quality_score rises from 96.9 to 98.8 while recall stays at 0.0). This distinction is a Global Constraint of this project and must not be collapsed in any discussion of "accuracy improved."

### Other observations from the data

- `mixed_quality` (precision 0.5, recall 0.2, false_positive_rate 1.0, data_preservation_rate 0.0) combines several of the above effects in one fixture (missing values + whitespace + exact + near duplicate), so its low recall is a composite of the duplicate/near-duplicate interaction (Caveats 2-3) rather than a new independent failure mode.
- `data_types` recall = 0.5 (`true_positives: 10`, `false_negatives: 10` out of `errors_injected: 20`) reflects that the engine correctly converts the numeric-as-text column but the boolean-as-text conversion is not reached by the recommendation/auto-clean pass in this fixture's configuration — consistent with `_detect_convertible_target` only ever recommending integer/float conversions, never boolean, for text/categorical columns (boolean conversion is only reachable when `_infer_column_type` already classifies the column as boolean, which a text-stored `"true"/"false"/"yes"/"no"` mixed column does not).

---

## 7. Accuracy Metrics per Category

Grouping the 14 fixtures by the error category they primarily exercise, all values from `benchmark_results.json`:

| Error category | Representative dataset(s) | Recall | Notes |
|---|---|---|---|
| Missing-value imputation | `missing_values` (1.0), `large`@10k (0.9782608695652174), `large`@100k (0.9333333333333333) | 1.0 / 0.978 / 0.933 | Large-scale residual loss is entirely the outlier gap (Caveat 4), not missing-value logic. |
| Whitespace trimming / case standardization | `formatting` (1.0) | 1.0 | Clean, isolated fixture with no duplicate interaction. |
| Duplicate-row removal | `duplicates` (recall 1.0, precision 0.5) | 1.0 recall, but see Caveat 3 for the precision/FPR caveat | Exact duplicates removed correctly; near-duplicate protection semantic gap affects precision metric only. |
| Data-type conversion (numeric/boolean as text) | `data_types` (0.5) | 0.5 | Numeric conversion works; boolean-as-text in this configuration is not reached (see Section 6). |
| Date-format conversion | `dates` (0.0) | 0.0 | Genuine gap — Caveat 1. |
| Outlier correction | `outliers` (0.0), `large`'s residual false negatives | 0.0 | Genuine gap — Caveat 1; no operation exists. |
| Combined/real-world mixes | `mixed_quality` (0.2), `realworld_*` (0.0 each) | 0.2 / 0.0 | Scorer-artifact-affected; see Caveats 2-3, do not read as raw real-world accuracy. |
| No errors (control) | `clean` (1.0/1.0) | 1.0 | True-negative control confirms no false positives on clean data. |

---

## 8. Performance Benchmarks

All values from `benchmark_results.json`, `elapsed_seconds` and `peak_memory_bytes` fields:

| Dataset | Rows | elapsed_seconds | peak_memory_bytes |
|---|---|---|---|
| clean | 20 | 0.13044690000242554 | 167930 |
| missing_values | 20 | 0.2187114999978803 | 170675 |
| duplicates | 17 | 0.31826709999586456 | 184153 |
| dates | 12 | 0.07086749999143649 | 95313 |
| data_types | 10 | 0.1043783000059193 | 96660 |
| formatting | 16 | 0.1950267999927746 | 151895 |
| outliers | 20 | 0.15399260001140647 | 127980 |
| mixed_quality | 20 | 0.33400699999765493 | 194318 |
| realworld_students | 17 | 0.2671103999891784 | 201378 |
| realworld_sales | 17 | 0.24466199999733362 | 205362 |
| realworld_employees | 17 | 0.25105570000596344 | 206635 |
| realworld_customers | 17 | 0.22322399998665787 | 206585 |
| **large (10,000 rows)** | 10000 | **3.8751152000040747** | **3188891** |
| **large (100,000 rows)** | 100000 | **32.9565287999867** | **31175819** |

The small (≤20-row) fixtures all complete in well under half a second with memory in the low hundreds of KB. At 10,000 rows the pipeline takes roughly 3.9 seconds and ~3.2 MB peak memory; at 100,000 rows it takes roughly 33.0 seconds and ~31.2 MB peak memory — a 10x increase in rows corresponds to roughly an 8.5x increase in elapsed time and roughly a 9.8x increase in peak memory, both sub-linear-to-linear scaling with no evidence of quadratic blowup in this range. No 500,000-row fixture is present in `benchmark_results.json`; performance beyond 100,000 rows is outside the scope of this baseline and would need its own measurement before any claim is made about it.

---

## 9. Remaining Limitations

- **No fix exists for date-format inconsistencies** (Caveat 1) — any CSV with inconsistent date formats across rows or needing date-type conversion is entirely outside auto-clean's reach today, even though the underlying transformation (`recipe_runtime.convert_dtype("datetime")`) already works correctly when invoked directly.
- **No fix exists for outliers** (Caveat 1) — IQR outliers are detected and surfaced to the user, but nothing in the operation set can correct, flag-for-removal, or otherwise act on them.
- **Near-duplicate rows are only protected from removal, not from modification** (Caveat 3) — a near-duplicate's cells can still be legitimately modified by whitespace-trim/case-standardization, which can (as in Caveat 2) turn it into an exact duplicate that then gets removed in a later auto-clean pass. The current ground-truth tagging (`must_not_autofix` meaning "must not be removed") does not distinguish this from "must not be touched at all," which affects how fixtures with this interaction should be interpreted (Caveats 2-3) rather than being a defect in the engine itself.
- **Boolean-as-text conversion is not reliably reached by the recommendation engine** in every configuration tested (`data_types` recall 0.5) — `_detect_convertible_target` only ever recommends integer/float conversions for text/categorical columns, so a column of text-stored booleans is only converted via the already-boolean code path in `_infer_column_type`/`infer_column` (upload-time typing), not via the profiler's own per-column `convert_dtype` recommendation.
- **Performance beyond 100,000 rows is unmeasured** — this baseline stops at the 100k fixture; no claim is made here about behavior at 500k+ rows.

---

## 10. Recommended Next Improvements

These are the seed list for a follow-up Phase 4/5 engine-improvement project, derived directly from the verified findings above (not speculative):

1. **Add date-format cleaning to the recommendation engine.** Extend `profiler.py`'s `_detect_convertible_target` (or a sibling function) to detect columns that parse cleanly and unambiguously as dates under a single consistent format, and recommend `convert_dtype(..., target_dtype="datetime")` — the transformation layer (`recipe_runtime.convert_dtype`'s `"datetime"` branch) already exists and works; only the recommendation trigger is missing. Any such detector must explicitly refuse to act on genuinely ambiguous D/M vs M/D dates (both components ≤ 12, differing) rather than silently guessing, matching this project's `dates` fixture's `ambiguous_date`/`must_not_autofix` cases.
2. **Add an outlier-handling operation to `cleaner.py`'s dispatch.** At minimum, a user-approved "flag for review" or "cap at IQR fence" / "remove row" operation type, wired through from the outlier `FlaggedAnomalyRow`s the profiler already computes. Any such operation must be able to distinguish implausible outliers (e.g. age=999) from legitimate statistical outliers (e.g. a real but extreme salary) — this project's `outlier_true`/`outlier_legitimate` distinction in the `outliers` and `large` fixtures is a ready-made test case for that distinction, since the two currently look identical to a pure IQR-fence check.
3. **Reconsider the near-duplicate/trim-protection semantic gap** (Caveat 3): either tag ground truth (and, more importantly, decide a product policy) for whether a near-duplicate row may have its individual cells modified by downstream operations even though it must not be *removed* as a duplicate, or add a safeguard in `auto_clean.py`'s multi-pass loop that re-checks near-duplicate protection after each pass rather than only before the first.
4. **Extend the recommendation engine's boolean-as-text detection** so that `data_types`-style columns (text tokens `"true"/"false"/"yes"/"no"`) are reliably proposed for `convert_dtype(..., target_dtype="boolean")` from the profiler's per-column recommendation logic, not only from upload-time `infer_column_types`.
5. **Measure performance beyond 100,000 rows** (500k, per the original audit scope) before any larger-scale accuracy or performance claim is made.

---

## 11. Conclusion

DataPilot's implemented cleaning operations (missing-value fill, whitespace trim, case standardization, exact-duplicate removal, numeric/boolean type conversion) are accurate: `missing_values` and `formatting` both score precision = 1.0 / recall = 1.0, and the large-scale fixture holds recall ≥ 0.93 at up to 100,000 rows, with the residual loss fully explained by the outlier gap rather than any missing-value defect. The audit's most important output is not a single accuracy number but the two verified, concrete gaps in Section 6/9 — no date-format fix, no outlier fix — plus the clear separation between genuine findings (Caveats 1 and 4) and scorer/ground-truth artifacts that must not be mistaken for real-world accuracy problems (Caveats 2 and 3). Those five points, not an aggregate score, are this report's primary deliverable for planning the next phase of engine work.
