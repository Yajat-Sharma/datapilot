"""The cleaned-PDF writer prints any script as itself and wraps long cells instead of cutting them."""

import io

import pandas as pd
import pdfplumber
import pypdfium2

from app.services.pdf_font import prepare_line, shape_arabic, table_fonts
from app.services.table_pdf import MARGIN, PAGE_W, dataframe_to_pdf


def _text(pdf_bytes: bytes) -> str:
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        return "\n".join(page.extract_text() or "" for page in pdf.pages)


def _page_count(pdf_bytes: bytes) -> int:
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        return len(pdf.pages)


def test_rupee_cyrillic_and_cjk_print_as_themselves() -> None:
    df = pd.DataFrame(
        {
            "City": ["Москва", "東京", "Zürich"],
            "Amount": ["₹1,200.50", "¥3,000", "CHF 5"],
            "名前": ["Иван", "さくら", "Grüezi"],
        }
    )
    pdf = dataframe_to_pdf(df, "données ₹ – cleaned")
    text = _text(pdf)

    for expected in ["données ₹ – cleaned", "Москва", "₹1,200.50", "東京", "さくら", "名前", "Zürich", "¥3,000"]:
        assert expected in text
    assert "?" not in text


def test_pdf_renders_with_a_real_viewer_engine() -> None:
    pdf = dataframe_to_pdf(pd.DataFrame({"Name": ["Ünïcödé ₹", "北京"]}), "t")
    document = pypdfium2.PdfDocument(pdf)
    assert len(document) == 1
    text_page = document[0].get_textpage()
    assert "北京" in text_page.get_text_range()


def test_arabic_is_shaped_and_drawn_right_to_left() -> None:
    # seen (initial) + lam-alef ligature (final) + meem (isolated)
    assert [hex(ord(c)) for c in shape_arabic("سلام")] == ["0xfeb3", "0xfefc", "0xfee1"]
    # Arabic reads right to left but numbers keep their order.
    line = prepare_line("مرحبا 2024")
    assert line.startswith("2024 ")
    assert ord(line[-1]) == 0xFEE3  # meem, initial form, drawn rightmost

    pdf = dataframe_to_pdf(pd.DataFrame({"City": ["القاهرة"]}), "t")
    assert "?" not in _text(pdf)


def test_long_cells_wrap_instead_of_being_cut() -> None:
    long_note = "This description is far longer than one column and used to be cut short ENDMARK"
    df = pd.DataFrame({"id": [1, 2], "note": [long_note, "short"]})
    text = _text(dataframe_to_pdf(df, "t"))

    assert "~" not in text
    assert "ENDMARK" in text
    assert " ".join(text.split()).count("far longer than one column") == 1


def test_a_cell_taller_than_a_page_continues_on_the_next_page() -> None:
    df = pd.DataFrame({"x": [" ".join(f"w{i}" for i in range(3000))]})
    pdf = dataframe_to_pdf(df, "t")
    words = _text(pdf).split()

    assert _page_count(pdf) > 1
    assert "w0" in words and "w2999" in words


def test_wide_tables_split_into_column_groups_with_every_value() -> None:
    df = pd.DataFrame({f"column_{i}": [f"value_{i}_{r} padded to fill its column" for r in range(3)] for i in range(14)})
    text = _text(dataframe_to_pdf(df, "t"))

    assert "(columns 1 of" in text
    for i in range(14):
        assert f"value_{i}_2" in text


def test_empty_frames_still_make_a_valid_pdf() -> None:
    assert _page_count(dataframe_to_pdf(pd.DataFrame(), "empty")) == 1
    assert _page_count(dataframe_to_pdf(pd.DataFrame({"a": []}), "no rows")) == 1


def test_only_used_glyphs_are_embedded() -> None:
    fallback_bytes = sum(len(font.data) for font in table_fonts())
    pdf = dataframe_to_pdf(pd.DataFrame({"name": ["Москва", "東京"]}), "t")
    # Both fonts together are over 4 MB; a small table must not carry them whole.
    assert len(pdf) < 100_000 < fallback_bytes


def _rule_right_edges(pdf_bytes: bytes) -> list[float]:
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        return [line["x1"] for page in pdf.pages for line in page.lines]


def test_narrow_tables_fill_the_page_width() -> None:
    df = pd.DataFrame({"Code": ["A1", "B2"], "Qty": [3, 1], "Price": [9.5, 4.25]})
    pdf_bytes = dataframe_to_pdf(df, "narrow")

    right_margin = PAGE_W - MARGIN
    edges = _rule_right_edges(pdf_bytes)
    assert edges and all(abs(edge - right_margin) < 0.5 for edge in edges)
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        price_x = next(w["x0"] for w in pdf.pages[0].extract_words() if w["text"] == "Price")
    assert price_x > PAGE_W / 2  # the columns spread out too, not just the ruled line


def test_long_text_gets_the_spare_width_before_short_columns() -> None:
    note = "The pallet was moved to the backup site and labelled again by hand before loading"
    df = pd.DataFrame({"id": [1], "note": [note]})
    assert note in _text(dataframe_to_pdf(df, "notes"))  # fits on one line, so it is not wrapped


def test_every_column_group_of_a_wide_table_stays_inside_the_margins() -> None:
    df = pd.DataFrame({f"column_number_{i}": [f"value {i} " * 4] for i in range(14)})
    edges = _rule_right_edges(dataframe_to_pdf(df, "wide"))
    assert edges and all(abs(edge - (PAGE_W - MARGIN)) < 0.5 for edge in edges)
