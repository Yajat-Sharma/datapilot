"""Write the Explore Insights summary as a Word (.docx) document using only the standard library.

A .docx file is a zip of a few XML parts. We write the minimum Word needs: content types,
package relationships, a styles part (title, headings, table look) and the document body.
"""

import io
import math
import re
import zipfile
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from app.schemas.eda import EdaReportResponse
from app.services.brand_logo import datapilot_logo_png

_W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
_PART_NS = (
    _W_NS
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    + ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
)
_EMU_PER_INCH = 914400
_LOGO_REL = "rIdLogo"

_CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>"""

_ROOT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>"""

_DOC_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>
</Relationships>"""

_STYLES = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles {_W_NS}>
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:b/><w:color w:val="1D1D1F"/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="6E6E73"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="0071E3"/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="1D1D1F"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Note"><w:name w:val="Note"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:color w:val="6E6E73"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="ReportTable"><w:name w:val="Report Table"/><w:basedOn w:val="TableNormal"/>
<w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="D2D2D7"/></w:tblBorders>
<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>"""


# Characters XML 1.0 does not allow; spreadsheet cells sometimes contain them.
_BAD_XML_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def _run(text: str, bold: bool = False, color: str | None = None, size: int | None = None) -> str:
    """A run of text; `size` is in points."""
    text = _BAD_XML_CHARS.sub("", text)
    props = ""
    if bold or color or size:
        props = (
            "<w:rPr>"
            + ("<w:b/>" if bold else "")
            + (f'<w:color w:val="{color}"/>' if color else "")
            + (f'<w:sz w:val="{size * 2}"/><w:szCs w:val="{size * 2}"/>' if size else "")
            + "</w:rPr>"
        )
    return f'<w:r>{props}<w:t xml:space="preserve">{escape(text)}</w:t></w:r>'


def _para(runs: str, style: str | None = None, indent: int = 0, keep_next: bool = False) -> str:
    ppr = ""
    if style or indent or keep_next:
        ppr = "<w:pPr>"
        if style:
            ppr += f'<w:pStyle w:val="{style}"/>'
        if keep_next:
            ppr += "<w:keepNext/>"
        if indent:
            ppr += f'<w:ind w:left="{indent}" w:hanging="260"/>'
        ppr += "</w:pPr>"
    return f"<w:p>{ppr}{runs}</w:p>"


def _bullet(runs: str) -> str:
    return _para(_run("•\t") + runs, indent=360)


def _logo(inches: float, drawing_id: int) -> str:
    """The DataPilot logo as an inline picture run (the image part is word/media/logo.png)."""
    emu = round(inches * _EMU_PER_INCH)
    return (
        "<w:r><w:drawing>"
        '<wp:inline distT="0" distB="0" distL="0" distR="0">'
        f'<wp:extent cx="{emu}" cy="{emu}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'<wp:docPr id="{drawing_id}" name="DataPilot logo {drawing_id}" descr="DataPilot logo"/>'
        '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="{drawing_id}" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{_LOGO_REL}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{emu}" cy="{emu}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
        "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
    )


