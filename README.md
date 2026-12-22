<div align="center">

# DataPilot

**Clean up a messy spreadsheet. No prompts needed.**

Drop a CSV, an Excel workbook or a PDF with tables, or paste a Google Sheets link. DataPilot finds the problems, lets you fix them with a preview and an undo button, works the same way every time, and shows you what the numbers say. Your rows are never sent to an AI: the optional final check on the Dashboard shares only computed totals and averages, and only when you click it.

[**Try it live →**](https://datapilot-huog.vercel.app/)

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python_3.11+-009688?logo=fastapi&logoColor=white)
![pandas](https://img.shields.io/badge/pandas-2-150458?logo=pandas&logoColor=white)

<img src="docs/screenshots/home.png" alt="DataPilot home page: upload a CSV or PDF, with an example table being cleaned" width="900" />

</div>

> **First visit may take ~30 seconds.** The backend runs on Render's free tier and sleeps when idle. After it wakes up, everything is fast.

---

## What it does

| | |
|---|---|
| **Find the problems** | Missing values, duplicate and near-duplicate rows, outliers, stray spaces, mixed date formats and `Pro Plan` vs `pro plan` style mix-ups, with a quality score out of 100. |
| **Fix them safely** | Preview each fix, or use **Apply all safe fixes** to do the clear-cut ones in one step. Every change can be undone, and your original file is never touched. |
| **See exactly what changed** | Sort and search the cleaned file, show only the changed rows, and see the before and after for each changed cell. |
| **Check nothing got distorted** | Before you apply a fix, see how it shifts the mean, median and spread, so cleaning doesn't quietly change your results. |
| **Understand your data** | Plain-English findings, correlations, distributions and a visual dashboard. |
| **Take it with you** | Download the cleaned file as CSV or Excel. If you uploaded a PDF, you can get a PDF back too. |
| **Reuse your work** | Export a Python (pandas) script that repeats your steps, or save reusable data-quality rules and a monthly check for next month's file. |

No account, no setup. Uploads are kept in memory for a limited time and can be deleted with one click.

### Handles real-world files

- **CSVs** separated by commas, semicolons, tabs or pipes.
- **Workbooks and PDFs with several tables:** pick the sheet or table you want. A PDF table that runs over several pages counts as one.
- **Total rows** such as "Grand Total", "Statement Summary" or "Summe" in CSV, Excel and PDF tables are left out, so they don't skew your numbers, and you're told how many were dropped.
- **Report titles above the table** (a line like "Orders 01-Nov to 30-Nov") are skipped in CSVs and Excel sheets, so the real column names are found.
- **Formatted numbers** like `$1,200.00`, `1.234,56`, `42.5%` and `(450.00)` are read as numbers.
- **Dates** in mixed formats can be standardized to `YYYY-MM-DD`. Dates that could be read two ways are left for you to decide.
- **Similar spellings** of the same value can be merged, and near-duplicate rows are flagged for you to review, never removed for you.
- **Blank emails, phone numbers, IDs and names** are flagged, not filled with someone else's details.
- **PDF downloads** print ₹, Cyrillic, Arabic, Chinese and Japanese text. Korean isn't supported in PDFs yet; use CSV or Excel for it.

## How it works

1. **Upload** a CSV (title lines above the table are skipped), an Excel workbook (.xlsx: pick the sheet, title rows above the table are skipped) or a PDF with tables (pick the table): up to 10 MB free, or 25 MB with Pro ($7/month). Or paste a Google Sheets link shared as "Anyone with the link".
2. **Choose** what you want: clean the data, explore it, or open the dashboard.
3. **Preview** each fix and apply the ones you want, or apply all the safe ones at once.
4. **Export** the clean file, a report or a reusable recipe.

## Screenshots

| Pick a workflow | Clean with a preview |
|---|---|
| <img src="docs/screenshots/workspace.png" alt="Workspace: choose to clean, explore or open the dashboard" /> | <img src="docs/screenshots/quality.png" alt="Clean My Data: quality score of 95.1 and suggested fixes" /> |
| **Plain-English insights** | **Visual dashboard** |
| <img src="docs/screenshots/eda.png" alt="Explore Insights: executive summary and key findings" /> | <img src="docs/screenshots/dashboard.png" alt="Visual dashboard: totals and key insights" /> |

## Performance

Google Lighthouse on the live home page (December 2026):

| | Performance | Accessibility | Best Practices | SEO |
|---|:---:|:---:|:---:|:---:|
| Desktop | 98 | 100 | 100 | 100 |
| Mobile | 92 | 100 | 100 | 100 |

## Built with

| Part | Tools |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS, Recharts |
| Backend | Python, FastAPI, pandas, NumPy, SciPy, pdfplumber |
| Testing | Vitest, Testing Library, pytest |
| Hosting | Vercel (frontend), Render (backend) |

AI is never used to calculate numbers. Every statistic comes from tested Python code; optional AI only rewords the summary.

---

<details>
<summary><b>Run it on your computer</b></summary>

You need Python 3.11+, [uv](https://docs.astral.sh/uv/), Node.js and npm.

**1. Start the backend** (port 8000)

```powershell
cd services\api
uv venv .venv
uv pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**2. Start the frontend** (port 3000), in a second terminal

```powershell
cd apps\web
npm install
npm run dev
```

Open http://localhost:3000. The backend health check is at http://127.0.0.1:8000/health.

Settings live in `.env.example`: copy it to `services/api/.env` and `apps/web/.env.local`. The defaults already match the commands above.

</details>

<details>
<summary><b>Deploy it</b></summary>

- **Backend on Render:** a Python web service with root directory `services/api`, build command `pip install .` and start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set `CORS_ORIGINS` to your frontend's URL (not `*`). On a bigger instance than the free tier, raise `DATASET_MEMORY_BUDGET_MB` and `MAX_PARALLEL_JOBS`.
- **Keep the backend awake:** `.github/workflows/keep-api-awake.yml` pings `/health` every 10 minutes so visitors don't wait for Render to wake up. Set the repository variable `API_HEALTH_URL` if your backend URL differs.
- **Frontend on Vercel:** root directory `apps/web`. Set `NEXT_PUBLIC_API_URL` to your Render URL.

</details>

<details>
<summary><b>Run the tests</b></summary>

```powershell
cd services\api
.\.venv\Scripts\python.exe -m pytest
```

```powershell
cd apps\web
npm run typecheck
npm test
```

</details>

<details>
<summary><b>Project structure</b></summary>

```text
apps/web/              Next.js frontend
  src/app/             Pages: home, workspace, quality, checks, monthly, eda, dashboard, pricing, account
  src/components/      UI components
  src/lib/             API client and browser storage helpers
services/api/          FastAPI backend
  app/api/routes/      HTTP endpoints
  app/services/        Importing, profiling, cleaning, EDA, exports, recipes, data contracts
  app/assets/fonts/    Fonts embedded in exported PDFs, with their licences
  tests/               pytest suite
docs/screenshots/      Images used in this README
```

</details>

---

<div align="center">

Built by [Yajat Sharma](https://github.com/Yajat-Sharma). If DataPilot helped you, a ⭐ on the repo is appreciated.

</div>
