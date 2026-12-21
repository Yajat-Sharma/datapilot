"""Modular dataset profiling, IQR outlier detection, quality scoring, and rule-based recommendations."""

import math
import re
from typing import Literal

import numpy as np
import pandas as pd
from scipy import stats

from app.schemas.profiling import (
    CategoryFrequency,
    CleaningRecommendation,
    ColumnProfile,
    DatasetProfileReport,
    FlaggedAnomalyRow,
    NearDuplicateGroup,
    NumericStats,
    QualityScoreBreakdown,
    TextCluster,
)
from app.services.recipe_runtime import (
    MISSING_NUMBER_TOKENS,
    date_order_evidence,
    date_parts,
    parse_number_column,
    standardize_date_text,
)
from app.services.serializers import to_json_safe_cell

# Column-name words that mark identifiers and personal/contact details. Filling a blank in such
# a column with the most common value would hand one customer's email or ZIP to another.
_IDENTIFIER_NAME_TOKENS = frozenset({
    "id", "uuid", "guid", "sku", "email", "mail", "phone", "mobile", "tel", "telephone", "fax",
    "zip", "zipcode", "postal", "postcode", "pincode", "ssn", "iban", "address", "street",
    "firstname", "lastname", "fullname", "surname", "url", "website", "ip", "passport",
})
# "name" alone is too broad ("plan_name" is a category); it counts next to a word for a person.
_PERSON_WORDS = frozenset({"first", "last", "full", "customer", "client", "contact", "user", "employee", "person"})
_EMAIL_VALUE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_VALUE = re.compile(r"^\+?[\d\s().-]{7,}$")

QUALITY_FORMULA_SUMMARY = (
    "Quality Score (0-100) = Completeness (40 pts: 40 * (1 - missing_cells / total_cells)) "
    "+ Uniqueness (25 pts: 25 * (1 - duplicate_rows / total_rows)) "
    "+ Outlier Stability (20 pts: 20 * (1 - iqr_outliers / numeric_cells)) "
    "+ Formatting Hygiene (15 pts: 15 * (1 - whitespace_issues / text_cells))."
)

InferredType = Literal["numeric", "categorical", "boolean", "datetime", "text"]


def _safe_round(value: float | None, digits: int = 4) -> float | None:
    """Round finite floats cleanly while turning NaN/Inf into None."""
    if value is None or math.isnan(value) or math.isinf(value):
        return None
    return round(float(value), digits)


def _infer_column_type(series: pd.Series) -> InferredType:
    """Classify a Pandas series into a semantic DataPilot column type."""
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"
    if pd.api.types.is_numeric_dtype(series):
        return "numeric"

    non_null = series.dropna()
    if non_null.empty:
        return "text"

    # Nullable boolean columns read from CSV with missing values stay object dtype.
    if all(isinstance(val, (bool, np.bool_)) for val in non_null):
        return "boolean"

    unique_count = int(non_null.nunique())
    if unique_count <= 20 or (unique_count / len(non_null)) <= 0.5:
        return "categorical"
    return "text"


def _compute_numeric_stats(series: pd.Series) -> NumericStats:
    """Compute descriptive statistics and IQR-based outlier bounds for a numeric column."""
    clean = pd.to_numeric(series, errors="coerce").dropna().astype(float)
    if clean.empty:
        return NumericStats()

    values = clean.to_numpy(dtype=float)
    q1 = float(np.percentile(values, 25))
    q3 = float(np.percentile(values, 75))
    iqr = q3 - q1
    lower_bound = q1 - 1.5 * iqr
    upper_bound = q3 + 1.5 * iqr

    outlier_mask = (values < lower_bound) | (values > upper_bound)
    outlier_count = int(np.sum(outlier_mask))
    outlier_pct = (outlier_count / len(values)) * 100.0

    std_val = float(np.std(values, ddof=1)) if len(values) >= 2 else 0.0
    skew_val = 0.0
    if len(values) >= 3 and std_val > 0.0:
        computed_skew = float(stats.skew(values, bias=False))
        skew_val = 0.0 if math.isnan(computed_skew) or math.isinf(computed_skew) else computed_skew

    return NumericStats(
        mean=_safe_round(float(np.mean(values))),
        median=_safe_round(float(np.median(values))),
        std=_safe_round(std_val),
        min=_safe_round(float(np.min(values))),
        max=_safe_round(float(np.max(values))),
        q1=_safe_round(q1),
        q3=_safe_round(q3),
        iqr=_safe_round(iqr),
        skewness=_safe_round(skew_val),
        outlier_lower_bound=_safe_round(lower_bound),
        outlier_upper_bound=_safe_round(upper_bound),
        outlier_count=outlier_count,
        outlier_percentage=round(outlier_pct, 2),
    )


