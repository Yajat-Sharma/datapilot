# DataPilot: real-user test (2026-12-19)

Four people with real-looking messy files used the app (local build, `main` @ 1ffc46e).
The test files are in `persona-test/files/` and can be rebuilt with
`uv run --no-project --with reportlab python persona-test/make_files.py`.

## Who would use it, and why

| Person | File | What they actually want |
|---|---|---|
| **Priya**, runs a small D2C skincare brand | Marketplace order export (CSV) | "How much did I sell in November, by product and city? Who comes back? Give my CA a clean Excel." |
| **Rahul**, freelance accountant | Client's bank statement (2-page PDF) | "Every transaction in Excel, total debits/credits, find big payments, check balances add up." |
| **Ananya**, grad student | Google Forms survey export (CSV) | "Clean it for R/SPSS: one spelling per answer, drop test/duplicate responses, mean satisfaction by gender." |
| **Vikram**, ops lead | German supplier price list (`;`, `1.234,56`, Windows encoding) | "Load it without Excel mangling the numbers, total the order." |

Why they'd pick DataPilot over Excel or ChatGPT (the USPs):

1. **No prompts and the same result every time.** ChatGPT gives a different answer each time and you can't audit it.
2. **Your rows never go to an AI.** Accountants, HR and students under ethics rules can't paste client or participant data into a chatbot. This is the strongest reason to choose the app.
3. **PDF table → Excel, across pages.** This is the job people pay for (bank statements, invoices, reports).
4. **Preview, undo, original untouched, plus a pandas script and a monthly re-run.** Excel has none of this.

These USPs only hold if the user can **trust** the output. The test shows that today the one-click path can quietly make data *wrong*, and that cuts against reasons 1 and 2.

## What worked well

- **PDF extraction is strong.** All 67 transactions across 2 pages, the repeated header removed, wrapped narrations kept in one row.
- **European CSV:** semicolon delimiter, Windows-1252 encoding and `0,045` / `3.747,00` were all read correctly.
- `₹`, lakh grouping (`1,24,500.00`), `(1,947.00)` negatives and `10%` all parse.
- Exact duplicates are removed, and the near-duplicate survey resubmission is flagged but not deleted.
- Error messages name the exact bad cells (`Unparseable value(s): 'Rs. 2,499.00'…`).

## Where it failed, worst first

### P0: the one-click fix makes up data (trust-breaking)

The page opens with **"Your cleaned file is ready. We fixed everything we found."** and the primary button is *Download*. All of the following come out of that path:

| # | What happened | Who | Evidence |
|---|---|---|---|
| 1 | **Blank Deposit/Withdrawal cells were filled with the median.** Every bill also "received" a ₹6,703.29 deposit, and withdrawals totalled ₹7,05,559 instead of ₹2,80,555. In money columns, blank means **0** or "not applicable", never "typical". | Rahul | `persona-test/rahul_auto.csv` |
| 2 | **Total/summary rows became fake records.** "Grand Total" (CSV), "STATEMENT SUMMARY" (PDF) and "Summe" were kept, then filled in with a city, status, qty, date or article number by mode, so they were counted as real orders and doubled every sum. Total-row detection seems to run only for Excel/PDF and only for the word "Total". | Priya, Rahul, Vikram | `priya_autoclean.csv` last row |
| 3 | **Free-text and survey answers were invented.** 8 blank "Any other comments?" answers got the most common comment. Blank 1-5 ratings became `3.3939…`. Blank Order Status became "Cancelled". | Ananya, Priya | `ana_auto.csv` |
| 4 | **`1.200` (one thousand two hundred) was converted to `1.2`.** Upload correctly left it as text because it's ambiguous, but the "Convert to float" suggestion is in the safe fixes and uses a plain `to_numeric`. | Vikram | preview of `convert_dtype` on Menge |
| 5 | **A title line above the header broke the whole file.** `Marketplace Seller Report…` on line 1 became the only column, 11 of 12 columns were silently dropped, and it still scored **98.2/100**. Excel uploads skip title rows; CSVs don't. Many real exports (marketplaces, banks, ERPs) start this way. | Priya | `priya_orders_nov2026.csv` |
| 6 | **"Similar spellings" offers to merge `649.00` with `(649.00)`.** One click turns refunds into sales. | Priya | Clean page, "Worth a look" |

