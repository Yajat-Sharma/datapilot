"""Build realistic, messy test files for the DataPilot persona test.

Run: uv run --with reportlab python persona-test/make_files.py
"""
import csv
import random
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet

OUT = Path(__file__).parent / "files"
OUT.mkdir(exist_ok=True)
random.seed(7)


def inr(x: float) -> str:
    """Indian lakh grouping: 124500.5 -> 1,24,500.50"""
    neg = x < 0
    x = abs(x)
    whole, frac = f"{x:.2f}".split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups) + "," + tail
    s = f"{whole}.{frac}"
    return f"-{s}" if neg else s


# ---------------------------------------------------------------- Persona 1
# Priya: D2C skincare shop, marketplace order export for November.
products = [
    ("SKU-0012", "Vitamin C Serum 30ml", 649),
    ("SKU-0045", "Aloe Gel 100g", 299),
    ("SKU-0101", "Sunscreen SPF50", 549),
    ("SKU-0007", "Night Cream", 899),
    ("SKU-0220", "Gift Box (Combo)", 2499),
]
cities = ["Mumbai", "Bombay", "mumbai ", "Bangalore", "Bengaluru", "bangalore", "Delhi",
          "New Delhi", "Pune", "Hyderabad", "Chennai"]
statuses = ["Delivered", "delivered", "DELIVERED ", "Returned", "RTO", "Cancelled", "Shipped"]
customers = [
    ("Asha Mehta", "asha.mehta@gmail.com", "+91 98200 12345"),
    ("Rohan Iyer", "rohan.iyer@yahoo.in", "9820012346"),
    ("Neha Kapoor", "neha.k@gmail.com", "09820012347"),
    ("Imran Shaikh", "imran.s@outlook.com", "+919820012348"),
    ("Kavya Rao", "kavya.rao@gmail", "98200-12349"),  # bad email
    ("Arjun Nair", "", "9820012350"),
    ("asha mehta", "Asha.Mehta@gmail.com", "9820012345"),  # same person, different casing
]


def odate(day: int, style: int) -> str:
    return [
        f"{day:02d}/11/2026",
        f"2026-11-{day:02d}",
        f"{day} Nov 2026",
        f"Nov {day}, 2026",
        f"{day:02d}-11-2026 14:{day:02d}",
    ][style]


rows = []
for i in range(1, 61):
    sku, name, price = random.choice(products)
    cust = random.choice(customers)
    qty = random.choice([1, 1, 1, 2, 3])
    disc = random.choice(["0%", "10%", "15%", "", "5%"])
    status = random.choice(statuses)
    gross = price * qty
    amount = inr(gross)
    if i % 7 == 0:
        amount = f"₹{amount}"
    if i % 11 == 0:
        amount = f"Rs. {amount}"
    if status in ("Returned", "RTO") and i % 2 == 0:
        amount = f"({inr(gross)})"
    qty_s = f"{qty} pcs" if i % 13 == 0 else str(qty)
    rows.append([
        f"OD{2611000 + i}", odate(1 + (i % 28), i % 5), cust[0], cust[1], cust[2],
        random.choice(cities), sku, name, qty_s, amount, disc, status,
    ])

# Re-exported duplicates (same order twice) and an updated order with a new status.
rows.append(list(rows[3]))
rows.append(list(rows[10]))
upd = list(rows[20]); upd[11] = "Returned"; rows.append(upd)
# Missing values in different disguises.
rows[5][9] = ""; rows[6][5] = "N/A"; rows[7][8] = "-"; rows[8][6] = "NULL"
# A test order the shop owner placed herself.
rows.append(["OD-TEST-1", "15/11/2026", "TEST", "test@test.com", "0000000000", "Mumbai",
             "SKU-0012", "Vitamin C Serum 30ml", "1", "0.00", "", "Cancelled"])

header = ["Order ID", "Order Date", "Customer Name", "Email", "Phone", "Ship City ",
          "SKU", "Product", "Qty", "Amount (INR)", "Discount", "Order Status"]