def _compute_top_categories(series: pd.Series, top_n: int = 6) -> list[CategoryFrequency]:
    """Compute the top N most frequent non-null values and their percentages."""
    non_null = series.dropna()
    if non_null.empty:
        return []

    counts = non_null.astype(str).value_counts().head(top_n)
    total = len(non_null)
    return [
        CategoryFrequency(
            value=str(val),
            count=int(cnt),
            percentage=round((int(cnt) / total) * 100.0, 2),
        )
        for val, cnt in counts.items()
    ]


def _count_whitespace_issues(series: pd.Series) -> tuple[int, int]:
    """Return (dirty_string_count, total_string_count) for leading/trailing whitespace checks."""
    non_null = series.dropna()
    if non_null.empty:
        return 0, 0

    str_values = [val for val in non_null if isinstance(val, str)]
    if not str_values:
        return 0, 0

    dirty_count = sum(1 for val in str_values if val != val.strip())
    return dirty_count, len(str_values)


def _detect_case_collisions(series: pd.Series) -> tuple[int, list[str]]:
    """Detect text categories that differ only by letter casing (e.g. 'Pro Plan' vs 'pro plan')."""
    non_null = series.dropna()
    if non_null.empty:
        return 0, []

    buckets: dict[str, set[str]] = {}
    for val in non_null:
        if not isinstance(val, str):
            continue
        cleaned = val.strip()
        if not cleaned:
            continue
        buckets.setdefault(cleaned.lower(), set()).add(cleaned)

    collision_groups = [sorted(variants) for variants in buckets.values() if len(variants) > 1]
    examples = [" vs ".join(f"'{v}'" for v in grp[:3]) for grp in collision_groups[:3]]
    return len(collision_groups), examples


def _name_tokens(col_name: str) -> set[str]:
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", col_name)
    tokens = {t for t in re.split(r"[^a-z0-9]+", spaced.lower()) if t}
    return tokens | {"".join(sorted(tokens))} if tokens else tokens


def _is_identifier_like(col_name: str, series: pd.Series) -> bool:
    """Whether a column holds identifiers or personal details, where one row's value never fits another."""
    tokens = _name_tokens(col_name)
    if tokens & _IDENTIFIER_NAME_TOKENS:
        return True
    if "name" in tokens and (tokens & _PERSON_WORDS or tokens <= {"name"}):
        return True
    texts = series.dropna().head(2000)
    texts = texts[texts.map(lambda v: isinstance(v, str))].astype(str).str.strip()
    if texts.empty:
        return False
    sample = texts.head(500)
    if sample.map(lambda v: bool(_EMAIL_VALUE.match(v))).mean() >= 0.5:
        return True
    return bool(sample.map(lambda v: bool(_PHONE_VALUE.match(v)) and sum(c.isdigit() for c in v) >= 7).mean() >= 0.8)


_DIGIT_PATTERN = re.compile(r"\d")


def _numeric_text_scan(series: pd.Series) -> tuple[pd.Series, pd.Series, bool] | None:
    """Parse a text column as numbers: (values, bad-cell mask, whether formatting had to be stripped).

    Returns None straight away for columns that are clearly words (under 80% of a sample holds a
    digit), so names and categories cost almost nothing.
    """
    non_null = series.dropna()
    if non_null.empty:
        return None
    sample = non_null.head(400).astype(str).str.strip()
    sample = sample[~sample.str.lower().isin(MISSING_NUMBER_TOKENS)]
    if sample.empty or sample.str.contains(_DIGIT_PATTERN).mean() < 0.8:
        return None
    parsed, invalid = parse_number_column(series)
    plain = pd.to_numeric(pd.Series(pd.unique(non_null.astype(str).str.strip())), errors="coerce")
    return parsed, invalid, bool(plain.isna().any())


# A whole number written with dots between groups of three digits: "1.200", "12.500.000".
_DOT_THOUSANDS_ONLY = re.compile(r"^[+-]?[1-9]\d{0,2}(?:\.\d{3})+$")


def _detect_convertible_target(
    series: pd.Series, inferred_type: InferredType, scan: tuple[pd.Series, pd.Series, bool] | None
) -> str | None:
    """Detect if a text/categorical column parses as numbers (plain, currency, percent or accounting)."""
    if inferred_type not in ("categorical", "text") or scan is None:
        return None
    non_null = series.dropna()
    stripped = non_null.astype(str).str.strip()
    # Leading-zero codes (ZIPs, SKUs, account numbers) would lose their zeros as numbers.
    if bool(stripped.str.match(r"^[+-]?0\d").any()):
        return None
    # "1.200" is twelve hundred in a German file and 1.2 in an American one. If every value with a
    # dot could be a thousands group (and none, like "2.35", proves the dot is a decimal mark), the
    # upload kept the text on purpose: converting it here would guess, so suggest nothing.
    dotted = stripped[stripped.str.contains(".", regex=False)]
    if not dotted.empty and bool(dotted.str.match(_DOT_THOUSANDS_ONLY).all()):
        return None
    parsed, invalid, _ = scan
    # Only recommend conversions that convert_dtype can actually apply without dropping data.
    non_na_nums = parsed.dropna()
    if bool(invalid.any()) or non_na_nums.empty:
        return None

    if bool((non_na_nums % 1 == 0).all()):
        return "integer"
    return "float"