**Status (2026-12-19):** #1, #3, #4 and #6 are fixed: one click no longer fills any blank, `1.200`-style quantities are no longer converted, and number-like values are never offered as spelling variants. Re-run: the bank statement's totals now match the bank's own summary.

**Status (2026-12-21):** #2 and #5 are fixed. CSVs now skip title lines above the header and leave out total rows ("Grand Total", "Statement Summary", "Summe"), as Excel and PDF tables do. The workspace page says what was skipped or left out, for every file type. Priya's original export now reads as 12 columns and 64 orders.

**Fix direction:** filling should never be a *safe* fix for amounts, IDs, free text, survey answers or status/category columns. Offer "leave blank" (the default), "fill with 0" for money, or a custom value. Detect total/summary rows in CSV too (`total`, `grand total`, `subtotal`, `summary`, `summe`, `gesamt`, `balance b/f`, `opening balance`) and **drop or flag them before profiling**. Skip title/blank lines above the real header (pick the first row that has the most columns). Never merge values that differ only by sign or brackets. Use the same ambiguity rule for dot-thousands in `convert_dtype` that the upload step already uses.

### P1: the user can't reach their goal

| # | Problem | Fix |
|---|---|---|
| 7 | `Rs. 1,298.00` isn't read, so **5 cells keep the whole Amount column as text**: no revenue total, no revenue chart. Same for `1,23,456.78 Cr/Dr` balances and `2 pcs`. | Add `Rs`, `Rs.`, `INR`, `/-` and `Cr`/`Dr` (Dr = negative). When 90%+ of a column parses, say "5 values like 'Rs. 299.00' stop this being numbers", with a one-click fix. |
| 8 | **No way to fix a bad cell yourself.** No find & replace, no "keep only the number", no cell edit. Every dead end is final. | Add *Find & replace* and *Extract number from text* operations (both are reproducible in the recipe). |
| 9 | **Dates aren't recognized:** `05-11-2026 14:05`, two-digit years `01/11/26` (every Indian bank), Google Forms `2026/11/03 9:01:01 pm GMT+5:30`. So Order Date is "text" and no date fix is suggested. | Extend `date_parts` to accept a time part, 2-digit years and the Forms timestamp. |
| 10 | **The dashboard picks a meaningless metric.** "Total Discount by Customer Name = 95" sums percentages. "Repeat Records 54: rows sharing an existing customer ID" uses a *name* as an ID. | Prefer amount/revenue-like columns, never sum % columns, and only call a column an ID when it is ID-like. |
| 11 | **Case merge picks ugly winners.** `mumbai` (lowercase) beat `Mumbai`, and `female` beat `Female`. The yes/no column came out as `yes` next to `No`. | Break ties, or near-ties, toward Title Case, and use one style per column. |
| 12 | **Same meaning, different words aren't caught:** `F/Female`, `M/Male`, `Y/Yes`, `CS/comp sci/Computer Science`, `Bombay/Mumbai`, `Bengaluru/Bangalore`. | Built-in yes/no and gender maps, plus a "group these values" picker in Worth a look. |
| 13 | **The quality score is over-confident.** 98.2 for a file with 11 columns lost; "99, Healthy, ready for reports" while amounts are text and dates mixed. | Penalise text columns that are 80%+ numbers or dates, single-column CSVs, and total rows left in the data. |

### P2: polish

- The fully empty "Untitled Question" column isn't offered for removal.
- Test rows (`TEST`, `test@test.com`, `0000000000`) and impossible values (age `220`, `twenty`) aren't flagged.
- Wrapped PDF narrations keep a line break inside the cell (`paytm-swiggy\n@ptys`), which shows as a broken cell in Excel. Join with a space, or with nothing when the break falls mid-token.
- A duplicate Order ID with different contents isn't flagged as a conflict.
- On the home page, the layout jumps as soon as you click *Analyze* (the button moved under my cursor, so the first click missed). I also saw a raw "Choose File / No file chosen" label after picking a file. This may come from the test browser, so check it by hand.

## Suggested order of work

1. **Make "safe fixes" actually safe** (#1–#4, #6). Nothing that changes a value's meaning is one-click.
2. **Total rows and title lines in CSV** (#2, #5).
3. **Indian and European number/date formats** (#7, #9). Small parser changes, big win for the target users.
4. **Find & replace / extract number** (#8). It gives users a way out of every dead end.
5. **Dashboard metric choice and score honesty** (#10, #13).
