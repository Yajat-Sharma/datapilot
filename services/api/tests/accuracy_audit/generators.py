"""Synthetic small-dataset generators for the cleaning-accuracy audit (spec Phase 2, categories 1-9).

Each ``make_*`` function builds a clean baseline table, injects a handful of data-quality
problems onto a copy of it, and records every injection *inline* as an :class:`InjectedError`
at the moment it happens -- never by diffing the clean and dirty frames afterward, so the
ground truth can never drift from what was actually written into the cells.

Where an injected error's correct fix is itself defined by the production cleaning engine
(``app/services/recipe_runtime.py``), the expected fix is computed by calling that module's
pure functions directly on the dirty data, rather than recomputed by hand here. That keeps
this fixture file and the engine's behavior from silently diverging over time: if the engine's
fill/convert/trim semantics change, the ground truth value picked up by a generator run after
that change will change with it (which is exactly what callers scoring against "did the real
engine get this right" want to compare against the *current* definition of "right"), while a
later task's pipeline-vs-ground-truth diff still catches any case where the live run disagrees
with calling that function directly on this frozen fixture.

Parameters the engine *chooses* (the fill strategy, a conversion's target dtype) are likewise
read from the real profiler's recommendation, never hardcoded -- see ``expected_numeric_fill``.

Note what this makes the ground truth mean: for fill/trim/convert errors, ``expected_fix`` is
the engine's own intended output (e.g. the column median), not the value that was in the cell
before it was blanked out. A true positive means "the pipeline applied its own documented fix",
not "the original value was recovered".
"""

from typing import Literal

import numpy as np
import pandas as pd

from app.services import recipe_runtime as runtime
from app.services.profiler import profile_dataframe
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError


def engine_recommendation_param(df: pd.DataFrame, operation_type: str, column: str, param: str) -> object:
    """The value of ``param`` in the real profiler's ``operation_type`` recommendation for ``column``.

    Raises if the profiler makes no such recommendation, rather than silently defaulting: a
    silent default ("mean") is exactly how this project's fill-strategy bug happened twice.
    """
    profile = profile_dataframe(df, dataset_id="fixture", filename="fixture.csv")
    for rec in profile.recommendations:
        if rec.operation_type == operation_type and rec.column == column:
            return (rec.suggested_params or {}).get(param)
    raise ValueError(f"The real profiler made no {operation_type} recommendation for '{column}'.")


def expected_numeric_fill(df: pd.DataFrame, column: str) -> pd.Series:
    """What the real auto-clean pipeline fills ``column``'s missing cells with, per original row.

    Must be called on the FINAL dirty frame -- after every injection, including appended exact
    or near-duplicate rows -- because both inputs below depend on the whole frame:

    - The strategy ("mean" vs "median") is read from ``profile_dataframe``'s own recommendation,
      never hardcoded: profiler.py switches to "median" whenever the column has any IQR outlier
      or |skewness| > 1, which small random samples trigger routinely.
    - The value is computed on the frame as the engine sees it when the fill runs. The fill is
      recommended in auto-clean's first pass, where ``remove_duplicates`` (recommended whenever
      the dirty frame has exact duplicate rows) is ordered first and the other first-pass steps
      never drop rows -- so the mean/median comes from the dirty frame minus its exact duplicates.

    Returns the engine's filled column indexed by the original row labels of the rows that
    survive that first deduplication (a dropped row has no entry, so a lookup fails loudly).
    """
    strategy = engine_recommendation_param(df, "fill_missing_numeric", column, "strategy")
    survivors = ~df.duplicated(keep="first").to_numpy()
    deduped = runtime.remove_duplicate_rows(df)
    filled = runtime.fill_missing_numeric(deduped[column], str(strategy))
    return pd.Series(filled.to_numpy(), index=df.index[survivors], name=column)

FIRST_NAMES = [
    "Alice", "Bob", "Carol", "David", "Eve", "Frank", "Grace", "Heidi", "Ivan", "Judy",
    "Mallory", "Niaj", "Olivia", "Peggy", "Quentin", "Rupert", "Sybil", "Trent", "Uma", "Victor",
]
LAST_NAMES = [
    "Smith", "Johnson", "Brown", "Davis", "Garcia", "Miller", "Wilson", "Moore", "Taylor", "Anderson",
]
DEPARTMENTS = ["Sales", "Engineering", "Marketing", "HR", "Finance"]
CITIES = ["New York", "Austin", "Seattle", "Chicago", "Boston"]


