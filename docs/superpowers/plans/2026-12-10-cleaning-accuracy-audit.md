# DataPilot Cleaning Accuracy Audit & Benchmark Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a reproducible, ground-truth-based benchmark harness for DataPilot's existing data-cleaning engine (`services/api/app/services/{cleaner,recipe_runtime,profiler,type_inference,auto_clean}.py`), run it to get real precision/recall/F1/accuracy numbers (not the app's internal 0-100 quality score), and produce `DATAPILOT_ACCURACY_AUDIT.md` with baseline results, a prioritized list of real weaknesses, and machine-readable results. This plan covers Phases 1-3 and 7 (baseline) of the user's spec. Phase 4 (engine improvements) is intentionally **out of scope for this plan** and gated behind these findings, per the spec's own rule: "Do not immediately rewrite existing functionality" and "Never fabricate accuracy percentages... without test evidence." Once baseline results exist, a second plan will scope targeted improvements against the specific gaps this harness finds.

**Architecture:** A new, self-contained test-tooling package `services/api/tests/accuracy_audit/` holds (a) synthetic dataset generators that each return a `(dirty_df, ground_truth)` pair with an explicit, typed description of every injected error and the one correct fix for it, (b) a runner that feeds each dirty dataset through the real `profile_dataframe` + `auto_clean.build_auto_clean` pipeline exactly as the API does, (c) a scorer that compares the engine's detections/corrections against ground truth to compute precision/recall/F1/exact-correction-accuracy/false-positive-rate/data-preservation-rate/timing/memory, and (d) a report generator that writes the Markdown audit report and a `benchmark_results.json`. Everything is read-only with respect to `app/services/*` — this plan adds tests and tooling only, no production code changes.

**Tech Stack:** Python 3.11+, pandas, numpy, pytest (existing stack in `services/api`), stdlib `time`/`tracemalloc` for perf metrics, stdlib `json` for machine-readable output.

**Spec:** User's pasted brief, "DataPilot — Comprehensive Data Cleaning Accuracy Audit & Improvement" (2026-12-10, phases 1-3, 6 (baseline-relevant), 7). Phases 4/5 deferred to a follow-up plan; Phase 6's full regression suite already exists in `services/api/tests/` (test_cleaning.py, test_auto_clean.py, test_profiler.py, test_recipe_parity.py, test_datasets_api.py) and is run as a gate here, not rebuilt.

## Global Constraints

- Never modify files under `services/api/app/` in this plan — audit tooling only (spec: "Do not immediately rewrite existing functionality", "Ask before making major architectural changes").
- Every synthetic dataset must ship with a ground-truth sidecar (counts of each injected error type and, where applicable, the exact correct value) generated from the same seed used to dirty it — never hand-authored separately, so corruption and truth cannot drift apart (spec Phase 2: "Maintain a ground-truth copy of every dataset").
- Use the app's own `profile_dataframe` (`app/services/profiler.py`) and `build_auto_clean`/`recommendation_to_operation` (`app/services/auto_clean.py`) to produce detections and corrections — never reimplement cleaning logic in the test harness, or the benchmark measures the harness, not the app.
- Report the app's `quality_score` separately from measured accuracy metrics and label it explicitly as "internal score, not ground-truth accuracy" wherever both appear in the report (spec: "Do not confuse the application's internal quality score with measured cleaning accuracy").
- No real or personal data in any generated dataset; use `numpy.random.default_rng(seed)` with a fixed, recorded seed per dataset for reproducibility (spec: "Do not use personal or sensitive real-world data", "Create reproducible synthetic datasets").
- Large datasets (100k/500k rows) are generated and profiled directly with pandas vectorized ops, never row-by-row Python loops, or generation/profiling time will dominate and make the timing metric meaningless.
- No fabricated numbers anywhere in `DATAPILOT_ACCURACY_AUDIT.md` — every metric in the report must trace to a row in `benchmark_results.json` produced by the runner in this same plan.

## Review Focus