# ---------------------------------------------------------------------------------------------
# Dates written as text
# ---------------------------------------------------------------------------------------------

# Share of a text column's values that must look like dates before it is treated as a date column.
_DATE_COLUMN_SHARE = 0.8


class _DateScan:
    """What a text column's dates look like; nothing is decided for values that read two ways."""

    def __init__(self, counts: pd.Series) -> None:
        texts = [str(v) for v in counts.index]
        self.total = int(counts.sum())
        shaped = {t: date_parts(t) for t in texts}
        self.date_rows = int(sum(int(counts[t]) for t in texts if shaped[t] is not None))
        self.day_first, self.month_first, _ = date_order_evidence(texts)
        self.has_numeric = any(p is not None and p[0] == "numeric" for p in shaped.values())
        self.ambiguous_rows = 0
        self.ambiguous_examples: list[str] = []
        for t in texts:
            parts = shaped[t]
            if parts and parts[0] == "numeric" and parts[2] <= 12 and parts[3] <= 12 and parts[2] != parts[3]:
                self.ambiguous_rows += int(counts[t])
                self.ambiguous_examples.append(t)
        self.order: str | None
        if self.day_first and self.month_first:
            self.order = None  # contradictory: some values prove day-first, others month-first
        elif self.day_first:
            self.order = "DMY"
        elif self.month_first or not self.ambiguous_rows:
            self.order = "MDY"
        else:
            self.order = None  # every numeric date reads both ways
        self.impossible: list[str] = []
        self.non_dates: list[str] = []
        self.rows_to_rewrite = 0
        for t in texts:
            parts = shaped[t]
            if parts is None:
                self.non_dates.append(t)
                continue
            if self.order is None and parts[0] == "numeric":
                readings = {standardize_date_text(t, "DMY"), standardize_date_text(t, "MDY")}
                if readings == {None}:
                    self.impossible.append(t)
                continue
            iso = standardize_date_text(t, self.order or "MDY")
            if iso is None:
                self.impossible.append(t)
            elif iso != t:
                self.rows_to_rewrite += int(counts[t])

    @property
    def is_date_column(self) -> bool:
        return self.total > 0 and self.date_rows >= _DATE_COLUMN_SHARE * self.total


def _scan_dates(series: pd.Series, inferred_type: InferredType) -> _DateScan | None:
    """Scan a text column for dates such as 01/20/2026, Mar 19, 2026 or 2026-01-20."""
    if inferred_type not in ("categorical", "text"):
        return None
    sample = [v for v in series.dropna().head(200).tolist() if isinstance(v, str)]
    if not sample or sum(bool(_DIGIT_PATTERN.search(v)) for v in sample) < _DATE_COLUMN_SHARE * len(sample):
        return None  # words, not dates: costs almost nothing on long columns
    counts = series.value_counts(dropna=True, sort=False)
    strings = {}
    for value, count in counts.items():
        if isinstance(value, str):
            key = value.strip()
            if key.lower() not in MISSING_NUMBER_TOKENS:
                strings[key] = strings.get(key, 0) + int(count)
    if not strings:
        return None
    scan = _DateScan(pd.Series(strings, dtype="int64"))
    return scan if scan.is_date_column else None


# ---------------------------------------------------------------------------------------------
# Near-identical spellings ("North America" / "N. America" / "North Amercia")
# ---------------------------------------------------------------------------------------------

# Columns with more distinct values than this are free text, not categories; comparing every
# pair would also be slow.
_MAX_CLUSTER_DISTINCT = 200
_CLUSTER_PUNCTUATION = re.compile(r"[.,;:_'\"()/&-]+")


# Amounts such as "649.00", "(649.00)", "-299" or "Rs. 299.00". They are numbers, not spellings:
# "(649.00)" is a refund of "649.00", so they must never be offered for merging.
_NUMBER_LIKE = re.compile(
    r"^\s*[(+-]?\s*(?:rs\.?|inr|usd|eur|gbp|[$€£¥₹₩₽₺₦¢])?\s*[+-]?\d[\d.,\s]*%?\s*(?:cr|dr|/-)?\s*\)?\s*$",
    re.IGNORECASE,
)


def _cluster_key(text: str) -> str:
    return " ".join(_CLUSTER_PUNCTUATION.sub(" ", text.lower()).split())