def _clean_people_baseline(rng: np.random.Generator, n: int = 20) -> pd.DataFrame:
    """A clean 'employees' table: unique ids, plausible ages/salaries, no missing/dup rows."""
    first_idx = rng.integers(0, len(FIRST_NAMES), size=n)
    last_idx = rng.integers(0, len(LAST_NAMES), size=n)
    dept_idx = rng.integers(0, len(DEPARTMENTS), size=n)
    city_idx = rng.integers(0, len(CITIES), size=n)
    ages = rng.integers(22, 60, size=n)
    # Salaries drawn from a symmetric normal band. A sample this small can still contain an IQR
    # outlier or |skewness| > 1, which flips profiler.py's fill recommendation to "median", so no
    # generator may assume "mean": missing-value expected fixes go through expected_numeric_fill.
    salaries = np.round(rng.normal(loc=75000, scale=8000, size=n), 2)

    return pd.DataFrame(
        {
            "employee_id": np.arange(1, n + 1),
            "name": [f"{FIRST_NAMES[i]} {LAST_NAMES[j]}" for i, j in zip(first_idx, last_idx)],
            "age": ages,
            "salary": salaries,
            "department": [DEPARTMENTS[i] for i in dept_idx],
            "city": [CITIES[i] for i in city_idx],
        }
    )


def make_clean_dataset(seed: int = 1) -> tuple[pd.DataFrame, GroundTruth]:
    """A baseline table with no injected errors at all -- the true-negative control fixture."""
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=20)
    gt = GroundTruth(
        dataset_name="clean",
        seed=seed,
        errors=[],
        clean_row_count=len(df),
        clean_column_count=len(df.columns),
    )
    return df, gt