- **All-missing numeric/categorical column**: `fill_missing_numeric`/`fill_missing_categorical` raise `ValueError` when a column is entirely null (`recipe_runtime.py:49`, `:67`). A dataset that includes such a column must confirm the harness treats the resulting `CleaningValidationError` from `auto_clean` as "operation skipped, 0 corrections," not a harness crash. → Task 2 test.
- **Ambiguous date strings** (e.g. `03/04/2025`, could be DD/MM or MM/DD): `convert_dtype`'s `target == "datetime"` branch (`recipe_runtime.py:202`) uses `pd.to_datetime` with no `dayfirst` signal, so it silently picks one interpretation per the pandas/dateutil default rather than abstaining. The date ground-truth dataset must mark these ambiguous rows as "no single correct answer" so the scorer does not count either interpretation as a false positive or a miss. → Task 2 test + Task 4 scorer handling.
- **Near-duplicate (not exact) rows**: `remove_duplicate_rows` only drops exact row matches (`recipe_runtime.py:42`). The duplicate dataset must include near-duplicates (one field differs, e.g. trailing space or typo) with ground truth marking them as "must NOT be auto-removed," so a future engine change that starts fuzzy-matching rows is caught as a regression, not praised as an improvement. → Task 2 test.
- **Leading-zero / ID-like numeric-looking text** ("00501", "SKU007"): both `type_inference.infer_column` (`type_inference.py:54`) and `profiler._detect_convertible_target` (`profiler.py:163`) explicitly refuse to convert these. The formatting/data-type dataset must include such a column with ground truth "must stay text, zeros preserved," and the scorer must flag it as a correctness failure (not just a missed opportunity) if any pipeline step strips the leading zero. → Task 2 test.
- **Legitimate extreme values vs. true outliers**: IQR flags any point outside `Q1-1.5*IQR, Q3+1.5*IQR` (`profiler.py:71-76`) and `auto_clean` has no operation that deletes flagged outliers — but the ground truth must still distinguish "statistically flagged, correctly a real error" (e.g. age = 999) from "statistically flagged, legitimate extreme" (e.g. a real CEO salary in an employee dataset), so precision/recall on outlier *detection* is measured against which flags are actually errors, not just against the IQR math the app already implements. → Task 2 outlier dataset ground truth + Task 4 scorer.

---

## File Structure

```
services/api/tests/accuracy_audit/
  __init__.py
  ground_truth.py          # Task 1: dataclasses describing injected errors + expected fixes
  generators.py            # Task 2: one function per dataset category, returns (df, GroundTruth)
  large_generators.py      # Task 3: 10k/100k/500k row generators (vectorized)
  pipeline_runner.py       # Task 4: runs profiler + auto_clean on a dirty df, times it
  metrics.py               # Task 4: precision/recall/F1/etc. from GroundTruth + pipeline output
  test_generators.py       # Task 2/3: tests that each generator's df matches its own ground truth
  test_pipeline_runner.py  # Task 4: tests pipeline_runner + metrics on a tiny synthetic case
  run_benchmark.py         # Task 5: CLI script — runs every dataset, writes JSON, prints summary
  benchmark_results.json   # Task 5: generated output (committed so the report can cite it)
DATAPILOT_ACCURACY_AUDIT.md  # Task 6: final report (repo root, per spec)
```

---

### Task 1: Ground-truth data model

**Files:**
- Create: `services/api/tests/accuracy_audit/__init__.py` (empty)
- Create: `services/api/tests/accuracy_audit/ground_truth.py`
- Test: `services/api/tests/accuracy_audit/test_generators.py` (started here, extended in Task 2)

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class InjectedError`: fields `row: int`, `column: str | None`, `error_type: str` (one of `"missing"`, `"duplicate_exact"`, `"duplicate_near"`, `"type_mismatch"`, `"whitespace"`, `"case_variant"`, `"outlier_true"`, `"outlier_legitimate"`, `"invalid_value"`, `"ambiguous_date"`), `expected_fix: object | None` (the single correct corrected value, or `None` when `must_not_autofix=True`), `must_not_autofix: bool = False`.
  - `@dataclass(frozen=True) class GroundTruth`: fields `dataset_name: str`, `seed: int`, `errors: list[InjectedError]`, `clean_row_count: int`, `clean_column_count: int`. Method `errors_of_type(self, error_type: str) -> list[InjectedError]`.
- Consumes: nothing (first task).

- [ ] **Step 1: Write the failing test for `GroundTruth.errors_of_type`**

```python
# services/api/tests/accuracy_audit/test_generators.py
from app_test_support.accuracy_audit.ground_truth import GroundTruth, InjectedError

