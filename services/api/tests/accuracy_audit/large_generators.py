"""Vectorized large-dataset generator for the cleaning-accuracy audit (10k-500k rows).

``make_large_dataset`` builds every column with full-array numpy operations (``rng.integers``,
``rng.normal``, ``rng.choice``) and injects each error type via boolean-mask / fancy-index
vectorized assignment over the whole column at once -- there is no Python loop over
``row_count`` anywhere in the data generation. The only Python-level loops in this module walk
the small, fixed-size index arrays of rows actually touched by an injection (at most a few
hundred rows regardless of ``row_count``), to build the matching :class:`InjectedError` records.

Expected fixes for the missing-value and whitespace injections are computed by calling
``recipe_runtime.fill_missing_numeric``/``trim_whitespace`` directly on the dirty columns (the
same pattern Task 2's ``generators.py`` uses), so the ground truth can never drift from what the
real engine would actually produce. The missing-salary fill *strategy* ("mean" vs "median") is
not hardcoded: it is read from ``app.services.profiler.profile_dataframe``'s own recommendation
for this exact column, because the real engine's deterministic rule (mean unless the column has
an IQR outlier or skewness > 1) can and does flip to median for a normally distributed salary
column at these row counts, purely from sample size.
"""

import numpy as np
import pandas as pd

from app.services import recipe_runtime as runtime
from app.services.profiler import profile_dataframe
from tests.accuracy_audit.ground_truth import GroundTruth, InjectedError

DEPARTMENTS = ["Sales", "Engineering", "Marketing", "HR", "Finance"]
CITIES = ["New York", "Austin", "Seattle", "Chicago", "Boston"]


def make_large_dataset(row_count: int, seed: int = 101) -> tuple[pd.DataFrame, GroundTruth]:
    """A large (10k-500k row) 'employees' table with a handful of vectorized-injected errors:
    missing salaries, whitespace-padded cities, an implausible age outlier, and exact-duplicate
    rows (built by copying one row's values onto another row in place, so ``row_count`` never
    changes). Error counts are capped small fixed sizes regardless of ``row_count`` so every
    Python-level bookkeeping loop below only ever walks a short list of touched row indices.
    """
    rng = np.random.default_rng(seed)
    n = row_count

    employee_id = np.arange(1, n + 1)
    age = rng.integers(22, 60, size=n)
    salary = np.round(rng.normal(loc=75000, scale=8000, size=n), 2)
    department = rng.choice(DEPARTMENTS, size=n)
    city = rng.choice(CITIES, size=n)

    df = pd.DataFrame(
        {
            "employee_id": employee_id,
            "age": age,
            "salary": salary,
            "department": department,
            "city": city,
        }
    )
    clean_row_count, clean_column_count = len(df), len(df.columns)
    errors: list[InjectedError] = []

    # Fixed-size (capped) error counts: small and constant-ish relative to n, never a
    # row_count-sized Python loop over the full dataset.
    missing_count = max(5, min(300, n // 50))
    ws_count = max(5, min(300, n // 50))
    outlier_count = max(2, min(50, n // 1000))
    dup_count = max(3, min(100, n // 200))

    # Disjoint index pools for each injection, drawn from one shuffled permutation so no row is
    # touched by more than one error type (keeps ground-truth bookkeeping unambiguous).
    perm = rng.permutation(n)
    offset = 0
    missing_idx = perm[offset: offset + missing_count]; offset += missing_count
    ws_idx = perm[offset: offset + ws_count]; offset += ws_count
    outlier_idx = perm[offset: offset + outlier_count]; offset += outlier_count
    dup_target_idx = perm[offset: offset + dup_count]; offset += dup_count
    dup_source_idx = perm[offset: offset + dup_count]; offset += dup_count

    # -- missing values: vectorized mask assignment over the whole salary column. --
    df.loc[missing_idx, "salary"] = np.nan

    # -- whitespace padding: vectorized .str accessor over the whole city column. --
    df.loc[ws_idx, "city"] = "  " + df.loc[ws_idx, "city"] + "  "

    # -- implausible outlier: no human is 999 years old, vectorized mask assignment. --
    df.loc[outlier_idx, "age"] = 999

    # -- exact duplicates: copy each source row's values onto a target row in place (fancy
    # indexing, vectorized), so row_count is unchanged and the target becomes an exact dup. --
    df.iloc[dup_target_idx] = df.iloc[dup_source_idx].values

    # The fill strategy itself is asked of the real engine rather than hardcoded: a normally
    # distributed salary column at 10k-500k rows will, purely from sample size, almost always
    # contain a few points outside the IQR fence (or skewness > 1), and
    # app/services/profiler.py's deterministic recommendation logic switches from "mean" to
    # "median" whenever a numeric column has any IQR outlier or skewness > 1 -- which
    # app/services/auto_clean.py then carries straight through into the operation it runs. A
    # hardcoded "mean" here would silently diverge from what the real pipeline actually does,
    # exactly the Task 2-style trap this project is designed to avoid. The strategy decision
    # itself is read from the ORIGINAL (fully-mutated, pre-any-fix) profile, matching
    # build_auto_clean's own first pass, which generates every recommendation -- including this
    # one -- from the profile of the untouched original dataframe.
    profile = profile_dataframe(df, dataset_id="large-fixture", filename="large_fixture.csv")
    salary_strategy = "mean"
    for rec in profile.recommendations:
        if rec.operation_type == "fill_missing_numeric" and rec.column == "salary":
            salary_strategy = rec.suggested_params.get("strategy", "mean")
            break

    # But the actual fill VALUE must be computed on the dataframe as it exists at the moment
    # fill_missing_numeric actually runs in the real pipeline -- and build_auto_clean's
    # operations list always runs remove_duplicates first (recipe_runtime.remove_duplicate_rows
    # drops the exact-duplicate rows this generator injected above), so fill_missing_numeric's
    # mean/median is computed from the POST-duplicate-removal salary column, not the original
    # one. Reusing the original (pre-dedup) column here was round 1's bug: it silently drifted
    # from what build_auto_clean actually produces once duplicate rows it also recommends
    # dropping are factored out of the aggregate. missing_idx is disjoint from dup_target_idx
    # (built from one shuffled permutation sliced into non-overlapping chunks), so no missing
    # row is itself ever dropped by deduplication -- each one's new position in the deduplicated
    # frame always exists.
    dedup_df = runtime.remove_duplicate_rows(df)
    survive_mask = ~df.duplicated(keep="first").to_numpy()
    new_position = np.cumsum(survive_mask) - 1
    filled_salary_dedup = runtime.fill_missing_numeric(dedup_df["salary"], salary_strategy)
    for row in missing_idx:
        errors.append(
            InjectedError(
                row=int(row), column="salary", error_type="missing",
                expected_fix=float(filled_salary_dedup.iloc[new_position[row]]),
            )
        )

    trimmed_city = runtime.trim_whitespace(df["city"])
    for row in ws_idx:
        errors.append(
            InjectedError(
                row=int(row), column="city", error_type="whitespace",
                expected_fix=trimmed_city.loc[row],
            )
        )

    for row in outlier_idx:
        errors.append(
            InjectedError(
                row=int(row), column="age", error_type="outlier_true",
                expected_fix=None, must_not_autofix=False,
            )
        )

    for row in dup_target_idx:
        errors.append(
            InjectedError(
                row=int(row), column=None, error_type="duplicate_exact",
                expected_fix=None, must_not_autofix=False,
            )
        )

    gt = GroundTruth(
        dataset_name="large", seed=seed, errors=errors,
        clean_row_count=clean_row_count, clean_column_count=clean_column_count,
    )
    return df, gt