with (OUT / "priya_orders_nov2026.csv").open("w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f)
    w.writerow(["Marketplace Seller Report - Orders 01-Nov-2026 to 30-Nov-2026"])
    w.writerow([])
    w.writerow(header)
    w.writerows(rows)
    w.writerow([])
    w.writerow(["", "", "", "", "", "", "", "Grand Total", "", "1,02,345.00", "", ""])


# ---------------------------------------------------------------- Persona 2
# Rahul: freelance accountant, client's 3-page bank statement PDF.
styles = getSampleStyleSheet()
small = styles["BodyText"].clone("small", fontSize=7.5, leading=9)
narrs = [
    "UPI/DR/412345678901/SWIGGY/YESB/paytm-swiggy@ptys",
    "NEFT CR-HDFC0000123-ACME TECHNOLOGIES PVT LTD-SALARY NOV",
    "ACH D- BAJAJ FINANCE LTD-EMI 4410023",
    "ATM WDL-SBI ANDHERI W MUMBAI",
    "UPI/CR/412399991234/RAHUL S/ICIC/rahul@okicici",
    "IMPS-412300012345-LANDLORD RENT DEC-HDFC",
    "POS 4321XXXXXXXX1234 AMAZON PAY INDIA",
    "CHQ DEP - CLG - 000456 - ABC TRADERS",
    "BIL/BPAY/000987654/MSEDCL ELECTRICITY",
    "INT.PD:01-10-2026 to 31-10-2026",
]
bal = 125430.55
tx = [["01/11/26", "OPENING BALANCE", "", "", "", inr(bal) + " Cr"]]
for d in range(1, 31):
    for _ in range(random.choice([1, 2, 2, 3])):
        n = random.choice(narrs)
        is_cr = "CR" in n or "DEP" in n or "INT.PD" in n
        amt = round(random.uniform(150, 9000) if not ("SALARY" in n) else 185000, 2)
        if "RENT" in n:
            amt = 32000.0
        bal = bal + amt if is_cr else bal - amt
        ref = f"{random.randint(10**11, 10**12 - 1)}" if "UPI" in n or "IMPS" in n else (
            "000456" if "CHQ" in n else "")
        tx.append([
            f"{d:02d}/11/26", n, ref,
            "" if is_cr else inr(amt), inr(amt) if is_cr else "",
            inr(abs(bal)) + (" Cr" if bal >= 0 else " Dr"),
        ])

doc = SimpleDocTemplate(str(OUT / "rahul_bank_statement_nov2026.pdf"), pagesize=A4,
                        leftMargin=12 * mm, rightMargin=12 * mm, topMargin=14 * mm,
                        bottomMargin=14 * mm)
story = [
    Paragraph("<b>SAMPLE BANK</b> - Statement of Account", styles["Title"]),
    Paragraph("Account Holder: M/s Sharma Enterprises &nbsp;&nbsp; A/c No: XXXXXXXX4521 &nbsp;&nbsp; "
              "Period: 01/11/2026 to 30/11/2026 &nbsp;&nbsp; Currency: INR", small),
    Spacer(1, 6),
]
data = [["Date", "Narration", "Chq./Ref.No.", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"]]
for r in tx:
    data.append([r[0], Paragraph(r[1], small), r[2], r[3], r[4], r[5]])
data.append(["", Paragraph("<b>STATEMENT SUMMARY</b>", small), "",
             inr(sum(float(r[3].replace(",", "")) for r in tx if r[3])),
             inr(sum(float(r[4].replace(",", "")) for r in tx if r[4])),
             inr(abs(bal)) + " Cr"])
t = Table(data, colWidths=[17 * mm, 70 * mm, 27 * mm, 25 * mm, 25 * mm, 28 * mm], repeatRows=1)
t.setStyle(TableStyle([
    ("FONT", (0, 0), (-1, -1), "Helvetica", 7.5),
    ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 7.5),
    ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dde6f0")),
    ("ALIGN", (3, 1), (-1, -1), "RIGHT"),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
]))
story.append(t)
story.append(Spacer(1, 8))
story.append(Paragraph("This is a computer generated statement and does not require a signature.", small))


def footer(canvas, doc_):
    canvas.setFont("Helvetica", 7)
    canvas.drawString(12 * mm, 8 * mm, f"Page {doc_.page}")


doc.build(story, onFirstPage=footer, onLaterPages=footer)


# ---------------------------------------------------------------- Persona 3
# Ananya: grad student, Google Forms survey export.
genders = ["Female", "female", "F", "Male", "M", "male ", "Non-binary", "Prefer not to say"]
yesno = ["Yes", "No", "yes", "Y", "N", "no", ""]
sat = ["1", "2", "3", "4", "5", "5", "4", "N/A", ""]
ages = ["21", "22", "24", "25 yrs", "twenty", "23", "", "19", "220", "26"]
depts = ["Computer Science", "CS", "comp sci", "Economics", "Econ", "Psychology", "psychology"]
comments = [
    "Library hours are too short, especially during exams.",
    "Wi-Fi in hostel block C keeps dropping,\nplease fix",
    "",
    "Good overall, but the canteen is \"very\" expensive",
    "N/A",
    "Too many assignments, not enough time; profs are helpful though",
]
srows = []
for i in range(1, 46):
    email = f"student{i:03d}@univ.edu"
    srows.append([
        f"2026/11/{(i % 27) + 1:02d} {9 + i % 9}:{i % 60:02d}:{i % 50:02d} pm GMT+5:30",
        email, random.choice(ages), random.choice(genders), random.choice(depts),
        random.choice(sat), random.choice(sat), random.choice(yesno), random.choice(comments), "",
    ])
srows.append(list(srows[2])); srows[-1][0] = "2026/11/28 11:02:10 pm GMT+5:30"  # resubmitted
srows.append(list(srows[9]))  # exact double submit
srows.insert(0, ["2026/11/01 8:00:00 am GMT+5:30", "ananya.test@univ.edu", "99", "test", "test",
                 "5", "5", "Yes", "testing the form", ""])
with (OUT / "ananya_campus_survey.csv").open("w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["Timestamp", "Email Address", "Age", "Gender", "Department",
                "How satisfied are you with campus facilities? (1-5)",
                "How satisfied are you with teaching quality? (1-5)",
                "Would you recommend this university?", "Any other comments?", "Untitled Question"])
    w.writerows(srows)


# ---------------------------------------------------------------- Extra
# Vikram: ops lead, European supplier price list (semicolon, comma decimals).
with (OUT / "vikram_supplier_prices_eu.csv").open("w", newline="", encoding="cp1252") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["Artikelnr", "Bezeichnung", "Menge", "Einzelpreis €", "Gesamt €", "Lieferdatum"])
    items = [("00451", "Schraube M6 verzinkt", 1200, 0.045), ("00452", "Mutter M6", 1200, 0.03),
             ("01007", "Winkel 90° Edelstahl", 150, 2.35), ("02210", "Dübel 8mm", 800, 0.07),
             ("03300", "Kabelbinder 200mm (100 Stk.)", 25, 4.9),
             ("04411", "Bohrmaschine Profi 750W", 3, 1249.0)]
    for i, (a, b, m, p) in enumerate(items):
        tot = m * p
        w.writerow([a, b, f"{m:,}".replace(",", "."), f"{p:.3f}".replace(".", ","),
                    f"{tot:,.2f}".replace(",", "X").replace(".", ",").replace("X", "."),
                    f"{3 + i:02d}.12.2026"])
    w.writerow(["", "Summe", "", "", "6.106,05", ""])

print("written to", OUT)
for p in sorted(OUT.iterdir()):
    print(" ", p.name, p.stat().st_size, "bytes")