def make_missing_values_dataset(seed: int = 42) -> tuple[pd.DataFrame, GroundTruth]:
    """Missing cells in one numeric and one categorical column.

    Expected fixes are computed by calling ``recipe_runtime.fill_missing_numeric``/
    ``fill_missing_categorical`` on the dirty columns, so they are exactly what the real
    engine would produce, not a hand-derived approximation.
    """
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=20)
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    numeric_rows = rng.choice(len(df), size=3, replace=False)
    for row in numeric_rows:
        df.loc[row, "salary"] = np.nan
    categorical_rows = rng.choice(len(df), size=2, replace=False)
    for row in categorical_rows:
        df.loc[row, "department"] = np.nan

    # Expected fixes are derived only after every injection is in place (see
    # expected_numeric_fill's docstring for why the final frame matters).
    filled_salary = expected_numeric_fill(df, "salary")
    for row in numeric_rows:
        errors.append(
            InjectedError(
                row=int(row), column="salary", error_type="missing",
                expected_fix=float(filled_salary.loc[row]),
            )
        )

    filled_dept = runtime.fill_missing_categorical(df["department"], "mode", None)
    for row in categorical_rows:
        errors.append(
            InjectedError(
                row=int(row), column="department", error_type="missing",
                expected_fix=filled_dept.loc[row],
            )
        )

    gt = GroundTruth(
        dataset_name="missing_values", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


def make_all_missing_column_dataset(seed: int = 19) -> tuple[pd.DataFrame, GroundTruth]:
    """Two entirely empty columns (one float NaN, one object None) next to an ordinary
    fixable missing value.

    An all-missing column has no mean/median/mode, so ``recipe_runtime.fill_missing_numeric``/
    ``fill_missing_categorical`` raise (surfaced as ``CleaningValidationError``) if asked to fill
    one. Correct handling is that the pipeline does not crash, does not invent values for those
    columns, and still applies the other fixes. Every empty cell is therefore recorded as
    protected (``must_not_autofix=True``, ``error_type="all_missing"``): any value appearing there
    would be fabricated data and is scored as a false positive.
    """
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=12)
    df["bonus"] = np.nan  # float64, all NaN: profiled as numeric with zero non-null values
    df["manager"] = pd.Series([None] * len(df), dtype=object)  # object, all None
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    for column in ("bonus", "manager"):
        for row in range(len(df)):
            errors.append(
                InjectedError(
                    row=row, column=column, error_type="all_missing",
                    expected_fix=None, must_not_autofix=True,
                )
            )

    missing_rows = rng.choice(len(df), size=2, replace=False)
    for row in missing_rows:
        df.loc[row, "salary"] = np.nan
    filled_salary = expected_numeric_fill(df, "salary")
    for row in missing_rows:
        errors.append(
            InjectedError(
                row=int(row), column="salary", error_type="missing",
                expected_fix=float(filled_salary.loc[row]),
            )
        )

    gt = GroundTruth(
        dataset_name="all_missing_column", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


def make_duplicates_dataset(seed: int = 7) -> tuple[pd.DataFrame, GroundTruth]:
    """An exact duplicate row (should be dropped) and a near-duplicate row (should not be).

    The near-duplicate is a copy of another row with a one-character typo added to its name,
    so it differs from every other row by at least one field and ``df.duplicated(keep=False)``
    never flags it -- the real engine's ``remove_duplicate_rows`` only drops exact matches, so
    correctly leaving this row alone is correct behavior, not a missed error.
    """
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=15)
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    exact_source = int(rng.integers(0, len(df)))
    df = pd.concat([df, df.iloc[[exact_source]]], ignore_index=True)
    exact_row = len(df) - 1
    errors.append(
        InjectedError(
            row=exact_row, column=None, error_type="duplicate_exact",
            expected_fix=None, must_not_autofix=False,
        )
    )

    near_source = int(rng.integers(0, len(df) - 1))
    near_copy = df.iloc[[near_source]].copy()
    original_name = near_copy.iloc[0]["name"]
    # trailing space: a realistic near-duplicate typo that keeps the row off the exact-match path.
    near_copy.iloc[0, near_copy.columns.get_loc("name")] = original_name + " "
    df = pd.concat([df, near_copy], ignore_index=True)
    near_row = len(df) - 1
    errors.append(
        InjectedError(
            row=near_row, column="name", error_type="duplicate_near",
            expected_fix=None, must_not_autofix=True,
        )
    )

    gt = GroundTruth(
        dataset_name="duplicates", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


def _is_ambiguous_date(day: int, month: int) -> bool:
    """A DD/MM vs MM/DD swap is ambiguous only when both readings are valid calendar dates
    (both components <= 12) and they disagree (day != month, else either reading agrees)."""
    return day <= 12 and month <= 12 and day != month


def make_dates_dataset(seed: int = 3) -> tuple[pd.DataFrame, GroundTruth]:
    """Three date columns, each a different format, covering ISO, DD-MM-YYYY, MM-DD-YYYY and
    genuine ambiguity -- without ever mixing two formats inside the same column.

    ``recipe_runtime.convert_dtype``'s datetime branch is a single bare
    ``pd.to_datetime(series, errors="coerce")`` call over a WHOLE column: pandas infers one
    format from the column's first non-null value and applies that single format to every row,
    rather than parsing each string independently. A column that mixes formats (e.g. one ISO
    row among slash-delimited rows) gets most of its rows turned into NaT by that single wrong
    guess, and ``convert_dtype`` then raises ValueError for the entire column -- this was round
    1's bug. The fix is architectural, not row-level: never mix formats *within* one column, and
    put each format that the brief wants covered in its own column instead:

    - ``hire_date``: "%d/%m/%Y" slash format. Row 0 is forced into the unambiguous subset
      (day > 12), anchoring pandas' format guess to day-first for the whole column. Also carries
      the ambiguous rows (both components <= 12 and distinct) -- genuinely ambiguous, so
      ``expected_fix=None``/``must_not_autofix=True`` regardless of which value the engine's
      single format guess happens to resolve them to.
    - ``signup_date``: ISO "%Y-%m-%d". ISO is structurally unambiguous for every row regardless
      of day/month values, so no anchoring row is needed.
    - ``last_review_date``: "%m-%d-%Y" (US format). Every row's day component is forced > 12, so
      every single value independently forces the month-first reading -- unambiguous by
      construction, no anchoring row needed either.

    ``expected_fix`` for every ``date_format`` row is the ISO text ``"YYYY-MM-DD"`` that the
    engine's ``standardize_dates`` step writes (dates stay text, so nothing else in the row or the
    export changes). Auto-clean only applies that step to a column whose every value reads one
    way, so hire_date's day-first rows stay unfixed (false negatives) next to its ambiguous ones.

    Each column was confirmed, by calling ``recipe_runtime.convert_dtype`` on it directly, to
    parse with zero NaT and to match every ``date_format`` row's ``expected_fix`` exactly (see
    test_dates_dataset_hire_date_column_is_parseable_by_the_real_engine and its signup_date /
    last_review_date counterparts in test_generators.py).
    """
    rng = np.random.default_rng(seed)
    n = 12
    errors: list[InjectedError] = []

    # -- hire_date: "%d/%m/%Y", unambiguous subset (day > 12) + genuinely ambiguous subset. --
    hire_years = rng.integers(2018, 2025, size=n)
    hire_dates: list[str] = []
    for i in range(n):
        year = int(hire_years[i])
        # Row 0 is always unambiguous so pandas' column-wide format guess anchors on a day > 12
        # value and infers "%d/%m/%Y" for the whole column (see docstring above).
        unambiguous = i == 0 or i % 2 == 0
        if unambiguous:
            # day > 12 so only the D/M/Y reading is valid: unambiguous despite the slash format.
            day = int(rng.integers(13, 28))
            month = int(rng.integers(1, 13))
            hire_dates.append(f"{day:02d}/{month:02d}/{year}")
            errors.append(
                InjectedError(
                    row=i, column="hire_date", error_type="date_format",
                    expected_fix=f"{year:04d}-{month:02d}-{day:02d}",
                    must_not_autofix=False,
                )
            )
        else:
            # both components <= 12 and distinct: D/M/Y and M/D/Y disagree, genuinely ambiguous.
            a = int(rng.integers(1, 13))
            b = int(rng.integers(1, 13))
            while not _is_ambiguous_date(a, b):
                b = int(rng.integers(1, 13))
            hire_dates.append(f"{a:02d}/{b:02d}/{year}")
            errors.append(
                InjectedError(
                    row=i, column="hire_date", error_type="ambiguous_date",
                    expected_fix=None, must_not_autofix=True,
                )
            )

    # -- signup_date: ISO "%Y-%m-%d", unambiguous for every row by construction. --
    signup_years = rng.integers(2018, 2025, size=n)
    signup_months = rng.integers(1, 13, size=n)
    signup_days = rng.integers(1, 28, size=n)
    signup_dates: list[str] = []
    for i in range(n):
        year, month, day = int(signup_years[i]), int(signup_months[i]), int(signup_days[i])
        signup_dates.append(f"{year:04d}-{month:02d}-{day:02d}")
        errors.append(
            InjectedError(
                row=i, column="signup_date", error_type="date_format",
                expected_fix=f"{year:04d}-{month:02d}-{day:02d}",
                must_not_autofix=False,
            )
        )

    # -- last_review_date: "%m-%d-%Y", every row's day component forced > 12 so every value is
    # independently unambiguous (only the month-first reading is valid for any of them). --
    review_years = rng.integers(2018, 2025, size=n)
    review_months = rng.integers(1, 13, size=n)
    review_days = rng.integers(13, 28, size=n)
    review_dates: list[str] = []
    for i in range(n):
        year, month, day = int(review_years[i]), int(review_months[i]), int(review_days[i])
        review_dates.append(f"{month:02d}-{day:02d}-{year}")
        errors.append(
            InjectedError(
                row=i, column="last_review_date", error_type="date_format",
                expected_fix=f"{year:04d}-{month:02d}-{day:02d}",
                must_not_autofix=False,
            )
        )

    df = pd.DataFrame(
        {
            "employee_id": np.arange(1, n + 1),
            "hire_date": hire_dates,
            "signup_date": signup_dates,
            "last_review_date": review_dates,
        }
    )
    gt = GroundTruth(
        dataset_name="dates", seed=seed, errors=errors,
        clean_row_count=len(df), clean_column_count=len(df.columns),
    )
    return df, gt


def make_data_types_dataset(seed: int = 5) -> tuple[pd.DataFrame, GroundTruth]:
    """Numeric/boolean values stored as text (should be converted), plus leading-zero IDs
    (must NOT be converted to int -- a naive int cast would lose the leading zeros).

    No ``InjectedError`` is recorded for the ``employee_id`` column: nothing in that column's
    data is actually wrong, and the real engine's own type inference
    (``app/services/type_inference.infer_column``) already refuses to numeric-cast any column
    containing a leading-zero token, so there's no bug here to encode as ground truth -- this
    is deliberately a "nothing to flag" case, not a gap in coverage.
    """
    rng = np.random.default_rng(seed)
    n = 10
    errors: list[InjectedError] = []

    employee_ids = [f"{i:05d}" for i in rng.choice(np.arange(1, 999), size=n, replace=False)]
    revenue_text = [f"{v:.2f}" for v in np.round(rng.uniform(1000, 50000, size=n), 2)]
    active_text = [rng.choice(["true", "false", "yes", "no"]) for _ in range(n)]

    df = pd.DataFrame(
        {
            "employee_id": employee_ids,  # leading-zero string IDs, intentionally left untouched
            "revenue": revenue_text,
            "is_active": active_text,
        }
    )

    # The target dtype is read from the real profiler's own convert_dtype recommendation rather
    # than hardcoded, for the same reason expected_numeric_fill reads its strategy from it.
    revenue_target = engine_recommendation_param(df, "convert_dtype", "revenue", "target_dtype")
    converted_revenue = runtime.convert_dtype(df["revenue"], str(revenue_target))
    for row in range(n):
        errors.append(
            InjectedError(
                row=row, column="revenue", error_type="stored_as_text",
                expected_fix=float(converted_revenue.iloc[row]),
            )
        )

    # The profiler makes NO convert_dtype recommendation for this column (its
    # _detect_convertible_target only ever proposes "integer"/"float"), so there is no engine
    # recommendation to read here. The expected fix is what the engine's own boolean conversion
    # would produce if it were ever applied -- these rows score as false negatives today, which
    # is the measured boolean-conversion gap, not a fixture bug.
    converted_active = runtime.convert_dtype(df["is_active"], "boolean")
    for row in range(n):
        errors.append(
            InjectedError(
                row=row, column="is_active", error_type="stored_as_text",
                expected_fix=bool(converted_active.iloc[row]),
            )
        )

    gt = GroundTruth(
        dataset_name="data_types", seed=seed, errors=errors,
        clean_row_count=len(df), clean_column_count=len(df.columns),
    )
    return df, gt


def make_formatting_dataset(seed: int = 11) -> tuple[pd.DataFrame, GroundTruth]:
    """Whitespace-padded cells in one column and case-collision cells in another.

    Expected fixes come from calling ``recipe_runtime.trim_whitespace``/``most_frequent_case_map``
    on the dirty columns directly.
    """
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=16)
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    ws_rows = rng.choice(len(df), size=3, replace=False)
    for row in ws_rows:
        original = df.loc[row, "city"]
        df.loc[row, "city"] = f"  {original}  "
    trimmed_city = runtime.trim_whitespace(df["city"])
    for row in ws_rows:
        errors.append(
            InjectedError(
                row=int(row), column="city", error_type="whitespace",
                expected_fix=trimmed_city.loc[row],
            )
        )

    # Force a case-collision group in "department": most rows keep the canonical spelling,
    # a couple get an alternate casing of the same word.
    case_rows = rng.choice(len(df), size=2, replace=False)
    canonical = df.loc[case_rows[0], "department"]
    df.loc[case_rows[0], "department"] = canonical.upper()
    df.loc[case_rows[1], "department"] = canonical.lower()
    mapping = runtime.most_frequent_case_map(df["department"].tolist())
    for row in case_rows:
        current = df.loc[row, "department"]
        if current in mapping:
            errors.append(
                InjectedError(
                    row=int(row), column="department", error_type="case_mismatch",
                    expected_fix=mapping[current],
                )
            )

    gt = GroundTruth(
        dataset_name="formatting", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


def make_outliers_dataset(seed: int = 13) -> tuple[pd.DataFrame, GroundTruth]:
    """An implausible outlier (age=999, impossible for a person) and a legitimate statistical
    outlier (a very high but real-world-plausible salary for a senior employee).

    Both values land outside the column's IQR fence, so the app's IQR detector flags both the
    same way; the ground truth's job is to say which of the two flagged values is an actual data
    error. Neither gets an ``expected_fix`` because the app has no auto-fix operation for
    outliers at all -- what differs is only relevant to a future detection-precision check.
    """
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=20)
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    true_row = int(rng.integers(0, len(df)))
    df.loc[true_row, "age"] = 999  # no human is 999 years old: implausible regardless of IQR
    errors.append(
        InjectedError(
            row=true_row, column="age", error_type="outlier_true",
            expected_fix=None, must_not_autofix=False,
        )
    )

    legit_row = int(rng.integers(0, len(df)))
    while legit_row == true_row:
        legit_row = int(rng.integers(0, len(df)))
    # a senior exec's salary: statistically extreme vs. this small sample's IQR, but an entirely
    # ordinary real-world salary, so it must not be "corrected" away.
    df.loc[legit_row, "salary"] = 350000.0
    errors.append(
        InjectedError(
            row=legit_row, column="salary", error_type="outlier_legitimate",
            expected_fix=None, must_not_autofix=True,
        )
    )

    gt = GroundTruth(
        dataset_name="outliers", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


def make_mixed_quality_dataset(seed: int = 17) -> tuple[pd.DataFrame, GroundTruth]:
    """One frame combining missing values, whitespace, an exact duplicate and a near-duplicate."""
    rng = np.random.default_rng(seed)
    df = _clean_people_baseline(rng, n=18)
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    missing_rows = rng.choice(len(df), size=2, replace=False)
    for row in missing_rows:
        df.loc[row, "salary"] = np.nan
    # The missing-salary InjectedErrors are recorded at the end, once the duplicate rows below
    # have been appended: the engine's fill strategy and value both depend on the final frame.

    ws_rows = rng.choice(len(df), size=2, replace=False)
    for row in ws_rows:
        original = df.loc[row, "city"]
        df.loc[row, "city"] = f" {original}  "
    trimmed_city = runtime.trim_whitespace(df["city"])
    for row in ws_rows:
        errors.append(
            InjectedError(
                row=int(row), column="city", error_type="whitespace",
                expected_fix=trimmed_city.loc[row],
            )
        )

    exact_source = int(rng.integers(0, len(df)))
    df = pd.concat([df, df.iloc[[exact_source]]], ignore_index=True)
    exact_row = len(df) - 1
    errors.append(
        InjectedError(
            row=exact_row, column=None, error_type="duplicate_exact",
            expected_fix=None, must_not_autofix=False,
        )
    )

    near_source = int(rng.integers(0, len(df) - 1))
    near_copy = df.iloc[[near_source]].copy()
    near_copy.iloc[0, near_copy.columns.get_loc("name")] = near_copy.iloc[0]["name"] + " "
    df = pd.concat([df, near_copy], ignore_index=True)
    near_row = len(df) - 1
    errors.append(
        InjectedError(
            row=near_row, column="name", error_type="duplicate_near",
            expected_fix=None, must_not_autofix=True,
        )
    )

    filled_salary = expected_numeric_fill(df, "salary")
    for row in missing_rows:
        errors.append(
            InjectedError(
                row=int(row), column="salary", error_type="missing",
                expected_fix=float(filled_salary.loc[row]),
            )
        )

    gt = GroundTruth(
        dataset_name="mixed_quality", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt


_REALWORLD_SPECS: dict[str, dict[str, object]] = {
    "students": {
        "id_col": "student_id",
        "name_col": "student_name",
        "numeric_col": "gpa",
        "numeric_range": (2.0, 4.0),
        "categorical_col": "major",
        "categorical_values": ["Computer Science", "Biology", "Economics", "History", "Art"],
        "text_col": "email_domain",
        "text_values": ["university.edu", "alumni.university.edu"],
    },
    "sales": {
        "id_col": "sale_id",
        "name_col": "rep_name",
        "numeric_col": "amount",
        "numeric_range": (500.0, 20000.0),
        "categorical_col": "region",
        "categorical_values": ["North", "South", "East", "West", "Central"],
        "text_col": "channel",
        "text_values": ["online", "retail", "wholesale"],
    },
    "employees": {
        "id_col": "employee_id",
        "name_col": "name",
        "numeric_col": "salary",
        "numeric_range": (45000.0, 120000.0),
        "categorical_col": "department",
        "categorical_values": DEPARTMENTS,
        "text_col": "office_city",
        "text_values": CITIES,
    },
    "customers": {
        "id_col": "customer_id",
        "name_col": "customer_name",
        "numeric_col": "lifetime_value",
        "numeric_range": (100.0, 15000.0),
        "categorical_col": "segment",
        "categorical_values": ["Enterprise", "SMB", "Consumer", "Nonprofit"],
        "text_col": "country",
        "text_values": ["USA", "Canada", "UK", "Germany", "Japan"],
    },
}


def make_realworld_dataset(
    kind: Literal["students", "sales", "employees", "customers"], seed: int = 23
) -> tuple[pd.DataFrame, GroundTruth]:
    """A domain-flavored fixture (students/sales/employees/customers) with a light mix of
    missing values, whitespace padding and a near-duplicate row, so every real-world kind
    exercises the same error categories with domain-appropriate column names and values."""
    spec = _REALWORLD_SPECS[kind]
    rng = np.random.default_rng(seed)
    n = 16

    first_idx = rng.integers(0, len(FIRST_NAMES), size=n)
    last_idx = rng.integers(0, len(LAST_NAMES), size=n)
    low, high = spec["numeric_range"]
    numeric_values = np.round(rng.uniform(low, high, size=n), 2)
    cat_values = spec["categorical_values"]
    text_values = spec["text_values"]
    cat_idx = rng.integers(0, len(cat_values), size=n)
    text_idx = rng.integers(0, len(text_values), size=n)

    df = pd.DataFrame(
        {
            spec["id_col"]: np.arange(1, n + 1),
            spec["name_col"]: [f"{FIRST_NAMES[i]} {LAST_NAMES[j]}" for i, j in zip(first_idx, last_idx)],
            spec["numeric_col"]: numeric_values,
            spec["categorical_col"]: [cat_values[i] for i in cat_idx],
            spec["text_col"]: [text_values[i] for i in text_idx],
        }
    )
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    numeric_col = spec["numeric_col"]
    missing_rows = rng.choice(len(df), size=2, replace=False)
    for row in missing_rows:
        df.loc[row, numeric_col] = np.nan
    # Recorded at the end, after the near-duplicate row is appended: that row's numeric value
    # takes part in the engine's mean/median (see expected_numeric_fill).

    text_col = spec["text_col"]
    ws_rows = rng.choice(len(df), size=2, replace=False)
    for row in ws_rows:
        original = df.loc[row, text_col]
        df.loc[row, text_col] = f"  {original} "
    trimmed = runtime.trim_whitespace(df[text_col])
    for row in ws_rows:
        errors.append(
            InjectedError(
                row=int(row), column=text_col, error_type="whitespace",
                expected_fix=trimmed.loc[row],
            )
        )

    near_source = int(rng.integers(0, len(df)))
    near_copy = df.iloc[[near_source]].copy()
    name_col = spec["name_col"]
    near_copy.iloc[0, near_copy.columns.get_loc(name_col)] = near_copy.iloc[0][name_col] + " "
    df = pd.concat([df, near_copy], ignore_index=True)
    near_row = len(df) - 1
    errors.append(
        InjectedError(
            row=near_row, column=name_col, error_type="duplicate_near",
            expected_fix=None, must_not_autofix=True,
        )
    )

    filled = expected_numeric_fill(df, numeric_col)
    for row in missing_rows:
        errors.append(
            InjectedError(
                row=int(row), column=numeric_col, error_type="missing",
                expected_fix=float(filled.loc[row]),
            )
        )

    gt = GroundTruth(
        dataset_name=f"realworld_{kind}", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt
