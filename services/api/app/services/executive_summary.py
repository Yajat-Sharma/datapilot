"""Smart dataset domain detection and plain-English Executive Summary generator."""

import re
from typing import Iterable

import pandas as pd

from app.schemas.eda import (
    CategoricalEdaSummary,
    CorrelationAnalysis,
    EdaOverview,
    NumericEdaSummary,
    RelationshipAnalysis,
)
from app.schemas.executive_summary import (
    DomainDetectionResult,
    ExecutiveSummary,
    KeyMetricHighlight,
    PlainFinding,
)


def _tokenize_name(name: str) -> set[str]:
    """Split snake_case, kebab-case, spaces, and camelCase column names into lowercase tokens."""
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name)
    parts = re.split(r"[^a-zA-Z0-9]+", spaced.lower())
    return {p for p in parts if p}


def _fmt_number(value: float | int | None) -> str:
    if value is None:
        return "—"
    if isinstance(value, int) or float(value).is_integer():
        return f"{int(round(float(value))):,}"
    if abs(float(value)) >= 100:
        return f"{float(value):,.2f}"
    return f"{float(value):,.2f}".rstrip("0").rstrip(".")


def _find_matching_column(
    candidates: Iterable[str],
    preferred_tokens: tuple[str, ...],
    excluded: set[str] | None = None,
) -> str | None:
    """Return the first column whose normalized name contains any preferred token."""
    excluded = excluded or set()
    for token in preferred_tokens:
        for col in candidates:
            if col in excluded:
                continue
            tokens = _tokenize_name(col)
            if token in tokens or token in col.lower():
                return col
    return None