def test_errors_of_type_filters_by_type():
    gt = GroundTruth(
        dataset_name="x", seed=1, clean_row_count=2, clean_column_count=1,
        errors=[
            InjectedError(row=0, column="a", error_type="missing", expected_fix=1.0),
            InjectedError(row=1, column="a", error_type="whitespace", expected_fix="b"),
        ],
    )
    assert [e.row for e in gt.errors_of_type("missing")] == [0]
```

Use the actual import path once Task 1's package location is finalized (see Step 3) — adjust the import line to match.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py::test_errors_of_type_filters_by_type -v`
Expected: FAIL with `ModuleNotFoundError` or `ImportError`.

- [ ] **Step 3: Implement `ground_truth.py`**

Create `services/api/tests/accuracy_audit/__init__.py` (empty) and `services/api/tests/accuracy_audit/ground_truth.py` with the two dataclasses and method from the Interfaces block above. Fix the test's import to `from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError` (matching how other files under `services/api/tests/` import — check `tests/conftest.py` for the existing `sys.path`/package convention and follow it exactly).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py::test_errors_of_type_filters_by_type -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add services/api/tests/accuracy_audit/__init__.py services/api/tests/accuracy_audit/ground_truth.py services/api/tests/accuracy_audit/test_generators.py
git commit -m "test: add ground-truth data model for cleaning accuracy audit"
```

---

### Task 2: Small-dataset generators (categories 1-9 from spec Phase 2)

**Files:**
- Create: `services/api/tests/accuracy_audit/generators.py`
- Modify: `services/api/tests/accuracy_audit/test_generators.py`

**Interfaces:**
- Consumes: `GroundTruth`, `InjectedError` from Task 1 (`tests.accuracy_audit.ground_truth`).
- Produces: one function per category, each `(seed: int = <fixed default>) -> tuple[pd.DataFrame, GroundTruth]`:
  - `make_clean_dataset`
  - `make_missing_values_dataset`
  - `make_duplicates_dataset` (includes exact AND near-duplicates per Review Focus)
  - `make_dates_dataset` (includes unambiguous ISO/DD-MM-YYYY/MM-DD-YYYY rows AND ambiguous rows per Review Focus, each `InjectedError` for an ambiguous row has `must_not_autofix=True`)
  - `make_data_types_dataset` (includes a leading-zero ID column per Review Focus)
  - `make_formatting_dataset` (whitespace + case variants)
  - `make_outliers_dataset` (both `outlier_true` and `outlier_legitimate` per Review Focus)
  - `make_mixed_quality_dataset` (combines several error types in one frame)
  - `make_realworld_dataset(kind: Literal["students","sales","employees","customers"])`
  - All functions build the dirty DataFrame from a clean baseline using `np.random.default_rng(seed)`, record every injected cell as an `InjectedError`, and return `(dirty_df, GroundTruth(...))`.

- [ ] **Step 1: Write failing tests for two representative generators**

```python
def test_missing_values_dataset_matches_ground_truth():
    df, gt = make_missing_values_dataset(seed=42)
    missing_errors = gt.errors_of_type("missing")
    actual_missing = sum(
        1 for e in missing_errors if pd.isna(df.loc[e.row, e.column])
    )
    assert actual_missing == len(missing_errors)
    assert len(missing_errors) > 0

