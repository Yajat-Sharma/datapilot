"""PDFs with several tables: list them, analyse the largest by default, or the one the user picks."""

from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_store import get_dataset_store
from app.services.pdf_processor import _group_tables, _tables_to_dataframe

client = TestClient(app)


def _grid(x0: float, top: float, rows: list[list[str]], col_w: float = 90, row_h: float = 20) -> str:
    """PDF drawing commands for a fully ruled table, which pdfplumber extracts cell by cell."""
    cols = len(rows[0])
    bottom = top - row_h * len(rows)
    right = x0 + col_w * cols
    ops = ["1 w"]
    ops += [f"{x0} {top - row_h * i} m {right} {top - row_h * i} l S" for i in range(len(rows) + 1)]
    ops += [f"{x0 + col_w * j} {top} m {x0 + col_w * j} {bottom} l S" for j in range(cols + 1)]
    for i, row in enumerate(rows):
        for j, cell in enumerate(row):
            ops.append(f"BT /F1 10 Tf {x0 + col_w * j + 6} {top - row_h * (i + 1) + 6} Td ({cell}) Tj ET")
    return "\n".join(ops)


def _build_pdf(pages: list[str]) -> bytes:
    """A minimal PDF with one content stream per page, all in Helvetica."""
    count = len(pages)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{' '.join(f'{4 + 2 * i} 0 R' for i in range(count))}] /Count {count} >>".encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for i, commands in enumerate(pages):
        stream = commands.encode("latin-1")
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> "
            f"/Contents {5 + 2 * i} 0 R >>".encode()
        )
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream")

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{off:010d} 00000 n \n".encode() for off in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


CITIES = [["City", "Sales"], ["Paris", "120"], ["Tokyo", "180"]]
ITEMS_PAGE_1 = [["Code", "Qty", "Price"], ["A1", "3", "9.50"], ["B2", "1", "4.00"], ["C3", "7", "2.25"], ["D4", "2", "8.00"]]
ITEMS_PAGE_2 = [["Code", "Qty", "Price"], ["E5", "5", "1.75"], ["F6", "4", "6.10"]]


def _two_table_pdf() -> bytes:
    """Page 1: a small cities table and the start of an items table; page 2: more items."""
    return _build_pdf(
        [
            _grid(50, 740, CITIES) + "\n" + _grid(50, 600, ITEMS_PAGE_1),
            _grid(50, 740, ITEMS_PAGE_2),
        ]
    )


def _post_pdf(path: str, pdf: bytes, data: dict | None = None):  # type: ignore[no-untyped-def]
    return client.post(path, files={"file": ("report.pdf", pdf, "application/pdf")}, data=data or {})


def test_lists_each_table_with_its_pages_and_size_without_storing_anything() -> None:
    get_dataset_store().clear()
    resp = _post_pdf("/api/upload/pdf/tables", _two_table_pdf())

    assert resp.status_code == 200
    body = resp.json()
    tables = body["tables"]
    assert [t["name"] for t in tables] == ["Table 1 (page 1)", "Table 2 (pages 1-2)"]
    assert tables[0]["columns"] == ["City", "Sales"]
    assert tables[0]["row_count_estimate"] == 2
    assert tables[1]["columns"] == ["Code", "Qty", "Price"]
    assert tables[1]["row_count_estimate"] == 6  # the repeated header on page 2 continues the table
    assert (tables[1]["first_page"], tables[1]["last_page"]) == (1, 2)
    assert body["default_table"] == 1
    assert get_dataset_store().memory_bytes() == 0


def test_upload_uses_the_largest_table_by_default() -> None:
    resp = _post_pdf("/api/upload/pdf", _two_table_pdf())

    assert resp.status_code == 200
    body = resp.json()
    assert body["columns"] == ["Code", "Qty", "Price"]
    assert body["row_count"] == 6
    assert body["table_index"] == 1
    assert body["table_name"] == "Table 2 (pages 1-2)"
    assert body["table_count"] == 2


def test_upload_analyses_the_table_the_user_picked() -> None:
    resp = _post_pdf("/api/upload/pdf", _two_table_pdf(), data={"table": "0"})

    assert resp.status_code == 200
    body = resp.json()
    assert body["columns"] == ["City", "Sales"]
    assert body["row_count"] == 2
    assert body["table_index"] == 0
    assert body["table_name"] == "Table 1 (page 1)"
    profile = client.get(f"/api/datasets/{body['dataset_id']}/profile")
    assert profile.json()["row_count"] == 2


def test_picking_a_table_that_does_not_exist_is_refused() -> None:
    resp = _post_pdf("/api/upload/pdf", _two_table_pdf(), data={"table": "5"})

    assert resp.status_code == 400
    assert "only 2 tables" in resp.text
    assert _post_pdf("/api/upload/pdf", _two_table_pdf(), data={"table": "-1"}).status_code == 422


def test_a_single_table_pdf_has_no_table_name_and_one_option() -> None:
    pdf = _build_pdf([_grid(50, 740, CITIES)])

    listing = _post_pdf("/api/upload/pdf/tables", pdf).json()
    assert len(listing["tables"]) == 1 and listing["default_table"] == 0
    body = _post_pdf("/api/upload/pdf", pdf).json()
    assert body["table_index"] == 0
    assert body["table_name"] is None


def test_text_only_pdf_lists_no_tables() -> None:
    pdf = _build_pdf(["BT /F1 12 Tf 72 720 Td (Quarterly revenue summary for testing.) Tj ET"])

    resp = _post_pdf("/api/upload/pdf/tables", pdf)
    assert resp.status_code == 200
    assert resp.json() == {"tables": [], "default_table": None}


def test_grouping_keeps_tables_with_different_headers_apart() -> None:
    raw = [(1, CITIES), (1, ITEMS_PAGE_1), (2, ITEMS_PAGE_2), (3, [["x"]])]
    tables = _group_tables(raw)

    assert [t.headers for t in tables] == [["City", "Sales"], ["Code", "Qty", "Price"]]
    assert [t.row_count for t in tables] == [2, 6]
    # Without a choice the largest table is used, all of its pages included.
    df = _tables_to_dataframe([CITIES, ITEMS_PAGE_1, ITEMS_PAGE_2])
    assert df is not None and list(df["Code"]) == ["A1", "B2", "C3", "D4", "E5", "F6"]