def _detect_dataset_domain(
    df: pd.DataFrame,
    numeric_cols: list[str],
    categorical_cols: list[str],
) -> DomainDetectionResult:
    """Classify dataset structure conservatively using actual present columns."""
    all_cols = [str(c) for c in df.columns]

    # Financial signals
    income_col = _find_matching_column(numeric_cols, ("income", "credit", "inflow", "earnings"))
    expense_col = _find_matching_column(
        numeric_cols, ("expense", "expenses", "debit", "outflow", "cost", "spend"), excluded={income_col or ""}
    )
    balance_col = _find_matching_column(numeric_cols, ("balance", "profit", "margin", "cashflow", "net"))
    account_col = _find_matching_column(all_cols, ("account", "ledger", "transaction", "txn"))

    financial_signals = sum(1 for x in (income_col, expense_col, balance_col, account_col) if x is not None)
    if (income_col and expense_col) or (balance_col and (income_col or expense_col or account_col)) or financial_signals >= 3:
        matched = {
            k: v
            for k, v in {
                "income": income_col,
                "expense": expense_col,
                "balance": balance_col,
                "account": account_col,
            }.items()
            if v is not None
        }
        return DomainDetectionResult(
            domain="financial",
            domain_label="Financial Dataset",
            confidence="high" if len(matched) >= 2 else "medium",
            matched_columns=matched,
            rationale=f"Identified financial columns ({', '.join(matched.values())}).",
        )

    # Sales signals
    revenue_col = _find_matching_column(
        numeric_cols, ("revenue", "sales", "amount", "total", "subtotal", "gmv", "price")
    )
    order_col = _find_matching_column(all_cols, ("order", "invoice", "receipt", "sale"))
    product_col = _find_matching_column(
        categorical_cols, ("product", "item", "sku", "category", "brand")
    )
    quantity_col = _find_matching_column(numeric_cols, ("quantity", "qty", "units"), excluded={revenue_col or ""})

    sales_signals = sum(1 for x in (revenue_col, order_col, product_col, quantity_col) if x is not None)
    if revenue_col and sales_signals >= 2:
        matched = {
            k: v
            for k, v in {
                "revenue": revenue_col,
                "order": order_col,
                "product": product_col,
                "quantity": quantity_col,
            }.items()
            if v is not None
        }
        return DomainDetectionResult(
            domain="sales",
            domain_label="Sales Dataset",
            confidence="high" if len(matched) >= 3 else "medium",
            matched_columns=matched,
            rationale=f"Identified sales and order columns ({', '.join(matched.values())}).",
        )

    # Customer signals
    customer_col = _find_matching_column(all_cols, ("customer", "client", "member", "user", "subscriber"))
    segment_col = _find_matching_column(
        categorical_cols, ("segment", "tier", "plan", "cohort", "region", "country", "status")
    )
    activity_col = _find_matching_column(
        numeric_cols, ("orders", "purchases", "visits", "sessions", "spend", "ltv", "tenure")
    )
    churn_col = _find_matching_column(all_cols, ("churn", "retained", "active", "signup"))

    customer_signals = sum(1 for x in (customer_col, segment_col, activity_col, churn_col) if x is not None)
    if customer_col and customer_signals >= 2:
        matched = {
            k: v
            for k, v in {
                "customer": customer_col,
                "segment": segment_col,
                "activity": activity_col,
                "retention": churn_col,
            }.items()
            if v is not None
        }
        return DomainDetectionResult(
            domain="customer",
            domain_label="Customer Dataset",
            confidence="high" if len(matched) >= 3 else "medium",
            matched_columns=matched,
            rationale=f"Identified customer and activity columns ({', '.join(matched.values())}).",
        )

    # Operational signals
    op_entity_col = _find_matching_column(
        all_cols,
        ("ticket", "incident", "task", "shipment", "delivery", "request", "workorder", "job", "issue", "case"),
    )
    op_timing_col = _find_matching_column(
        numeric_cols,
        ("duration", "latency", "resolution", "sla", "downtime", "wait", "lead_time", "cycle_time", "throughput", "delay", "hours", "minutes"),
    )
    op_status_col = _find_matching_column(
        categorical_cols,
        ("status", "priority", "severity", "stage", "state"),
    )
    op_owner_col = _find_matching_column(
        all_cols,
        ("team", "agent", "assignee", "warehouse", "facility", "department", "operator"),
        excluded={op_entity_col or "", op_status_col or ""},
    )

    operational_signals = sum(1 for x in (op_entity_col, op_timing_col, op_status_col, op_owner_col) if x is not None)
    if (op_entity_col or op_timing_col) and operational_signals >= 2:
        matched = {
            k: v
            for k, v in {
                "work_item": op_entity_col,
                "timing": op_timing_col,
                "status": op_status_col,
                "owner": op_owner_col,
            }.items()
            if v is not None
        }
        return DomainDetectionResult(
            domain="operational",
            domain_label="Operational Dataset",
            confidence="high" if len(matched) >= 3 else "medium",
            matched_columns=matched,
            rationale=f"Identified operational workflow columns ({', '.join(matched.values())}).",
        )

    return DomainDetectionResult(
        domain="generic",
        domain_label="General Tabular Dataset",
        confidence="high",
        matched_columns={},
        rationale="Summarized directly from row/column structure without domain-specific column assumptions.",
    )


