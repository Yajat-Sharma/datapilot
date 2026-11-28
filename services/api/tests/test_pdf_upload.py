"""Tests for POST /api/upload/pdf validation, text/table extraction, and scanned detection."""

import io

from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.services.dataset_store import get_dataset_store

client = TestClient(app)


def _build_minimal_pdf(stream_commands: str) -> bytes:
    """Construct a valid single-page PDF byte stream for testing pdfplumber extraction."""
    stream_bytes = stream_commands.encode("latin-1")
    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("latin-1")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
    ]

    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(pdf))
        pdf.extend(obj)

    xref_pos = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    pdf.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("latin-1"))
    pdf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "latin-1"
        )
    )
    return bytes(pdf)


def test_pdf_text_extraction_without_tables() -> None:
    pdf_bytes = _build_minimal_pdf(
        "BT /F1 12 Tf 72 720 Td (Quarterly revenue summary report for DataPilot testing.) Tj ET"
    )

    resp = client.post(
        "/api/upload/pdf",
        files={"file": ("report.pdf", pdf_bytes, "application/pdf")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["source_type"] == "pdf"
    assert data["filename"] == "report.pdf"
    assert data["page_count"] == 1
    assert data["has_tables"] is False
    assert data["dataset_id"] is None
    assert "Quarterly revenue summary report" in data["extracted_text_preview"]


def test_pdf_table_extraction_registers_dataset_session() -> None:
    get_dataset_store().clear()
    # Draw a clean 2x3 bordered grid table so pdfplumber extracts structured rows/columns.
    commands = "\n".join(
        [
            "1 w",
            # Horizontal lines (top=700, mid=675, row2=650, bottom=625)
            "50 700 m 350 700 l S",
            "50 675 m 350 675 l S",
            "50 650 m 350 650 l S",
            "50 625 m 350 625 l S",
            # Vertical lines (x=50, x=200, x=350)
            "50 700 m 50 625 l S",
            "200 700 m 200 625 l S",
            "350 700 m 350 625 l S",
            # Cell text
            "BT /F1 11 Tf 60 683 Td (City) Tj ET",
            "BT /F1 11 Tf 210 683 Td (Sales) Tj ET",
            "BT /F1 11 Tf 60 658 Td (Paris) Tj ET",
            "BT /F1 11 Tf 210 658 Td (120) Tj ET",
            "BT /F1 11 Tf 60 633 Td (Tokyo) Tj ET",
            "BT /F1 11 Tf 210 633 Td (180) Tj ET",
        ]
    )
    pdf_bytes = _build_minimal_pdf(commands)

    resp = client.post(
        "/api/upload/pdf",
        files={"file": ("cities_table.pdf", pdf_bytes, "application/pdf")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["has_tables"] is True
    assert data["dataset_id"] is not None
    assert data["columns"] == ["City", "Sales"]
    assert data["row_count"] == 2

    # Confirm extracted table works seamlessly with Phase 2 profiling!
    prof = client.get(f"/api/datasets/{data['dataset_id']}/profile")
    assert prof.status_code == 200
    assert prof.json()["row_count"] == 2


def test_pdf_detects_scanned_image_document() -> None:
    buf = io.BytesIO()
    Image.new("RGB", (200, 200), "white").save(buf, format="PDF")
    scanned_pdf = buf.getvalue()

    resp = client.post(
        "/api/upload/pdf",
        files={"file": ("scanned.pdf", scanned_pdf, "application/pdf")},
    )
    assert resp.status_code == 422
    assert "scanned" in resp.json()["detail"].lower()


def test_pdf_rejects_non_pdf_payload() -> None:
    resp = client.post(
        "/api/upload/pdf",
        files={"file": ("fake.pdf", b"not actually a pdf", "application/pdf")},
    )
    assert resp.status_code == 400
    assert "%PDF-" in resp.json()["detail"]