def _edit_distance(a: str, b: str, limit: int) -> int:
    """Edit distance counting a swap of two neighbouring letters as one edit; stops past limit."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    prev2: list[int] = []
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                cur[j] = min(cur[j], prev2[j - 2] + 1)
        if min(cur) > limit:
            return limit + 1
        prev2, prev = prev, cur
    return prev[-1]


def _abbreviates(short_raw: str, long_key: str) -> bool:
    """'N. America' abbreviates 'north america': same words, a dotted word standing for a longer one."""
    short_words = [w for w in re.split(r"\s+", short_raw.strip().lower()) if w]
    long_words = long_key.split()
    if len(short_words) != len(long_words) or len(long_words) < 2:
        return False
    abbreviated = 0
    for short, full in zip(short_words, long_words):
        bare = _cluster_key(short)
        if bare == full:
            continue
        if short.endswith(".") and bare and full.startswith(bare) and len(bare) < len(full):
            abbreviated += 1
            continue
        return False
    return abbreviated > 0 and abbreviated < len(long_words)


def _similar_spellings(a_raw: str, a_key: str, b_raw: str, b_key: str) -> bool:
    if a_key == b_key:
        return True
    if _abbreviates(a_raw, b_key) or _abbreviates(b_raw, a_key):
        return True
    # Numbers and one-letter words carry meaning ("Plan 1"/"Plan 2", "Group A"/"Group B").
    if re.sub(r"\D", "", a_key) != re.sub(r"\D", "", b_key):
        return False
    a_words, b_words = a_key.split(), b_key.split()
    if len(a_words) == len(b_words) and any(
        x != y and (len(x) == 1 or len(y) == 1) for x, y in zip(a_words, b_words)
    ):
        return False
    shorter = min(len(a_key), len(b_key))
    limit = 2 if shorter >= 10 else 1 if shorter >= 6 else 0
    if limit == 0 or a_key[0] != b_key[0]:
        return False
    return _edit_distance(a_key, b_key, limit) <= limit


def _detect_text_clusters(series: pd.Series) -> list[TextCluster]:
    """Groups of category spellings that probably mean the same thing, for the user to merge.

    Only suggests: nothing is changed until the user picks the value to keep. Groups that differ
    only by letter case are left to the casing fix.
    """
    texts = series.dropna()
    texts = texts[texts.map(lambda v: isinstance(v, str))]
    if texts.empty:
        return []
    counts = texts.value_counts()
    if len(counts) < 2 or len(counts) > _MAX_CLUSTER_DISTINCT:
        return []
    values = [str(v) for v in counts.index]
    keys = ["" if _NUMBER_LIKE.match(v) else _cluster_key(v) for v in values]
    parent = list(range(len(values)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(len(values)):
        if not keys[i]:
            continue
        for j in range(i + 1, len(values)):
            if keys[j] and find(i) != find(j) and _similar_spellings(values[i], keys[i], values[j], keys[j]):
                parent[find(j)] = find(i)

    groups: dict[int, list[int]] = {}
    for i in range(len(values)):
        groups.setdefault(find(i), []).append(i)
    total = int(counts.sum())
    clusters: list[TextCluster] = []
    for members in groups.values():
        if len(members) < 2 or len({values[i].strip().lower() for i in members}) < 2:
            continue
        members.sort(key=lambda i: -int(counts.iloc[i]))  # value_counts order: most common first
        clusters.append(
            TextCluster(
                variants=[
                    CategoryFrequency(
                        value=values[i],
                        count=int(counts.iloc[i]),
                        percentage=round(int(counts.iloc[i]) / total * 100.0, 2),
                    )
                    for i in members
                ],
                suggested_value=values[members[0]].strip(),
            )
        )
    clusters.sort(key=lambda c: -sum(v.count for v in c.variants))
    return clusters[:10]


# ---------------------------------------------------------------------------------------------
# Near-duplicate rows (same key, different details)
# ---------------------------------------------------------------------------------------------

_KEY_NAME_TOKENS = frozenset({"id", "uuid", "guid", "email", "mail"})
# A key column must be almost entirely unique; a customer_id that repeats on every order is not one.
_MIN_KEY_UNIQUENESS = 0.9
_MAX_NEAR_DUPLICATE_GROUPS = 20


def _key_column_candidates(df: pd.DataFrame) -> list[str]:
    candidates: list[str] = []
    for col in df.columns:
        series = df[col]
        if pd.api.types.is_bool_dtype(series) or pd.api.types.is_float_dtype(series):
            continue
        tokens = _name_tokens(str(col))
        named_key = bool(tokens & _KEY_NAME_TOKENS) or str(col).lower().endswith("id")
        if not named_key and series.dtype == object:
            sample = series.dropna().head(200)
            named_key = bool(
                len(sample) and sample.map(lambda v: isinstance(v, str) and bool(_EMAIL_VALUE.match(v.strip()))).mean() >= 0.8
            )
        if named_key:
            candidates.append(col)
    return candidates


def _key_values(series: pd.Series) -> pd.Series:
    """Key values compared loosely: surrounding spaces and (for text) letter case don't matter."""
    if series.dtype != object:
        return series
    distinct = pd.unique(series.dropna())
    lookup = {v: (v.strip().lower() if isinstance(v, str) else v) for v in distinct}
    return series.map(lookup)