def _build_headline_metrics(
    df: pd.DataFrame,
    overview: EdaOverview,
    domain_info: DomainDetectionResult,
    numeric_by_name: dict[str, NumericEdaSummary],
    categorical_by_name: dict[str, CategoricalEdaSummary],
) -> list[KeyMetricHighlight]:
    """Compute up to 4 verified headline metrics strictly from columns that exist."""
    metrics: list[KeyMetricHighlight] = []
    matched = domain_info.matched_columns

    if overview.row_count == 0:
        return [
            KeyMetricHighlight(
                id="metric-rows",
                label="Rows",
                value_formatted="0",
                context="Empty table (headers only)",
            ),
            KeyMetricHighlight(
                id="metric-cols",
                label="Columns",
                value_formatted=str(overview.column_count),
                context="Detected header columns",
            ),
        ]

    if domain_info.domain == "sales":
        rev_col = matched.get("revenue")
        order_col = matched.get("order")
        prod_col = matched.get("product")
        if rev_col and rev_col in numeric_by_name and numeric_by_name[rev_col].count > 0:
            rev_series = pd.to_numeric(df[rev_col], errors="coerce").dropna()
            metrics.append(
                KeyMetricHighlight(
                    id="metric-total-revenue",
                    label=f"Total ({rev_col})",
                    value_formatted=_fmt_number(float(rev_series.sum())),
                    source_column=rev_col,
                    context=f"Sum across {len(rev_series):,} records",
                )
            )
            metrics.append(
                KeyMetricHighlight(
                    id="metric-avg-order",
                    label=f"Average ({rev_col})",
                    value_formatted=_fmt_number(numeric_by_name[rev_col].mean),
                    source_column=rev_col,
                    context="Mean value per record",
                )
            )
        if order_col:
            order_count = int(df[order_col].dropna().nunique())
            metrics.append(
                KeyMetricHighlight(
                    id="metric-orders",
                    label="Orders",
                    value_formatted=_fmt_number(order_count),
                    source_column=order_col,
                    context=f"Different '{order_col}' values",
                )
            )
        if prod_col and prod_col in categorical_by_name and categorical_by_name[prod_col].mode:
            cat = categorical_by_name[prod_col]
            metrics.append(
                KeyMetricHighlight(
                    id="metric-top-product",
                    label=f"Most Frequent ({prod_col})",
                    value_formatted=str(cat.mode),
                    source_column=prod_col,
                    context=f"{cat.mode_percentage}% of entries",
                )
            )

    elif domain_info.domain == "customer":
        cust_col = matched.get("customer")
        seg_col = matched.get("segment")
        act_col = matched.get("activity")
        if cust_col:
            unique_custs = int(df[cust_col].dropna().nunique())
            non_null_rows = int(df[cust_col].dropna().shape[0])
            metrics.append(
                KeyMetricHighlight(
                    id="metric-customers",
                    label=f"Unique ({cust_col})",
                    value_formatted=_fmt_number(unique_custs),
                    source_column=cust_col,
                    context=f"Out of {non_null_rows:,} non-missing entries",
                )
            )
            if unique_custs > 0 and non_null_rows > unique_custs:
                repeat_rows = non_null_rows - unique_custs
                metrics.append(
                    KeyMetricHighlight(
                        id="metric-repeat",
                        label="Repeat Records",
                        value_formatted=_fmt_number(repeat_rows),
                        source_column=cust_col,
                        context="Additional rows sharing an existing customer ID",
                    )
                )
        if seg_col and seg_col in categorical_by_name and categorical_by_name[seg_col].mode:
            seg = categorical_by_name[seg_col]
            metrics.append(
                KeyMetricHighlight(
                    id="metric-top-segment",
                    label=f"Top Segment ({seg_col})",
                    value_formatted=str(seg.mode),
                    source_column=seg_col,
                    context=f"{seg.mode_percentage}% of records",
                )
            )
        if act_col and act_col in numeric_by_name and numeric_by_name[act_col].count > 0:
            metrics.append(
                KeyMetricHighlight(
                    id="metric-activity",
                    label=f"Average ({act_col})",
                    value_formatted=_fmt_number(numeric_by_name[act_col].mean),
                    source_column=act_col,
                    context=f"Median {_fmt_number(numeric_by_name[act_col].median)}",
                )
            )

    elif domain_info.domain == "financial":
        inc_col = matched.get("income")
        exp_col = matched.get("expense")
        bal_col = matched.get("balance")
        if inc_col and inc_col in numeric_by_name and numeric_by_name[inc_col].count > 0:
            inc_sum = float(pd.to_numeric(df[inc_col], errors="coerce").dropna().sum())
            metrics.append(
                KeyMetricHighlight(
                    id="metric-income",
                    label=f"Total ({inc_col})",
                    value_formatted=_fmt_number(inc_sum),
                    source_column=inc_col,
                    context="Sum of recorded inflows",
                )
            )
        if exp_col and exp_col in numeric_by_name and numeric_by_name[exp_col].count > 0:
            exp_sum = float(pd.to_numeric(df[exp_col], errors="coerce").dropna().sum())
            metrics.append(
                KeyMetricHighlight(
                    id="metric-expense",
                    label=f"Total ({exp_col})",
                    value_formatted=_fmt_number(exp_sum),
                    source_column=exp_col,
                    context="Sum of recorded outflows",
                )
            )
        if inc_col and exp_col and inc_col in numeric_by_name and exp_col in numeric_by_name:
            inc_sum = float(pd.to_numeric(df[inc_col], errors="coerce").dropna().sum())
            exp_sum = float(pd.to_numeric(df[exp_col], errors="coerce").dropna().sum())
            metrics.append(
                KeyMetricHighlight(
                    id="metric-net",
                    label="Net Difference",
                    value_formatted=_fmt_number(inc_sum - exp_sum),
                    context=f"{inc_col} minus {exp_col}",
                )
            )
        elif bal_col and bal_col in numeric_by_name and numeric_by_name[bal_col].count > 0:
            metrics.append(
                KeyMetricHighlight(
                    id="metric-balance",
                    label=f"Average ({bal_col})",
                    value_formatted=_fmt_number(numeric_by_name[bal_col].mean),
                    source_column=bal_col,
                    context=f"Range {_fmt_number(numeric_by_name[bal_col].min)} to {_fmt_number(numeric_by_name[bal_col].max)}",
                )
            )

    elif domain_info.domain == "operational":
        timing_col = matched.get("timing")
        work_col = matched.get("work_item")
        status_col = matched.get("status")
        if timing_col and timing_col in numeric_by_name and numeric_by_name[timing_col].count > 0:
            stat = numeric_by_name[timing_col]
            metrics.append(
                KeyMetricHighlight(
                    id="metric-op-timing",
                    label=f"Average ({timing_col})",
                    value_formatted=_fmt_number(stat.mean),
                    source_column=timing_col,
                    context=f"Median {_fmt_number(stat.median)} (max {_fmt_number(stat.max)})",
                )
            )
        if work_col:
            work_count = int(df[work_col].dropna().nunique())
            metrics.append(
                KeyMetricHighlight(
                    id="metric-op-items",
                    label=f"Unique ({work_col})",
                    value_formatted=_fmt_number(work_count),
                    source_column=work_col,
                    context=f"Across {overview.row_count:,} total rows",
                )
            )
        if status_col and status_col in categorical_by_name and categorical_by_name[status_col].mode:
            st = categorical_by_name[status_col]
            metrics.append(
                KeyMetricHighlight(
                    id="metric-op-status",
                    label=f"Most Common ({status_col})",
                    value_formatted=str(st.mode),
                    source_column=status_col,
                    context=f"{st.mode_percentage}% of entries",
                )
            )

    # Always fill remaining slots up to 4 with verified general structural metrics if needed.
    if len(metrics) < 3:
        metrics.append(
            KeyMetricHighlight(
                id="metric-rows",
                label="Total Records",
                value_formatted=_fmt_number(overview.row_count),
                context=f"Across {overview.column_count} columns",
            )
        )
    if len(metrics) < 3:
        completeness = round(100.0 - overview.missing_percentage, 1)
        metrics.append(
            KeyMetricHighlight(
                id="metric-completeness",
                label="Data Completeness",
                value_formatted=f"{completeness}%",
                context=f"{overview.missing_cell_count:,} missing cells",
            )
        )
    if len(metrics) < 4:
        first_informative_num = next(
            (n for n in numeric_by_name.values() if n.count >= 2 and not n.is_constant), None
        )
        if first_informative_num:
            metrics.append(
                KeyMetricHighlight(
                    id=f"metric-typical-{first_informative_num.column}",
                    label=f"Typical ({first_informative_num.column})",
                    value_formatted=_fmt_number(first_informative_num.median),
                    source_column=first_informative_num.column,
                    context=f"Median (average {_fmt_number(first_informative_num.mean)})",
                )
            )

    return metrics[:4]