def _brand_header() -> str:
    """Logo beside the DataPilot wordmark, in a borderless two-cell table so they line up."""
    no_borders = "".join(f'<w:{side} w:val="nil"/>' for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
    tight = '<w:pPr><w:spacing w:after="0"/></w:pPr>'

    def cell(width: int, content: str, left_pad: int) -> str:
        return (
            f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/><w:vAlign w:val="center"/>'
            f'<w:tcMar><w:left w:w="{left_pad}" w:type="dxa"/></w:tcMar></w:tcPr>{content}</w:tc>'
        )

    logo_cell = cell(760, f"<w:p>{tight}{_logo(0.42, 1)}</w:p>", 0)
    text_cell = cell(
        8600,
        f"<w:p>{tight}{_run('DataPilot', bold=True, color='1D1D1F', size=15)}</w:p>"
        f"<w:p>{tight}{_run('Data insights report', color='6E6E73', size=9)}</w:p>",
        80,
    )
    table = (
        f'<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>{no_borders}</w:tblBorders>'
        '<w:tblLayout w:type="fixed"/><w:tblLook w:val="0000"/></w:tblPr>'
        '<w:tblGrid><w:gridCol w:w="760"/><w:gridCol w:w="8600"/></w:tblGrid>'
        f"<w:tr>{logo_cell}{text_cell}</w:tr></w:tbl>"
    )
    rule = (
        '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D2D2D7"/></w:pBdr>'
        '<w:spacing w:before="0" w:after="240"/><w:rPr><w:sz w:val="8"/></w:rPr></w:pPr></w:p>'
    )
    return table + rule


def _brand_hallmark() -> str:
    """The closing mark: a small centred logo and 'Made with DataPilot'."""
    centred = '<w:pPr><w:jc w:val="center"/><w:spacing w:before="480" w:after="40"/></w:pPr>'
    return (
        f"<w:p>{centred}{_logo(0.32, 2)}</w:p>"
        '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0"/></w:pPr>'
        f"{_run('Made with DataPilot', bold=True, color='1D1D1F', size=10)}</w:p>"
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
        f"{_run('Clean, explore and understand your data', color='86868B', size=8)}</w:p>"
    )


def _footer(filename: str) -> str:
    grey = '<w:rPr><w:color w:val="86868B"/><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr>'
    return (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr {_PART_NS}>'
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
        f"{_run('DataPilot', bold=True, color='86868B', size=8)}"
        f"{_run(f'  ·  Insights: {filename}  ·  Page ', color='86868B', size=8)}"
        f'<w:r>{grey}<w:fldChar w:fldCharType="begin"/></w:r>'
        f'<w:r>{grey}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
        f'<w:r>{grey}<w:fldChar w:fldCharType="separate"/></w:r>'
        f"<w:r>{grey}<w:t>1</w:t></w:r>"
        f'<w:r>{grey}<w:fldChar w:fldCharType="end"/></w:r>'
        "</w:p></w:ftr>"
    )


def _table(header: list[str], rows: list[list[str]], widths: list[int]) -> str:
    grid = "".join(f'<w:gridCol w:w="{w}"/>' for w in widths)

    def cell(text: str, width: int, is_header: bool, right: bool) -> str:
        shade = '<w:shd w:val="clear" w:color="auto" w:fill="F5F5F7"/>' if is_header else ""
        jc = '<w:jc w:val="right"/>' if right else ""
        return (
            f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{shade}</w:tcPr>'
            f'<w:p><w:pPr><w:spacing w:after="0"/>{jc}</w:pPr>{_run(text, bold=is_header)}</w:p></w:tc>'
        )

    out = [
        f'<w:tbl><w:tblPr><w:tblStyle w:val="ReportTable"/><w:tblW w:w="{sum(widths)}" w:type="dxa"/>'
        f'<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>'
        f"<w:tblGrid>{grid}</w:tblGrid>"
    ]
    out.append(
        '<w:tr><w:trPr><w:tblHeader/></w:trPr>'
        + "".join(cell(h, widths[i], True, i > 0) for i, h in enumerate(header))
        + "</w:tr>"
    )
    for row in rows:
        out.append("<w:tr>" + "".join(cell(v, widths[i], False, i > 0) for i, v in enumerate(row)) + "</w:tr>")
    out.append("</w:tbl>")
    # Word needs a paragraph after a table before the next table or the end of the body.
    return "".join(out) + _para("")


def _num(value: float | None) -> str:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return "—"
    if float(value).is_integer():
        return f"{int(value):,}"
    return f"{value:,.2f}"


def _which_file(report: EdaReportResponse) -> str:
    if report.overview.is_cleaned_file:
        return "Cleaned file"
    if report.overview.version == 0:
        return "Original upload"
    return f"Custom cleaned file ({report.overview.version_label})"


def build_insights_docx(report: EdaReportResponse) -> bytes:
    overview = report.overview
    summary = report.executive_summary
    today = datetime.now(timezone.utc).strftime("%d %B %Y")
    body: list[str] = []

    body.append(_brand_header())
    body.append(_para(_run(f"Insights: {overview.filename}"), style="Title"))
    body.append(
        _para(
            _run(f"{_which_file(report)} · {overview.row_count:,} rows · {overview.column_count} columns · {today}"),
            style="Subtitle",
        )
    )

    body.append(_para(_run("Your data at a glance"), style="Heading1"))
    body.append(_para(_run(summary.dataset_overview)))
    if summary.headline_metrics:
        body.append(
            _table(
                ["Key number", "Value", "What it means"],
                [[m.label, m.value_formatted, m.context] for m in summary.headline_metrics],
                [3200, 1900, 4260],
            )
        )

    body.append(_para(_run("What we found"), style="Heading1"))
    if summary.key_findings:
        for finding in summary.key_findings:
            tag = " (worth checking)" if finding.confidence_type == "possible_interpretation" else ""
            body.append(
                _bullet(_run(finding.headline + tag + ": ", bold=True) + _run(finding.plain_explanation))
            )
    else:
        body.append(_para(_run("Nothing stood out in this file.")))

    if summary.next_steps:
        body.append(_para(_run("What to do next"), style="Heading1"))
        for step in summary.next_steps:
            body.append(_bullet(_run(step)))

    comparisons = [g for g in report.relationships.groupby_summaries if len(g.groups) >= 2][:3]
    if comparisons:
        body.append(_para(_run("Comparing groups"), style="Heading1"))
        for comp in comparisons:
            body.append(
                _para(_run(f"Average {comp.metric_column} by {comp.group_column}"), style="Heading2")
            )
            rows = sorted(comp.groups, key=lambda g: -(g.mean if g.mean is not None else -math.inf))
            body.append(
                _table(
                    [comp.group_column, "Rows", f"Average {comp.metric_column}", "Lowest", "Highest"],
                    [
                        [str(g.group_value), _num(g.count), _num(g.mean), _num(g.min), _num(g.max)]
                        for g in rows[:12]
                    ],
                    [2800, 1100, 2100, 1680, 1680],
                )
            )

    numbers = [n for n in report.numeric_analysis if not n.is_identifier and n.count > 0]
    if numbers:
        body.append(_para(_run("Number columns in detail"), style="Heading1"))
        body.append(
            _table(
                ["Column", "Average", "Typical (middle)", "Lowest", "Highest", "Unusual values"],
                [
                    [
                        n.column,
                        _num(n.mean),
                        _num(n.median),
                        _num(n.min),
                        _num(n.max),
                        _num(n.outliers.iqr_outlier_count),
                    ]
                    for n in numbers
                ],
                [2360, 1400, 1600, 1300, 1300, 1400],
            )
        )

    body.append(
        _para(
            _run("Patterns describe what is in the data; they don't prove what caused it."),
            style="Note",
        )
    )
    body.append(_brand_hallmark())

    section = (
        '<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1270" w:right="1270" w:bottom="1270" w:left="1270" w:header="708" w:footer="708" w:gutter="0"/>'
        "</w:sectPr>"
    )
    document = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document {_PART_NS}><w:body>'
        + "".join(body)
        + section
        + "</w:body></w:document>"
    )
    created = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    core = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"<dc:title>{escape('Insights: ' + overview.filename)}</dc:title><dc:creator>DataPilot</dc:creator>"
        f'<dcterms:created xsi:type="dcterms:W3CDTF">{created}</dcterms:created>'
        "</cp:coreProperties>"
    )

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _ROOT_RELS)
        zf.writestr("word/_rels/document.xml.rels", _DOC_RELS)
        zf.writestr("word/styles.xml", _STYLES)
        zf.writestr("word/document.xml", document)
        zf.writestr("word/footer1.xml", _footer(overview.filename))
        zf.writestr("word/media/logo.png", datapilot_logo_png(256))
        zf.writestr("docProps/core.xml", core)
    return buffer.getvalue()