def _detect_near_duplicates(df: pd.DataFrame) -> tuple[list[NearDuplicateGroup], int]:
    """Rows sharing a key (an ID or email) that differ elsewhere: shown for review, never deleted."""
    if df.shape[0] < 2:
        return [], 0
    positions = {label: pos for pos, label in enumerate(df.index)}
    groups: list[NearDuplicateGroup] = []
    total = 0
    for key_col in _key_column_candidates(df):
        if df[key_col].dtype != object and df[key_col].dropna().is_unique:
            continue  # a clean numeric key: nothing repeats
        keys = _key_values(df[key_col]).dropna()
        keys = keys[keys.map(lambda v: not (isinstance(v, str) and v == ""))]
        if len(keys) < 2 or keys.nunique() / len(keys) < _MIN_KEY_UNIQUENESS:
            continue
        repeated = keys[keys.duplicated(keep=False)]
        if repeated.empty:
            continue
        for _key, labels in repeated.groupby(repeated, sort=False).groups.items():
            labels = list(labels)
            rows = df.loc[labels]
            differing = [
                str(c)
                for c in df.columns
                if c != key_col and len({repr(to_json_safe_cell(v)) for v in rows[c].tolist()}) > 1
            ]
            if not differing:
                continue  # exact duplicates: the duplicate-row fix already handles these
            total += 1
            if len(groups) >= _MAX_NEAR_DUPLICATE_GROUPS:
                continue
            shown = [key_col, *[c for c in df.columns if str(c) in differing]]
            groups.append(
                NearDuplicateGroup(
                    key_column=str(key_col),
                    key_value=str(to_json_safe_cell(rows[key_col].iloc[0])),
                    row_numbers=[positions[label] + 1 for label in labels[:10]],
                    differing_columns=differing,
                    rows=[
                        {str(c): to_json_safe_cell(rows.loc[label, c]) for c in shown}
                        for label in labels[:10]
                    ],
                )
            )
    return groups, total


def _grade_from_score(score: float) -> Literal["Excellent", "Good", "Fair", "Poor"]:
    if score >= 90.0:
        return "Excellent"
    if score >= 75.0:
        return "Good"
    if score >= 50.0:
        return "Fair"
    return "Poor"


