# DataPilot

**Turn messy datasets into reliable, reusable data workflows.**

DataPilot is a data quality, cleaning, and exploratory data analysis platform built to make working with real-world datasets more transparent, reproducible, and reliable.

Instead of simply cleaning a CSV once, DataPilot helps users understand data quality issues, preview transformations, detect statistical changes, reuse cleaning workflows, and explore meaningful insights.

## Why DataPilot?

Traditional spreadsheet workflows and one-off AI prompts can help analyze data, but recurring data work needs more:

- Reproducible cleaning workflows.
- Transparent before-and-after comparisons.
- Statistical distortion detection.
- Exact identification of problematic rows.
- Reusable validation and analysis processes.

DataPilot brings these capabilities together in one workspace.

## Core Features

### 1. Data Profiling & Quality Assessment

- Missing-value detection and analysis.
- Duplicate-row identification.
- Automatic column-type inference.
- Numeric distribution statistics.
- IQR-based outlier detection.
- Whitespace and formatting issue detection.
- Deterministic cleaning recommendations.

### 2. Reversible Data Cleaning

- Remove duplicate rows.
- Handle missing numeric and categorical values.
- Convert column data types safely.
- Remove unnecessary columns.
- Trim whitespace.
- Preview changes before applying them.
- Undo transformations and restore previous snapshots.

The original uploaded dataset remains immutable.

### 3. Reproducible Cleaning Recipes

Turn cleaning operations into reusable assets.

- Generate standalone Pandas Python scripts.
- Export cleaning recipes as JSON.
- Save recipes in browser storage.
- Queue saved recipes for future datasets with matching columns.
- Replay transformations consistently.

### 4. Statistical Distortion Guard

Cleaning data should not silently change the meaning of your analysis.

DataPilot compares important numeric statistics before and after transformations:

- Mean shift.
- Median shift.
- Standard deviation shift.
- Impact classification: minimal, moderate, or high.

Users can review these changes before committing cleaning operations.

### 5. Case-Collision Detection

Automatically identify categorical values that differ only in letter casing.

For example:

- `Pro Plan`
- `pro plan`
- `PRO PLAN`

DataPilot can recommend standardization using lowercase, uppercase, or title case.

### 6. Exact Flagged-Row Inspector

Inspect problematic records with:

- Exact CSV row numbers.
- Flagging reasons.
- Offending values.
- Relevant row context.

Currently supports duplicate and IQR-outlier inspection.

### 7. Exploratory Data Analysis

- Descriptive statistics.
- Pearson and Spearman correlations.
- Distribution analysis.
- Categorical frequency analysis.
- Grouped comparisons.
- Interactive visualizations.
- Plain-English executive summaries.
- Optional AI-assisted explanations based on verified Python calculations.

AI is used to explain results, not invent or calculate metrics.

## Product Experience

DataPilot follows a simple workflow:

1. Upload a CSV or supported PDF.
2. Inspect the dataset.
3. Choose to clean data or explore insights.
4. Preview and approve cleaning operations.
5. Export cleaned data or reusable recipes.

No mandatory account is required for the current workflow.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js, TypeScript, Tailwind CSS |
| Visualization | Recharts |
| Backend | Python, FastAPI |
| Data Processing | Pandas, NumPy, SciPy |
| PDF Extraction | pdfplumber |
| Testing | Pytest, Vitest |
| Package Management | uv, npm |

## Project Architecture

```text
DataPilot/
├── apps/
│   └── web/                 # Next.js frontend
│
├── services/
│   └── api/                 # FastAPI backend
│       └── app/
│           ├── routes/
│           ├── services/
│           ├── schemas/
│           └── main.py
│
├── README.md
└── .env.example
```

## Running Locally

### Prerequisites

- Python
- uv
- Node.js
- npm

### 1. Start the Backend

```powershell
cd services\api

uv venv .venv
uv pip install -e ".[dev]"

.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The defaults in the root `.env.example` (port 8000, CORS for `http://localhost:3000`) match these commands. Uploaded datasets are held in memory only: they expire after `DATASET_SESSION_TTL_MINUTES` idle minutes (default 240), at most `MAX_DATASET_SESSIONS` (default 20) are kept, and the workspace's *Remove this file* button deletes one immediately.

### 2. Start the Frontend

Open another terminal:

```powershell
cd apps\web

npm install
npm run dev
```

Open:

http://localhost:3000

Backend health check:

http://127.0.0.1:8000/health

## Running Tests

### Backend

```powershell
cd services\api
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend

```powershell
cd apps\web

npm run typecheck
npm test
npm run build
```

## Engineering Principles

- Deterministic calculations wherever correctness matters.
- No silent data transformations.
- Preview before applying destructive operations.
- Immutable original dataset snapshots.
- Transparent cleaning and statistical comparisons.
- Graceful handling of invalid or unsupported inputs.
- AI-generated explanations grounded in verified calculations.

## Project Status

DataPilot is an actively developed portfolio project.

Current development includes CSV/PDF ingestion, reversible cleaning, profiling, EDA, reproducible cleaning recipes, statistical drift analysis, and flagged-row inspection.

Future development will explore reusable data contracts, schema drift monitoring, and recurring dataset validation.

---

**Built to make data cleaning more transparent, repeatable, and trustworthy.**
