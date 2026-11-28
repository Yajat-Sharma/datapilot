# DataPilot

DataPilot is an automated CSV cleaning and exploratory data analysis (EDA) platform built as a clean monorepo.

## Phase 1 Scope (Preserved)

- **Monorepo Layout**
  - `apps/web`: Next.js + TypeScript + Tailwind CSS Apple-inspired dashboard
  - `services/api`: FastAPI + Pandas + NumPy + SciPy backend
- **Homepage Dashboard (`/`)**
  - DataPilot branding and live backend status badge
  - Drag-and-drop & file-picker CSV upload
  - Supported file format and validation rules summary
  - Recent analyses list (populated strictly from real uploads in browser `localStorage`)
  - Responsive navigation bar linking `/`, `/quality`, and `/eda`
- **Core Endpoints**
  - `GET /health` — Service readiness and upload limit metadata
  - `POST /api/upload` — Streams uploads into an isolated temporary directory, enforces `.csv` extension, size limits, binary null-byte detection, encoding checks, and Pandas parsing (`on_bad_lines="error"`), stores an immutable `v0` dataset session, and returns metadata + a 10-row JSON-safe preview.

---

## Phase 2 Scope: Data Profiling & Reversible Cleaning Engine

### Modular Data Profiling (`services/api/app/services/profiler.py`)
- Detects missing values per column (count + percentage), exact duplicate rows, inferred column types (`numeric`, `categorical`, `boolean`, `datetime`, `text`), unique counts, and leading/trailing whitespace issues.
- Computes numerical statistics (`mean`, `median`, `std`, `min`, `max`, `Q1`, `Q3`, `IQR`, `skewness` via SciPy) and **IQR outlier bounds** (`[Q1 - 1.5*IQR, Q3 + 1.5*IQR]`).
- Generates deterministic, rule-based **Cleaning Recommendations** (no AI).

### Documented Quality Score Formula (0–100)
```text
Quality Score =
    Completeness (40 pts)       = 40 * (1 - missing_cells / total_cells)
  + Uniqueness (25 pts)         = 25 * (1 - duplicate_rows / total_rows)
  + Outlier Stability (20 pts)  = 20 * (1 - iqr_outlier_cells / numeric_cells)
  + Formatting Hygiene (15 pts) = 15 * (1 - whitespace_dirty_cells / text_cells)
```

### Immutable Sessions & Reversible Cleaning (`dataset_store.py`, `cleaner.py`)
- Original uploaded DataFrame (`v0`) is **never mutated**.
- Supported operations: `remove_duplicates`, `fill_missing_numeric` (`mean`/`median`), `fill_missing_categorical` (`mode`/`custom`), `remove_columns` (blocks dropping all columns), `convert_dtype` (rejects unparseable values rather than silently coercing to `NaN`), and `trim_whitespace` (preserves `NaN`/`null`).
- Endpoints: `GET /api/datasets/{id}`, `GET /profile`, `POST /clean/preview`, `POST /clean/apply`, `POST /undo`, `POST /reset`.

---

## Phase 3 Scope: Exploratory Data Analysis (EDA)

### Modular EDA Engine (`services/api/app/services/eda.py`)
- **Descriptive Statistics:** Mean, median, mode, standard deviation, variance, min, max, range, quartiles (`Q1`, `Q3`), IQR, skewness, and Fisher excess kurtosis (safely handling constant columns and small samples `n < 2`, `n < 3`, `n < 4`).
- **Numerical Analysis:** Pearson (`r`) and Spearman (`ρ`) correlation matrices, distribution shape classification, NumPy histogram bins, and outlier diagnostics distinguishing statistical anomalies from potential domain/data errors.
- **Categorical Analysis:** Value frequencies, category proportions, mode share, and cardinality analysis (`binary`, `low`, `medium`, `high`, `identifier_like`).
- **Relationship Analysis:** GroupBy aggregations (`count`, `mean`, `median`, `std`, `min`, `max`) and categorical contingency/chi-square checks (strictly reporting statistical association, never causation).
- **Endpoints:**
  - `GET /api/datasets/{dataset_id}/eda?version=...` — Full EDA report for the active or selected snapshot version
  - `GET /api/datasets/{dataset_id}/eda/groupby?group_by=...&metric=...&version=...` — Interactive GroupBy aggregation

### Explore Insights Page (`/eda`) — Phase 4 Three-Level Experience
- **Level 1 — Executive Summary (Default):** Displays plain-English dataset overview, conservative domain classification (`Sales`, `Customer`, `Financial`, or `General Tabular` based strictly on present columns), 3–4 verified headline metrics, 3–5 plain-English key findings with optional collapsible technical explanations, data quality observations, trends/patterns, and suggested next steps.
- **Level 2 — Explore:** Collapsible interactive Recharts distributions, GroupBy comparisons, and relationship explorer.
- **Level 3 — Advanced (Hidden by default):** Collapsible statistical summary table, distribution bins & IQR/Z-score diagnostics, Pearson/Spearman correlation matrix tabs, and categorical cardinality analysis.
- **Optional AI Layer (`services/api/app/services/ai_narrator.py`):** Translates already-verified Python findings into clearer prose when `AI_SUMMARY_ENABLED=true` and `AI_API_KEY` is set; automatically falls back to deterministic Python summaries on missing config or service errors, and never calculates or invents metrics.

---

## Running Locally on Windows (PowerShell)

### 1. Start the FastAPI Backend (`services/api`)

```powershell
cd services\api
uv venv .venv
uv pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### 2. Start the Next.js Frontend (`apps/web`)

```powershell
cd apps\web
npm install
npm run dev
```

Open `http://localhost:3000` in your browser (`/quality` and `/eda` are linked from the navigation bar and upload results).

---

## Running Tests

### Backend Tests (`pytest`)
```powershell
cd services\api
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend Typecheck, Tests, and Build
```powershell
cd apps\web
npm run typecheck
npm test
npm run build
```