def profile_dataframe(
    df: pd.DataFrame,
    dataset_id: str,
    filename: str,
    version: int = 0,
) -> DatasetProfileReport:
    """Profile a DataFrame without mutating it and generate quality metrics & recommendations."""
    row_count = int(df.shape[0])
    column_count = int(df.shape[1])
    total_cells = row_count * column_count

    missing_cell_count = int(df.isna().sum().sum())
    missing_percentage = round((missing_cell_count / total_cells) * 100.0, 2) if total_cells > 0 else 0.0

    duplicate_row_count = int(df.duplicated().sum()) if row_count > 0 else 0
    duplicate_percentage = round((duplicate_row_count / row_count) * 100.0, 2) if row_count > 0 else 0.0

    column_profiles: list[ColumnProfile] = []
    recommendations: list[CleaningRecommendation] = []

    if duplicate_row_count > 0:
        recommendations.append(
            CleaningRecommendation(
                id="rec-remove-duplicates",
                operation_type="remove_duplicates",
                title=f"Remove {duplicate_row_count} duplicate row(s)",
                description=(
                    f"Detected {duplicate_row_count} exact duplicate row(s) "
                    f"({duplicate_percentage}% of dataset). Deduplicating preserves the first occurrence."
                ),
                impact_summary=f"Removes {duplicate_row_count} duplicate row(s)",
                priority="high",
                column=None,
                suggested_params={},
            )
        )

    total_numeric_non_null = 0
    total_outlier_cells = 0
    total_text_non_null = 0
    total_whitespace_issues = 0
    flagged_rows: list[FlaggedAnomalyRow] = []

    if duplicate_row_count > 0:
        dup_mask = df.duplicated(keep="first")
        for idx in df.index[dup_mask][:3]:
            row_dict = {str(c): to_json_safe_cell(df.loc[idx, c]) for c in df.columns[:5]}
            flagged_rows.append(
                FlaggedAnomalyRow(
                    row_number=int(idx) + 1 if isinstance(idx, (int, np.integer)) else 1,
                    column="(Entire Row)",
                    value="Exact duplicate",
                    reason="Identical to an earlier row",
                    row_preview=row_dict,
                )
            )

    for col_name in df.columns:
        col_str = str(col_name)
        series = df[col_name]
        inferred_type = _infer_column_type(series)
        missing_count = int(series.isna().sum())
        non_null_count = row_count - missing_count
        col_missing_pct = round((missing_count / row_count) * 100.0, 2) if row_count > 0 else 0.0
        unique_count = int(series.nunique(dropna=True))

        whitespace_dirty, text_count = _count_whitespace_issues(series)
        total_whitespace_issues += whitespace_dirty
        total_text_non_null += text_count
        case_collisions, collision_examples = (
            _detect_case_collisions(series)
            if inferred_type in ("categorical", "text")
            else (0, [])
        )

        numeric_stats: NumericStats | None = None
        top_categories: list[CategoryFrequency] = []
        issues: list[str] = []

        if inferred_type == "numeric":
            numeric_stats = _compute_numeric_stats(series)
            total_numeric_non_null += non_null_count
            total_outlier_cells += numeric_stats.outlier_count

            if numeric_stats.outlier_count > 0:
                issues.append(
                    f"{numeric_stats.outlier_count} IQR outlier(s) outside "
                    f"[{numeric_stats.outlier_lower_bound}, {numeric_stats.outlier_upper_bound}]"
                )
                if (
                    numeric_stats.outlier_lower_bound is not None
                    and numeric_stats.outlier_upper_bound is not None
                ):
                    num_vals = pd.to_numeric(series, errors="coerce")
                    out_mask = (num_vals < numeric_stats.outlier_lower_bound) | (
                        num_vals > numeric_stats.outlier_upper_bound
                    )
                    for idx in df.index[out_mask][:4]:
                        if len(flagged_rows) >= 10:
                            break
                        val = num_vals.loc[idx]
                        row_dict = {str(c): to_json_safe_cell(df.loc[idx, c]) for c in df.columns[:5]}
                        flagged_rows.append(
                            FlaggedAnomalyRow(
                                row_number=int(idx) + 1 if isinstance(idx, (int, np.integer)) else 1,
                                column=col_str,
                                value=str(to_json_safe_cell(val)),
                                reason=(
                                    f"Outside IQR range [{numeric_stats.outlier_lower_bound}, "
                                    f"{numeric_stats.outlier_upper_bound}]"
                                ),
                                row_preview=row_dict,
                            )
                        )
        else:
            top_categories = _compute_top_categories(series)

        if missing_count > 0:
            issues.append(f"{missing_count} missing value(s) ({col_missing_pct}%)")

        if whitespace_dirty > 0:
            issues.append(f"{whitespace_dirty} value(s) with leading/trailing whitespace")

        if case_collisions > 0:
            issues.append(
                f"{case_collisions} inconsistent casing group(s) ({'; '.join(collision_examples)})"
            )

        scan = _numeric_text_scan(series) if inferred_type in ("categorical", "text") else None
        convertible_target = _detect_convertible_target(series, inferred_type, scan)
        formatted_numbers = False
        if convertible_target is not None and scan is not None:
            formatted_numbers = scan[2]
            issues.append(
                f"Numbers stored as text (with currency, % or separators) — looks {convertible_target}"
                if formatted_numbers
                else f"Stored as text but looks {convertible_target}"
            )
            if formatted_numbers:
                # Counted as formatting problems: sums and charts can't use these cells yet.
                total_whitespace_issues += non_null_count
                total_text_non_null += max(0, non_null_count - text_count)
        elif scan is not None and non_null_count >= 5:
            parsed, invalid, _ = scan
            bad = int(invalid.sum())
            if parsed.notna().sum() >= 0.8 * non_null_count and 0 < bad:
                examples = ", ".join(repr(v) for v in series[invalid].astype(str).unique()[:3])
                issues.append(f"{bad} value(s) aren't numbers in a mostly-numeric column ({examples})")

        date_scan = _scan_dates(series, inferred_type) if convertible_target is None else None
        if date_scan is not None:
            if date_scan.day_first and date_scan.month_first:
                issues.append(
                    "Mixes day-first dates (like 25/03/2026) and month-first dates (like 03/25/2026); "
                    "left as they are because no single reading fits every row"
                )
            elif date_scan.order is None:
                issues.append(
                    f"{date_scan.ambiguous_rows} date(s) read both ways, day/month or month/day "
                    f"(e.g. {', '.join(repr(v) for v in date_scan.ambiguous_examples[:2])}); "
                    "DataPilot won't guess. Choose the order under Custom cleaning"
                )
            elif date_scan.ambiguous_rows:
                issues.append(
                    f"{date_scan.ambiguous_rows} date(s) such as {date_scan.ambiguous_examples[0]!r} read both ways; "
                    f"other rows show this column is {'day' if date_scan.order == 'DMY' else 'month'}-first, "
                    "so review before rewriting them"
                )
            if date_scan.impossible:
                issues.append(
                    f"{len(date_scan.impossible)} impossible date(s) "
                    f"({', '.join(repr(v) for v in date_scan.impossible[:3])}), left unchanged"
                )
                bad_mask = series.map(lambda v: isinstance(v, str) and v.strip() in date_scan.impossible)
                for idx in df.index[bad_mask][:3]:
                    if len(flagged_rows) >= 10:
                        break
                    flagged_rows.append(
                        FlaggedAnomalyRow(
                            row_number=int(idx) + 1 if isinstance(idx, (int, np.integer)) else 1,
                            column=col_str,
                            value=str(series.loc[idx]),
                            reason="Not a real calendar date",
                            row_preview={str(c): to_json_safe_cell(df.loc[idx, c]) for c in df.columns[:5]},
                        )
                    )
            if date_scan.order is not None and date_scan.rows_to_rewrite:
                issues.append(f"{date_scan.rows_to_rewrite} date(s) not written as YYYY-MM-DD")

        text_clusters: list[TextCluster] = []
        if (
            inferred_type == "categorical"
            and 2 <= unique_count <= _MAX_CLUSTER_DISTINCT
            and date_scan is None
            and convertible_target is None
            and not _is_identifier_like(col_str, series)
        ):
            text_clusters = _detect_text_clusters(series)
            if text_clusters:
                examples = " / ".join(repr(v.value) for v in text_clusters[0].variants[:3])
                issues.append(
                    f"{len(text_clusters)} group(s) of near-identical spellings ({examples}); "
                    "review them and pick the value to keep"
                )

        # A blank email, ID or nearly-unique value has no stand-in: filling it with the most
        # common (or average) value would copy or invent another record's details.
        keep_missing = missing_count > 0 and (
            inferred_type == "text" or _is_identifier_like(col_str, series)
        )
        if keep_missing:
            issues.append(
                "Missing values left as they are: this looks like an identifier, personal detail or "
                "free text, so no other row's value can stand in for them"
            )

        # Determine column status
        if col_missing_pct >= 20.0 or (numeric_stats and numeric_stats.outlier_percentage >= 15.0):
            quality_status: Literal["good", "warning", "needs_attention"] = "needs_attention"
        elif issues:
            quality_status = "warning"
        else:
            quality_status = "good"

        column_profiles.append(
            ColumnProfile(
                name=col_str,
                inferred_type=inferred_type,
                pandas_dtype=str(series.dtype),
                total_count=row_count,
                non_null_count=non_null_count,
                missing_count=missing_count,
                missing_percentage=col_missing_pct,
                unique_count=unique_count,
                whitespace_issue_count=whitespace_dirty,
                case_collision_count=case_collisions,
                case_collision_examples=collision_examples,
                quality_status=quality_status,
                issues=issues,
                numeric_stats=numeric_stats,
                top_categories=top_categories,
                text_clusters=text_clusters,
            )
        )

        # Deterministic rule-based recommendations per column
        if keep_missing:
            pass  # flagged in the column's issues; the user decides (custom value or drop rows)
        elif missing_count > 0 and inferred_type == "numeric" and non_null_count > 0:
            use_median = bool(
                numeric_stats
                and (
                    (numeric_stats.skewness is not None and abs(numeric_stats.skewness) > 1.0)
                    or numeric_stats.outlier_count > 0
                )
            )
            strategy = "median" if use_median else "mean"
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-fill-num-{col_str}",
                    operation_type="fill_missing_numeric",
                    title=f"Fill missing '{col_str}' with {strategy}",
                    description=(
                        f"Column '{col_str}' has {missing_count} missing numeric value(s). "
                        + (
                            "Median is recommended because outliers or skewness were detected."
                            if use_median
                            else "Mean is recommended for this symmetric numeric distribution."
                        )
                    ),
                    impact_summary=f"Fills {missing_count} missing cell(s)",
                    priority="high" if col_missing_pct >= 10.0 else "medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "strategy": strategy},
                    # A filled-in number is made up: a blank deposit means no deposit, and a blank
                    # rating means no answer. Only the person can say a stand-in is right.
                    auto_apply=False,
                )
            )
        elif missing_count > 0 and inferred_type in ("categorical", "boolean") and non_null_count > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-fill-cat-{col_str}",
                    operation_type="fill_missing_categorical",
                    title=f"Fill missing '{col_str}' with mode",
                    description=(
                        f"Column '{col_str}' has {missing_count} missing value(s). "
                        "Imputing with the most frequent category (mode) preserves row count."
                    ),
                    impact_summary=f"Fills {missing_count} missing cell(s)",
                    priority="high" if col_missing_pct >= 10.0 else "medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "strategy": "mode"},
                    # Copying the most common value invents a status, city or answer for that row.
                    auto_apply=False,
                )
            )

        if whitespace_dirty > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-trim-{col_str}",
                    operation_type="trim_whitespace",
                    title=f"Trim whitespace in '{col_str}'",
                    description=(
                        f"{whitespace_dirty} text value(s) contain extra leading or trailing spaces, "
                        "which can fragment categories and duplicate checks."
                    ),
                    impact_summary=f"Cleans {whitespace_dirty} cell(s)",
                    priority="medium",
                    column=col_str,
                    suggested_params={"columns": [col_str]},
                )
            )

        if case_collisions > 0:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-case-{col_str}",
                    operation_type="standardize_text_case",
                    title=f"Standardize letter casing in '{col_str}'",
                    description=(
                        f"Found {case_collisions} group(s) differing only by capitalization "
                        f"({'; '.join(collision_examples)}), which splits identical categories. "
                        "Each group is merged to its most common spelling; other values are untouched."
                    ),
                    impact_summary=f"Merges {case_collisions} inconsistent category group(s)",
                    priority="medium",
                    column=col_str,
                    suggested_params={"columns": [col_str], "case_style": "most_frequent"},
                )
            )

        if date_scan is not None and date_scan.order is not None and date_scan.rows_to_rewrite:
            ambiguous_note = (
                f" {date_scan.ambiguous_rows} value(s) such as {date_scan.ambiguous_examples[0]!r} read both "
                f"ways; they are read {'day' if date_scan.order == 'DMY' else 'month'}-first like the rest "
                "of the column, so this fix is never applied automatically."
                if date_scan.ambiguous_rows
                else ""
            )
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-dates-{col_str}",
                    operation_type="standardize_dates",
                    title=f"Write dates in '{col_str}' as YYYY-MM-DD",
                    description=(
                        f"{date_scan.rows_to_rewrite} date(s) in '{col_str}' use other formats "
                        "(like 01/20/2026 or Mar 19, 2026). Rewriting them as YYYY-MM-DD makes the column "
                        "sort and filter correctly; impossible dates and other text are left as they are."
                        + ambiguous_note
                    ),
                    impact_summary=f"Rewrites {date_scan.rows_to_rewrite} date(s)",
                    priority="medium",
                    column=col_str,
                    suggested_params={
                        "columns": [col_str],
                        "date_order": date_scan.order if date_scan.has_numeric else "auto",
                    },
                    auto_apply=date_scan.ambiguous_rows == 0,
                )
            )

        if convertible_target is not None:
            recommendations.append(
                CleaningRecommendation(
                    id=f"rec-dtype-{col_str}",
                    operation_type="convert_dtype",
                    title=f"Convert '{col_str}' to {convertible_target}",
                    description=(
                        f"Values in '{col_str}' are stored as text with currency symbols, % signs, "
                        "thousands separators or (accounting) negatives; converting keeps the numbers "
                        f"as {convertible_target}s so they can be summed and charted."
                        if formatted_numbers
                        else f"Values in '{col_str}' are stored as text but parse cleanly as {convertible_target}."
                    ),
                    impact_summary=f"Converts '{col_str}' dtype to {convertible_target}",
                    priority="low",
                    column=col_str,
                    suggested_params={"columns": [col_str], "target_dtype": convertible_target},
                )
            )

    near_duplicate_groups, near_duplicate_group_count = _detect_near_duplicates(df)

    # Calculate deterministic, documented 0-100 quality score
    completeness_score = (
        40.0 * (1.0 - (missing_cell_count / total_cells)) if total_cells > 0 else 40.0
    )
    uniqueness_score = (
        25.0 * (1.0 - (duplicate_row_count / row_count)) if row_count > 0 else 25.0
    )
    outlier_score = (
        20.0 * (1.0 - (total_outlier_cells / total_numeric_non_null))
        if total_numeric_non_null > 0
        else 20.0
    )
    formatting_score = (
        15.0 * (1.0 - (total_whitespace_issues / total_text_non_null))
        if total_text_non_null > 0
        else 15.0
    )

    completeness_rounded = round(max(0.0, min(40.0, completeness_score)), 2)
    uniqueness_rounded = round(max(0.0, min(25.0, uniqueness_score)), 2)
    outlier_rounded = round(max(0.0, min(20.0, outlier_score)), 2)
    formatting_rounded = round(max(0.0, min(15.0, formatting_score)), 2)

    quality_score = round(
        max(
            0.0,
            min(
                100.0,
                completeness_rounded + uniqueness_rounded + outlier_rounded + formatting_rounded,
            ),
        ),
        1,
    )

    return DatasetProfileReport(
        dataset_id=dataset_id,
        filename=filename,
        version=version,
        row_count=row_count,
        column_count=column_count,
        total_cells=total_cells,
        missing_cell_count=missing_cell_count,
        missing_percentage=missing_percentage,
        duplicate_row_count=duplicate_row_count,
        duplicate_percentage=duplicate_percentage,
        quality_score=quality_score,
        quality_grade=_grade_from_score(quality_score),
        score_breakdown=QualityScoreBreakdown(
            completeness_score=completeness_rounded,
            uniqueness_score=uniqueness_rounded,
            outlier_score=outlier_rounded,
            formatting_score=formatting_rounded,
            formula_summary=QUALITY_FORMULA_SUMMARY,
        ),
        columns=column_profiles,
        recommendations=recommendations,
        flagged_rows=flagged_rows[:10],
        near_duplicate_groups=near_duplicate_groups,
        near_duplicate_group_count=near_duplicate_group_count,
    )