def test_duplicates_dataset_near_duplicates_are_not_exact():
    df, gt = make_duplicates_dataset(seed=7)
    near = gt.errors_of_type("duplicate_near")
    assert near, "fixture must include at least one near-duplicate"
    # a near-duplicate row must differ from its exact-duplicate counterpart by design,
    # i.e. it must not appear in df.duplicated(keep=False) as an exact match
    exact_dup_mask = df.duplicated(keep=False)
    for e in near:
        assert not exact_dup_mask.loc[e.row]
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py -k "missing_values_dataset or near_duplicates" -v`
Expected: FAIL (`ImportError`, generators don't exist yet)

- [ ] **Step 3: Implement the generators in `generators.py`**

One function per Interfaces entry. Each injects errors onto a copy of a clean baseline table it builds first (so `clean_row_count`/`clean_column_count` in `GroundTruth` are well-defined), records every injection as it happens (don't recompute ground truth by diffing afterward — track it inline to avoid a second source of truth). For `make_dates_dataset`, mark a row ambiguous when day and month are both `<= 12` and the two common parses would differ. For `make_outliers_dataset`, pick `outlier_true` values far enough outside `[Q1-1.5*IQR, Q3+1.5*IQR]` to be unambiguous, and `outlier_legitimate` values that are statistically extreme but domain-plausible (e.g., document in a code comment why, per column, a value is "legitimate" — this is a judgment call the ground truth bakes in once).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py -v`
Expected: PASS (all tests, including Task 1's)

- [ ] **Step 5: Commit**

```bash
git add services/api/tests/accuracy_audit/generators.py services/api/tests/accuracy_audit/test_generators.py
git commit -m "test: add synthetic dataset generators with inline ground truth"
```

---

### Task 3: Large-dataset generators (10k / 100k / 500k rows)

**Files:**
- Create: `services/api/tests/accuracy_audit/large_generators.py`
- Modify: `services/api/tests/accuracy_audit/test_generators.py`

**Interfaces:**
- Consumes: same `GroundTruth`/`InjectedError` as Task 1; reuses error-injection helpers factored out of Task 2's `generators.py` if that keeps this file small (extract a small shared `_inject_missing(df, rng, col, frac) -> list[InjectedError]`-style helper into `generators.py` and import it here, rather than duplicating the logic).
- Produces: `make_large_dataset(row_count: int, seed: int = <fixed default>) -> tuple[pd.DataFrame, GroundTruth]`, vectorized (no per-row Python loop over `row_count`), supporting `row_count` in `{10_000, 100_000, 500_000}`.

- [ ] **Step 1: Write the failing test**

```python
def test_large_dataset_row_count_and_vectorized_speed():
    import time
    start = time.perf_counter()
    df, gt = make_large_dataset(row_count=100_000, seed=1)
    elapsed = time.perf_counter() - start
    assert len(df) == 100_000
    assert gt.clean_row_count == 100_000
    assert elapsed < 10.0  # vectorized generation should be fast, not a 100k-iteration Python loop
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py::test_large_dataset_row_count_and_vectorized_speed -v`
Expected: FAIL (`ImportError`)

- [ ] **Step 3: Implement `make_large_dataset`**

Build columns with `rng.integers`/`rng.choice`/`rng.normal` over the full array, inject error types (missing, duplicates, whitespace, outliers) via boolean-mask vectorized assignment, and only loop in Python to build the `InjectedError` list for the (small) subset of rows actually touched — never iterate all `row_count` rows for generation itself.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_generators.py::test_large_dataset_row_count_and_vectorized_speed -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add services/api/tests/accuracy_audit/large_generators.py services/api/tests/accuracy_audit/test_generators.py
git commit -m "test: add vectorized large-dataset generator for 10k-500k rows"
```

---

### Task 4: Pipeline runner and metrics scorer

**Files:**
- Create: `services/api/tests/accuracy_audit/pipeline_runner.py`
- Create: `services/api/tests/accuracy_audit/metrics.py`
- Create: `services/api/tests/accuracy_audit/test_pipeline_runner.py`

**Interfaces:**
- Consumes: `GroundTruth`, `InjectedError` (Task 1); `app.services.profiler.profile_dataframe`; `app.services.auto_clean.build_auto_clean` and `app.services.dataset_store.DatasetSession`/`DatasetSnapshot` (construct a minimal in-memory `DatasetSession` directly — do not go through the FastAPI HTTP layer, to keep the benchmark fast and focused on the engine).
- Produces:
  - `@dataclass(frozen=True) class PipelineResult`: `before_profile`, `after_df`, `after_profile`, `diff`, `operations`, `elapsed_seconds: float`, `peak_memory_bytes: int`.
  - `run_pipeline(df: pd.DataFrame) -> PipelineResult` — wraps dataset creation + `build_auto_clean`, timed with `time.perf_counter()` and measured with `tracemalloc.start()`/`get_traced_memory()`.
  - `@dataclass(frozen=True) class AccuracyMetrics`: `dataset_name`, `rows`, `columns`, `errors_injected`, `issues_detected`, `true_positives`, `false_negatives` (missed), `false_positives`, `correctly_cleaned`, `incorrectly_modified_valid_values`, `precision`, `recall`, `f1`, `exact_correction_accuracy`, `false_positive_rate`, `data_preservation_rate`, `quality_score_before`, `quality_score_after`, `elapsed_seconds`, `peak_memory_bytes`.
  - `score(gt: GroundTruth, result: PipelineResult) -> AccuracyMetrics` — for each `InjectedError` with `must_not_autofix=False`, check whether `result.after_df` at that cell equals `expected_fix` (true positive) or still equals the dirty value (false negative); for each `InjectedError` with `must_not_autofix=True`, a changed cell is a false positive on `data_preservation_rate`, not recall; cells not in `gt.errors` at all that changed anyway count toward `incorrectly_modified_valid_values`.

- [ ] **Step 1: Write the failing test**

```python
def test_score_perfect_fix_yields_precision_recall_one():
    df = pd.DataFrame({"a": [1.0, None, 3.0]})
    gt = GroundTruth(
        dataset_name="t", seed=0, clean_row_count=3, clean_column_count=1,
        errors=[InjectedError(row=1, column="a", error_type="missing", expected_fix=2.0)],
    )
    result = run_pipeline(df)
    metrics = score(gt, result)
    assert metrics.precision == 1.0
    assert metrics.recall == 1.0
    assert metrics.incorrectly_modified_valid_values == 0
```

Use `expected_fix=2.0` only if the mean/median of `[1.0, 3.0]` is 2.0 (it is), matching what `auto_clean`'s `fill_missing_numeric` recommendation will actually produce — this test exercises the real pipeline, not a mock.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_pipeline_runner.py -v`
Expected: FAIL (`ImportError`)

- [ ] **Step 3: Implement `pipeline_runner.py` and `metrics.py`**

In `run_pipeline`, construct a `DatasetSession` the same way `DatasetStore.create_session` does (profile the original, wrap in a single `DatasetSnapshot` at version 0) so `build_auto_clean` works unmodified; do not import or depend on `DatasetStore`'s singleton/locking — build the `DatasetSession` object directly. In `score`, compare cell values via the same `to_json_safe_cell` normalization `cleaner.py` uses (`app.services.serializers.to_json_safe_cell`) so float/NA representation differences don't produce spurious mismatches.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_pipeline_runner.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add services/api/tests/accuracy_audit/pipeline_runner.py services/api/tests/accuracy_audit/metrics.py services/api/tests/accuracy_audit/test_pipeline_runner.py
git commit -m "test: add pipeline runner and ground-truth accuracy scorer"
```

---

### Task 5: Benchmark CLI and JSON output

**Files:**
- Create: `services/api/tests/accuracy_audit/run_benchmark.py`

**Interfaces:**
- Consumes: every generator from Tasks 2-3, `run_pipeline`/`score` from Task 4.
- Produces: a `main()` entry point runnable as `python -m tests.accuracy_audit.run_benchmark`, which runs every small dataset plus the 10k/100k dataset by default (500k behind a `--include-500k` flag, since it is slow) and writes `services/api/tests/accuracy_audit/benchmark_results.json` as a list of `AccuracyMetrics` (via `dataclasses.asdict`), plus prints a one-line-per-dataset summary table to stdout.

- [ ] **Step 1: Run the benchmark manually and inspect output**

Run: `cd services/api && python -m tests.accuracy_audit.run_benchmark`
Expected: prints one summary line per dataset (clean, missing_values, duplicates, dates, data_types, formatting, outliers, mixed_quality, students, sales, employees, customers, large_10k, large_100k) and writes `benchmark_results.json`. No exceptions. This is the actual baseline measurement — read the numbers before writing Task 6's report.

- [ ] **Step 2: Add a smoke test that the script produces valid JSON**

```python
# services/api/tests/accuracy_audit/test_pipeline_runner.py (append)
def test_run_benchmark_produces_valid_json(tmp_path, monkeypatch):
    import json
    from tests.accuracy_audit import run_benchmark
    out_path = tmp_path / "results.json"
    monkeypatch.setattr(run_benchmark, "OUTPUT_PATH", out_path)
    run_benchmark.main(include_500k=False)
    data = json.loads(out_path.read_text())
    assert isinstance(data, list) and len(data) > 0
    assert "precision" in data[0] and "recall" in data[0]
```

Adjust `run_benchmark.py`'s implementation so `OUTPUT_PATH` is a module-level constant (not hardcoded inline) so the test can monkeypatch it, and `main(include_500k: bool = False)` takes the flag as a parameter rather than parsing `sys.argv` directly inside logic the test needs to call.

- [ ] **Step 3: Run test to verify it passes**

Run: `cd services/api && python -m pytest tests/accuracy_audit/test_pipeline_runner.py::test_run_benchmark_produces_valid_json -v`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add services/api/tests/accuracy_audit/run_benchmark.py services/api/tests/accuracy_audit/benchmark_results.json services/api/tests/accuracy_audit/test_pipeline_runner.py
git commit -m "feat: add benchmark CLI producing machine-readable accuracy results"
```

---

### Task 6: Regression gate and audit report

**Files:**
- Create: `DATAPILOT_ACCURACY_AUDIT.md` (repo root)
- No modifications to existing test files — this task only runs them as a gate.

**Interfaces:**
- Consumes: `services/api/tests/accuracy_audit/benchmark_results.json` (Task 5) as the sole source of every number in the report; the existing test suite's pass/fail status.

- [ ] **Step 1: Run the full existing backend regression suite as a pre-report gate**

Run: `cd services/api && python -m pytest -q`
Expected: PASS (confirms this plan's read-only tooling changed nothing in upload/profile/preview/apply/undo/reset/export behavior). If anything fails, stop and fix the audit tooling (not `app/services/*`) before writing the report — a failure here means a generator or runner call is misusing the real API, not that the app regressed.

- [ ] **Step 2: Write `DATAPILOT_ACCURACY_AUDIT.md`**

Structure per the spec's Phase 7 list (executive summary; existing architecture — summarize `cleaner.py`/`recipe_runtime.py`/`profiler.py`/`type_inference.py`/`auto_clean.py`/`dataset_store.py` as inspected in this plan's research; testing datasets and methodology — name each generator and its seed; baseline results — a table per dataset with every `AccuracyMetrics` field from `benchmark_results.json`, cited by exact value, never rounded by hand; problems discovered — pull from the Review Focus section plus anything the actual run surfaced; accuracy metrics per category; performance benchmarks — elapsed_seconds/peak_memory_bytes for 10k/100k(/500k); remaining limitations; recommended next improvements — this becomes the seed list for the follow-up Phase 4/5 plan). Explicitly label every `quality_score_before`/`quality_score_after` value as "internal app score, not a ground-truth accuracy measure" per Global Constraints.

- [ ] **Step 3: Cross-check every number in the report against `benchmark_results.json`**

Open both files side by side; for each metric quoted in prose in the report, confirm it matches the JSON exactly (same dataset, same field, same value). Fix any transcription mismatch.

- [ ] **Step 4: Commit**

```bash
git add DATAPILOT_ACCURACY_AUDIT.md
git commit -m "docs: add baseline cleaning accuracy audit report"
```

---

## Self-Review Notes

- **Spec coverage:** Phase 1 (understand architecture) = this plan's research, reflected in Task 6 Step 2's "existing architecture" section and the Global Constraints/Review Focus, which cite real line numbers. Phase 2 (datasets) = Tasks 1-3. Phase 3 (baseline) = Tasks 4-5. Phase 6 (regression) = Task 6 Step 1, using the existing suite rather than rebuilding it (it already exists and is comprehensive — `test_cleaning.py`, `test_auto_clean.py`, `test_profiler.py`, `test_recipe_parity.py`, `test_datasets_api.py`). Phase 7 (report) = Task 6 Step 2. Phases 4-5 (improve + re-benchmark) are explicitly deferred to a follow-up plan, stated in the Goal section, consistent with the spec's own "do not immediately rewrite" and "ask before major architectural changes" rules — this plan cannot respect both those rules and also implement Phase 4 before baseline evidence exists.
- **Step scan:** Each test step gives exact assertions; each implementation step gives exact signatures and leaves only the generator's internal random-content choices (which specific strings/numbers to inject) to the implementer, which is appropriate since the spec only requires "known ground truth," not specific values.
- **Type consistency:** `GroundTruth`/`InjectedError` (Task 1) are reused verbatim by name through Tasks 2-6; `PipelineResult`/`AccuracyMetrics` (Task 4) are reused verbatim by Task 5's `run_benchmark.py` and Task 6's report.
- **Review Focus:** all five lines above have an owning task and test (Task 2 for three of them, Task 2+4 for the ambiguous-date and legitimate-outlier cases which need both a generator fixture and scorer-side handling).
- **Proportion:** this plan is longer than a minimal spec because it fixes exact dataclass fields and function signatures across 6 new files that must interoperate; code blocks are limited to test bodies (which pin exact assertions) and one illustrative snippet, not full implementations.