def generate_executive_summary(
    df: pd.DataFrame,
    overview: EdaOverview,
    numeric_analysis: list[NumericEdaSummary],
    categorical_analysis: list[CategoricalEdaSummary],
    correlations: CorrelationAnalysis,
    relationships: RelationshipAnalysis,
) -> ExecutiveSummary:
    """Build a plain-English, verified Executive Summary without inventing metrics."""
    # ID-like number columns (Order ID, Zip) are left out: their averages and ranges mean nothing.
    id_columns = {n.column for n in numeric_analysis if n.is_identifier}
    numeric_analysis = [n for n in numeric_analysis if not n.is_identifier]
    if id_columns:
        correlations = correlations.model_copy(
            update={
                "top_relationships": [
                    p
                    for p in correlations.top_relationships
                    if p.column_a not in id_columns and p.column_b not in id_columns
                ]
            }
        )
    numeric_cols = [n.column for n in numeric_analysis]
    categorical_cols = [c.column for c in categorical_analysis]
    numeric_by_name = {n.column: n for n in numeric_analysis}
    categorical_by_name = {c.column: c for c in categorical_analysis}

    domain_info = _detect_dataset_domain(df, numeric_cols, categorical_cols)
    headline_metrics = _build_headline_metrics(
        df, overview, domain_info, numeric_by_name, categorical_by_name
    )

    # Empty dataset edge case
    if overview.row_count == 0:
        return ExecutiveSummary(
            dataset_overview=(
                f"'{overview.filename}' contains {overview.column_count} column header(s) "
                "but 0 rows of data, so no metrics or patterns can be computed yet."
            ),
            domain_context=domain_info,
            headline_metrics=headline_metrics,
            key_findings=[
                PlainFinding(
                    id="finding-empty",
                    category="overview",
                    confidence_type="confirmed_fact",
                    headline="No data rows present",
                    plain_explanation=(
                        "The file includes column headers only. Upload a dataset with at least "
                        "a few rows to uncover trends, summaries, and quality checks."
                    ),
                    supporting_values=[f"0 rows", f"{overview.column_count} columns"],
                    technical_explanation="df.shape[0] == 0; descriptive statistics and correlations skipped.",
                )
            ],
            quality_observations=["No records to inspect for missing values or duplicates."],
            trends_and_patterns=["Insufficient data: at least 3–5 rows are needed to identify patterns."],
            next_steps=["Check your source export and upload a CSV or table PDF containing data rows."],
            narrative_source="deterministic",
        )

    dataset_overview = (
        f"This {domain_info.domain_label.lower()} ('{overview.filename}') "
        f"contains {overview.row_count:,} records across {overview.column_count} columns "
        f"({overview.numeric_column_count} numeric and {overview.categorical_column_count} text/category columns)."
    )

    findings: list[PlainFinding] = []

    # 1. Domain / GroupBy highlight if meaningful
    if domain_info.domain == "sales" and domain_info.matched_columns.get("product") and domain_info.matched_columns.get("revenue"):
        prod_col = domain_info.matched_columns["product"]
        rev_col = domain_info.matched_columns["revenue"]
        matching_gb = next(
            (
                gb
                for gb in relationships.groupby_summaries
                if gb.group_column == prod_col and gb.metric_column == rev_col and len(gb.groups) >= 2
            ),
            None,
        )
        if matching_gb:
            top_group = max(matching_gb.groups, key=lambda g: g.mean or float("-inf"))
            findings.append(
                PlainFinding(
                    id="finding-sales-leader",
                    category="metric",
                    confidence_type="confirmed_fact",
                    headline=f"'{top_group.group_value}' leads average {rev_col}",
                    plain_explanation=(
                        f"Across {prod_col} groups, '{top_group.group_value}' has the highest "
                        f"average {rev_col} at {_fmt_number(top_group.mean)} across {top_group.count:,} record(s)."
                    ),
                    supporting_values=[
                        f"Average: {_fmt_number(top_group.mean)}",
                        f"Records: {top_group.count:,}",
                    ],
                    technical_explanation=(
                        f"GroupBy '{prod_col}' aggregating '{rev_col}': "
                        f"median={_fmt_number(top_group.median)}, min={_fmt_number(top_group.min)}, max={_fmt_number(top_group.max)}."
                    ),
                )
            )

    if domain_info.domain == "operational" and domain_info.matched_columns.get("timing"):
        timing_col = domain_info.matched_columns["timing"]
        group_col = domain_info.matched_columns.get("status") or domain_info.matched_columns.get("owner")
        if group_col:
            op_gb = next(
                (
                    gb
                    for gb in relationships.groupby_summaries
                    if gb.group_column == group_col and gb.metric_column == timing_col and len(gb.groups) >= 2
                ),
                None,
            )
            if op_gb:
                slowest_group = max(op_gb.groups, key=lambda g: g.mean or float("-inf"))
                findings.append(
                    PlainFinding(
                        id="finding-operational-bottleneck",
                        category="metric",
                        confidence_type="confirmed_fact",
                        headline=f"'{slowest_group.group_value}' averages highest {timing_col}",
                        plain_explanation=(
                            f"Grouped by {group_col}, '{slowest_group.group_value}' averages "
                            f"{_fmt_number(slowest_group.mean)} for {timing_col} across {slowest_group.count:,} record(s). "
                            "This is an observed pattern and does not by itself identify root cause."
                        ),
                        supporting_values=[
                            f"Average: {_fmt_number(slowest_group.mean)}",
                            f"Records: {slowest_group.count:,}",
                        ],
                        technical_explanation=(
                            f"GroupBy '{group_col}' aggregating '{timing_col}': "
                            f"median={_fmt_number(slowest_group.median)}, min={_fmt_number(slowest_group.min)}, max={_fmt_number(slowest_group.max)}."
                        ),
                    )
                )

    # 2. Correlation finding in plain English (never claiming causation!)
    meaningful_pair = next(
        (
            p
            for p in correlations.top_relationships
            if p.strength in ("strong", "moderate") and (p.pearson_r is not None or p.spearman_rho is not None)
        ),
        None,
    )
    if meaningful_pair:
        r_val = meaningful_pair.pearson_r if meaningful_pair.pearson_r is not None else meaningful_pair.spearman_rho
        direction_phrase = (
            "in the same direction (when one is higher, the other tends to be higher too)"
            if meaningful_pair.direction == "positive"
            else "in opposite directions (when one is higher, the other tends to be lower)"
        )
        findings.append(
            PlainFinding(
                id="finding-relationship",
                category="relationship",
                confidence_type="possible_interpretation",
                headline=f"{meaningful_pair.column_a} and {meaningful_pair.column_b} move together",
                plain_explanation=(
                    f"These two columns show a {meaningful_pair.strength} link moving {direction_phrase}. "
                    "Moving together is an observed pattern and does not prove that one causes the other."
                ),
                supporting_values=[
                    f"Correlation: {r_val}",
                    f"Paired rows: {meaningful_pair.pair_count:,}",
                ],
                technical_explanation=(
                    f"Pearson r = {meaningful_pair.pearson_r}, Spearman ρ = {meaningful_pair.spearman_rho} "
                    f"(n = {meaningful_pair.pair_count}). Correlation measures association, not causation."
                ),
            )
        )

    # 3. Skewness / typical value finding
    skewed_col = next(
        (
            n
            for n in numeric_analysis
            if n.count >= 4 and n.distribution.shape in ("moderately_skewed", "highly_skewed")
        ),
        None,
    )
    if skewed_col:
        side_text = (
            "clustered toward the lower end, with a few much larger values pulling the average up"
            if skewed_col.distribution.direction == "right"
            else "clustered toward the higher end, with a few unusually small values pulling the average down"
        )
        findings.append(
            PlainFinding(
                id=f"finding-skew-{skewed_col.column}",
                category="distribution",
                confidence_type="confirmed_fact",
                headline=f"Values in '{skewed_col.column}' lean toward one side",
                plain_explanation=(
                    f"Most records in '{skewed_col.column}' are {side_text}. "
                    f"The typical (middle) value is {_fmt_number(skewed_col.median)}, while the overall average is {_fmt_number(skewed_col.mean)}."
                ),
                supporting_values=[
                    f"Middle value: {_fmt_number(skewed_col.median)}",
                    f"Average: {_fmt_number(skewed_col.mean)}",
                ],
                technical_explanation=(
                    f"Skewness = {skewed_col.skewness} ({skewed_col.distribution.shape.replace('_', ' ')}). "
                    f"Q1 = {_fmt_number(skewed_col.q1)}, Q3 = {_fmt_number(skewed_col.q3)}, IQR = {_fmt_number(skewed_col.iqr)}."
                ),
            )
        )

    # 4. Outliers finding (distinguishing unusual values from errors)
    outlier_col = next(
        (n for n in numeric_analysis if n.outliers.classification != "none" and n.outliers.iqr_outlier_count > 0),
        None,
    )
    if outlier_col:
        is_error = outlier_col.outliers.classification == "potential_data_error"
        findings.append(
            PlainFinding(
                id=f"finding-outliers-{outlier_col.column}",
                category="outlier",
                confidence_type="possible_interpretation",
                headline=(
                    f"Possible data errors in '{outlier_col.column}'"
                    if is_error
                    else f"Unusual values detected in '{outlier_col.column}'"
                ),
                plain_explanation=(
                    f"{outlier_col.outliers.iqr_outlier_count} record(s) in '{outlier_col.column}' stand out sharply from the rest "
                    f"({outlier_col.outliers.iqr_outlier_percentage}% of values). "
                    + (
                        "Some values break expected bounds (for example negative values or extreme spikes) and should be checked."
                        if is_error
                        else "Unusual values are not automatically mistakes—they may represent genuine high or low cases."
                    )
                ),
                supporting_values=[
                    f"Outliers: {outlier_col.outliers.iqr_outlier_count}",
                    f"Examples: {', '.join(_fmt_number(v) for v in outlier_col.outliers.sample_outliers[:3])}",
                ],
                technical_explanation=(
                    f"IQR fence [{_fmt_number(outlier_col.outliers.iqr_lower_bound)}, "
                    f"{_fmt_number(outlier_col.outliers.iqr_upper_bound)}], "
                    f"|Z| > 3 count = {outlier_col.outliers.zscore_outlier_count}. {outlier_col.outliers.rationale}"
                ),
            )
        )

    # 5. Missing values or dominant category finding
    most_missing_num = max(numeric_analysis, key=lambda c: c.missing_percentage, default=None)
    most_missing_cat = max(categorical_analysis, key=lambda c: c.missing_percentage, default=None)
    missing_candidates = [c for c in (most_missing_num, most_missing_cat) if c is not None and c.missing_count > 0]
    top_missing = max(missing_candidates, key=lambda c: c.missing_percentage, default=None)

    if top_missing:
        col_name = top_missing.column
        findings.append(
            PlainFinding(
                id=f"finding-missing-{col_name}",
                category="quality",
                confidence_type="confirmed_fact",
                headline=f"Missing information in '{col_name}'",
                plain_explanation=(
                    f"{top_missing.missing_percentage}% of entries in '{col_name}' are blank "
                    f"({top_missing.missing_count:,} of {overview.row_count:,} rows). "
                    "Filling or reviewing blanks helps avoid skewed totals or incomplete comparisons."
                ),
                supporting_values=[
                    f"Missing: {top_missing.missing_count:,} row(s)",
                    f"Share: {top_missing.missing_percentage}%",
                ],
                technical_explanation=(
                    f"{top_missing.missing_count} NaN/null cells out of {overview.row_count} rows "
                    f"({top_missing.missing_percentage}%)."
                ),
            )
        )
    elif overview.duplicate_row_count > 0:
        findings.append(
            PlainFinding(
                id="finding-duplicates",
                category="quality",
                confidence_type="confirmed_fact",
                headline=f"{overview.duplicate_row_count:,} repeated rows found",
                plain_explanation=(
                    f"There are {overview.duplicate_row_count:,} rows that appear identically more than once, "
                    "which can double-count totals or averages if left in place."
                ),
                supporting_values=[f"Duplicate rows: {overview.duplicate_row_count:,}"],
                technical_explanation="Detected via exact row matching across all columns (df.duplicated()).",
            )
        )

    # Ensure at least 3 useful findings when dataset has enough data, without fabricating fluff
    if len(findings) < 3:
        dom_cat = next(
            (c for c in categorical_analysis if c.mode is not None and c.count >= 2 and c.unique_count >= 2),
            None,
        )
        if dom_cat:
            findings.append(
                PlainFinding(
                    id=f"finding-cat-{dom_cat.column}",
                    category="trend",
                    confidence_type="confirmed_fact",
                    headline=f"Most common '{dom_cat.column}' is '{dom_cat.mode}'",
                    plain_explanation=(
                        f"'{dom_cat.mode}' accounts for {dom_cat.mode_percentage}% of non-empty "
                        f"records in '{dom_cat.column}' (out of {dom_cat.unique_count:,} distinct values)."
                    ),
                    supporting_values=[
                        f"Top share: {dom_cat.mode_percentage}%",
                        f"Distinct values: {dom_cat.unique_count:,}",
                    ],
                    technical_explanation=(
                        f"Cardinality level: {dom_cat.cardinality_level} "
                        f"(ratio {dom_cat.cardinality_ratio}). Mode count = {dom_cat.mode_count}."
                    ),
                )
            )

    if len(findings) < 3:
        clean_num = next((n for n in numeric_analysis if n.count >= 1 and not n.is_constant), None)
        if clean_num:
            findings.append(
                PlainFinding(
                    id=f"finding-range-{clean_num.column}",
                    category="metric",
                    confidence_type="confirmed_fact",
                    headline=f"'{clean_num.column}' spans from {_fmt_number(clean_num.min)} to {_fmt_number(clean_num.max)}",
                    plain_explanation=(
                        f"Across {clean_num.count:,} valid entries, '{clean_num.column}' centers around "
                        f"{_fmt_number(clean_num.median)} (average {_fmt_number(clean_num.mean)})."
                    ),
                    supporting_values=[
                        f"Min: {_fmt_number(clean_num.min)}",
                        f"Max: {_fmt_number(clean_num.max)}",
                    ],
                    technical_explanation=(
                        f"Std dev = {_fmt_number(clean_num.std)}, IQR = {_fmt_number(clean_num.iqr)}."
                    ),
                )
            )

    if overview.row_count < 5 and len(findings) < 3:
        findings.append(
            PlainFinding(
                id="finding-small-sample",
                category="overview",
                confidence_type="possible_interpretation",
                headline="Small sample size limits broader conclusions",
                plain_explanation=(
                    f"With only {overview.row_count} row(s), averages and group comparisons may shift "
                    "noticeably if new records are added."
                ),
                supporting_values=[f"Rows: {overview.row_count}"],
                technical_explanation="n < 5 restricts correlation stability, skewness, and kurtosis reliability.",
            )
        )

    # Data quality observations
    quality_observations: list[str] = []
    if overview.missing_cell_count > 0:
        quality_observations.append(
            f"{overview.missing_cell_count:,} blank cell(s) detected ({overview.missing_percentage}% of the entire table)."
        )
    else:
        quality_observations.append("No missing or blank values were detected in any column.")

    if overview.duplicate_row_count > 0:
        quality_observations.append(
            f"{overview.duplicate_row_count:,} exact duplicate row(s) could inflate counts and averages."
        )
    else:
        quality_observations.append("Every row is unique (0 exact duplicates).")

    outlier_total = sum(n.outliers.iqr_outlier_count for n in numeric_analysis)
    if outlier_total > 0:
        quality_observations.append(
            f"{outlier_total} unusual numeric value(s) sit outside typical ranges; review them before removing."
        )

    # Trends & patterns
    trends_and_patterns: list[str] = []
    if overview.row_count < 5:
        trends_and_patterns.append(
            "Too few rows to establish reliable trends; upload a larger sample when available."
        )
    else:
        if meaningful_pair:
            trends_and_patterns.append(
                f"'{meaningful_pair.column_a}' and '{meaningful_pair.column_b}' show a {meaningful_pair.strength} {meaningful_pair.direction} association."
            )
        for gb in relationships.groupby_summaries[:2]:
            if len(gb.groups) >= 2:
                highest = max(gb.groups, key=lambda g: g.mean if g.mean is not None else float("-inf"))
                lowest = min(gb.groups, key=lambda g: g.mean if g.mean is not None else float("inf"))
                if highest.group_value != lowest.group_value:
                    trends_and_patterns.append(
                        f"Comparing '{gb.metric_column}' by '{gb.group_column}': '{highest.group_value}' averages {_fmt_number(highest.mean)} vs {_fmt_number(lowest.mean)} for '{lowest.group_value}'."
                    )
        if not trends_and_patterns:
            trends_and_patterns.append(
                "No strong linear relationships or large group gaps stood out across the available columns."
            )

    # Suggested next steps
    next_steps: list[str] = []
    if overview.missing_cell_count > 0 or overview.duplicate_row_count > 0:
        next_steps.append(
            "Open Clean My Data to fix empty cells or repeated rows and download a cleaned file."
        )
    if outlier_total > 0:
        next_steps.append(
            "Check the unusual numbers mentioned above to make sure they are real and not typing mistakes."
        )
    if len(numeric_analysis) >= 1 and len(categorical_analysis) >= 1:
        next_steps.append(
            "Use the charts below to compare groups side by side."
        )
    if not next_steps:
        next_steps.append(
            "Your data is clean and ready. Download the summary to share what you found."
        )

    return ExecutiveSummary(
        dataset_overview=dataset_overview,
        domain_context=domain_info,
        headline_metrics=headline_metrics,
        key_findings=findings[:5],
        quality_observations=quality_observations,
        trends_and_patterns=trends_and_patterns,
        next_steps=next_steps,
        narrative_source="deterministic",
    )
