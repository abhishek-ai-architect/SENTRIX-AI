"""PDF and Excel exports of a report.

Both formats render the same content: header with the SENTRIX AI logo, report facts, summary, key
figures, the AI investigation (when the incident has one), sources, detections, timeline, log evidence
and the response plan. Long text always wraps (PDF paragraphs in table cells, Excel wrap_text with fixed
column widths), so nothing overflows its column.
"""
from __future__ import annotations

import io
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence
from xml.sax.saxutils import escape

LOGO = Path(__file__).with_name("assets") / "logo_dark.png"

# brand palette (matches the web app)
NAVY = "#0D1020"
INDIGO = "#4F46E5"
INK = "#111827"
MUTED = "#6B7280"
LINE = "#E5E7EB"
ZEBRA = "#F8FAFC"
SEVERITY = {"CRITICAL": "#DC2626", "HIGH": "#EA580C", "MEDIUM": "#D97706", "LOW": "#2563EB", "INFO": "#6B7280"}

_TRANSLATE = str.maketrans({"→": "->", "←": "<-", "×": "x", "≥": ">=", "≤": "<=", "✓": "OK", "…": "...",
                            "\u200b": "", "\u00a0": " "})


def clean(value: Any, limit: Optional[int] = None) -> str:
    """Text safe for the PDF's standard fonts (cp1252) and for Excel cells."""
    if value is None:
        return ""
    s = str(value).translate(_TRANSLATE)
    s = s.encode("cp1252", "replace").decode("cp1252")
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", s)
    if limit and len(s) > limit:
        s = s[: limit - 3] + "..."
    return s


def _dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value:
        try:
            d = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def fmt_time(value: Any) -> str:
    d = _dt(value)
    return d.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC") if d else "-"


def human(seconds: Optional[int]) -> str:
    s = int(seconds or 0)
    if s < 90:
        return f"{s} s"
    if s < 5400:
        return f"{round(s / 60)} min"
    if s < 172800:
        return f"{s / 3600:.1f} h"
    return f"{round(s / 86400)} days"


def report_facts(report: Any) -> Dict[str, Any]:
    d = report.data_json or {}
    inc, win, thr = d.get("incident") or {}, d.get("window") or {}, d.get("threat") or {}
    return {
        "Report ID": report.id,
        "Incident": report.incident_id or inc.get("id") or "-",
        "Severity": report.severity or inc.get("severity") or "-",
        "Status": report.status or inc.get("status") or "-",
        "Threat": thr.get("name") or report.threat_name or "-",
        "MITRE ATT&CK": inc.get("mitre_technique") or "-",
        "First seen": fmt_time(win.get("first_seen") or report.first_seen),
        "Last seen": fmt_time(win.get("last_seen") or report.last_seen),
        "Duration": human(win["duration_seconds"]) if win.get("duration_seconds") else "-",
        "Generated": fmt_time(report.updated_at or report.created_at),
    }


def markdown_blocks(md: str) -> List[tuple]:
    """Very small markdown reader for reports without structured data: (kind, text) blocks."""
    out: List[tuple] = []
    for raw in (md or "").splitlines():
        line = raw.rstrip()
        if not line.strip() or re.match(r"^\|?\s*-{3,}", line):
            continue
        if line.startswith("#"):
            level = len(line) - len(line.lstrip("#"))
            out.append(("h1" if level <= 1 else "h2", line.lstrip("# ").strip()))
        elif re.match(r"^\s*[-*]\s+", line):
            out.append(("li", re.sub(r"^\s*[-*]\s+", "", line)))
        elif line.startswith("|"):
            out.append(("row", [c.strip() for c in line.strip("|").split("|")]))
        else:
            out.append(("p", line))
    return out


def strip_md(s: str) -> str:
    return re.sub(r"[`*_]", "", s or "")


# =============================================================================== PDF
def to_pdf(report: Any, ai: Optional[Dict[str, Any]] = None) -> bytes:
    from reportlab.graphics.shapes import Drawing, Line, Rect, String
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import (BaseDocTemplate, Frame, KeepTogether, PageTemplate, Paragraph, Spacer, Table,
                                    TableStyle)

    W, H = A4
    margin = 16 * mm
    content_w = W - 2 * margin
    C = colors.HexColor

    base = ParagraphStyle("base", fontName="Helvetica", fontSize=9, leading=12.5, textColor=C(INK), alignment=TA_LEFT)
    small = ParagraphStyle("small", parent=base, fontSize=7.8, leading=10, textColor=C(MUTED))
    cell = ParagraphStyle("cell", parent=base, fontSize=8, leading=10.5)
    cell_b = ParagraphStyle("cellb", parent=cell, fontName="Helvetica-Bold")
    mono = ParagraphStyle("mono", parent=cell, fontName="Courier", fontSize=7.4, leading=9.6)
    head = ParagraphStyle("head", parent=cell, fontName="Helvetica-Bold", textColor=colors.white, fontSize=7.8)
    title_s = ParagraphStyle("title", parent=base, fontName="Helvetica-Bold", fontSize=17, leading=21)
    h2 = ParagraphStyle("h2", parent=base, fontName="Helvetica-Bold", fontSize=11.5, leading=15,
                        textColor=C(INDIGO), spaceBefore=12, spaceAfter=5)
    h3 = ParagraphStyle("h3", parent=base, fontName="Helvetica-Bold", fontSize=9.5, leading=13, spaceBefore=4, spaceAfter=2)

    def P(text: Any, style=cell, limit: Optional[int] = None) -> Paragraph:
        return Paragraph(escape(clean(text, limit)), style)

    def table(header: Sequence[str], rows: List[List[Any]], widths: Sequence[float], zebra=True) -> Table:
        data = [[Paragraph(escape(h), head) for h in header]] + rows
        t = Table(data, colWidths=[w * content_w for w in widths], repeatRows=1)
        style = [
            ("BACKGROUND", (0, 0), (-1, 0), C(NAVY)),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("LINEBELOW", (0, 1), (-1, -1), 0.4, C(LINE)),
        ]
        if zebra:
            style += [("BACKGROUND", (0, i), (-1, i), C(ZEBRA)) for i in range(2, len(data), 2)]
        t.setStyle(TableStyle(style))
        return t

    def section(title: str, *flow) -> List[Any]:
        return [KeepTogether([Paragraph(escape(title), h2), *flow[:1]]), *flow[1:]]

    d = report.data_json or {}
    facts = report_facts(report)
    sev = str(facts["Severity"]).upper()
    sev_col = SEVERITY.get(sev, MUTED)
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    def draw_page(canvas, doc):
        canvas.saveState()
        band = 22 * mm if doc.page == 1 else 13 * mm
        canvas.setFillColor(C(NAVY))
        canvas.rect(0, H - band, W, band, stroke=0, fill=1)
        canvas.setFillColor(C(INDIGO))
        canvas.rect(0, H - band - 1.2, W, 1.2, stroke=0, fill=1)
        logo_h = band - (7 * mm if doc.page == 1 else 4 * mm)
        if LOGO.exists():
            canvas.drawImage(str(LOGO), margin, H - band + (band - logo_h) / 2, width=logo_h * 256 / 232,
                             height=logo_h, mask=None, preserveAspectRatio=True)
        tx = margin + logo_h * 256 / 232 + 3.5 * mm
        canvas.setFillColor(colors.white)
        if doc.page == 1:
            canvas.setFont("Helvetica-Bold", 15)
            canvas.drawString(tx, H - band / 2 + 1.2 * mm, "SENTRIX AI")
            canvas.setFont("Helvetica", 8.5)
            canvas.setFillColor(C("#A5B4FC"))
            canvas.drawString(tx, H - band / 2 - 3.8 * mm, "Autonomous SOC platform  |  Security incident report")
        else:
            canvas.setFont("Helvetica-Bold", 10.5)
            canvas.drawString(tx, H - band / 2 - 1.3 * mm, "SENTRIX AI")
        canvas.setFillColor(C("#C7D2FE"))
        canvas.setFont("Helvetica", 7.5)
        canvas.drawRightString(W - margin, H - band / 2 + (1.2 * mm if doc.page == 1 else -1.2 * mm), clean(report.id))
        if doc.page == 1:
            canvas.drawRightString(W - margin, H - band / 2 - 3.8 * mm, "CONFIDENTIAL  |  simulated lab data")
        # footer
        canvas.setStrokeColor(C(LINE))
        canvas.setLineWidth(0.5)
        canvas.line(margin, 12 * mm, W - margin, 12 * mm)
        canvas.setFillColor(C(MUTED))
        canvas.setFont("Helvetica", 7.2)
        canvas.drawString(margin, 8 * mm, f"Generated {generated} by SENTRIX AI. Response actions are simulated and need analyst approval.")
        canvas.drawRightString(W - margin, 8 * mm, f"Page {doc.page}")
        canvas.restoreState()

    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=A4, leftMargin=margin, rightMargin=margin,
                          topMargin=30 * mm, bottomMargin=18 * mm, title=clean(report.title),
                          author="SENTRIX AI", subject="Security incident report", creator="SENTRIX AI")
    first = Frame(margin, 18 * mm, content_w, H - 18 * mm - 30 * mm, id="first")
    later = Frame(margin, 18 * mm, content_w, H - 18 * mm - 21 * mm, id="later")
    doc.addPageTemplates([PageTemplate("first", [first], onPage=draw_page, autoNextPageTemplate="later"),
                          PageTemplate("later", [later], onPage=draw_page)])

    story: List[Any] = []
    from reportlab.pdfbase.pdfmetrics import stringWidth
    pill = Table([[Paragraph(f"<font color='white'><b>{escape(sev)}</b></font>", cell)]],
                 colWidths=[stringWidth(sev, "Helvetica-Bold", 8) + 14], hAlign="LEFT",
                 style=[("BACKGROUND", (0, 0), (-1, -1), C(sev_col)), ("ROUNDEDCORNERS", [4, 4, 4, 4]),
                        ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6)])
    story += [pill, Spacer(1, 5), P(report.title, title_s), Spacer(1, 8)]

    # facts: two columns of label/value pairs
    items = list(facts.items())
    half = (len(items) + 1) // 2
    rows = []
    for i in range(half):
        left = items[i]
        right = items[i + half] if i + half < len(items) else ("", "")
        rows.append([P(left[0], small), P(left[1], cell_b), P(right[0], small), P(right[1], cell_b)])
    ft = Table(rows, colWidths=[0.15 * content_w, 0.35 * content_w, 0.15 * content_w, 0.35 * content_w])
    ft.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.4, C(LINE)),
                            ("TOPPADDING", (0, 0), (-1, -1), 3.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                            ("LEFTPADDING", (0, 0), (-1, -1), 2)]))
    story.append(ft)

    summary = (ai or {}).get("executive_summary") or d.get("summary")
    if summary:
        box = Table([[P(summary, ParagraphStyle("sum", parent=base, fontSize=9.5, leading=13.5))]], colWidths=[content_w])
        box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), C("#EEF2FF")), ("LINEBEFORE", (0, 0), (0, -1), 3, C(INDIGO)),
                                 ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                                 ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10)]))
        story += section("Summary", box)

    counts = d.get("counts") or {}
    if counts:
        labels = [("Events", counts.get("events", 0)), ("Sources", counts.get("sources", 0)),
                  ("Targets", counts.get("targets", 0)), ("Detections", counts.get("detections", 0)),
                  ("4xx/5xx answers", counts.get("errors", 0))]
        big = ParagraphStyle("big", parent=base, fontName="Helvetica-Bold", fontSize=16, leading=19)
        kpi = Table([[P(v, big) for _, v in labels], [P(k, small) for k, _ in labels]], colWidths=[content_w / 5] * 5)
        kpi.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, C(LINE)), ("LINEAFTER", (0, 0), (-2, -1), 0.5, C(LINE)),
                                 ("TOPPADDING", (0, 0), (-1, 0), 8), ("BOTTOMPADDING", (0, -1), (-1, -1), 8),
                                 ("LEFTPADDING", (0, 0), (-1, -1), 9)]))
        story += section("Key figures", kpi)

    timeline = d.get("timeline") or []
    if len(timeline) > 1:
        ch_h = 34 * mm
        dr = Drawing(content_w, ch_h + 12)
        peak = max(b["count"] for b in timeline) or 1
        n = len(timeline)
        gap = 1.2
        bw = max(1.0, (content_w - 30) / n - gap)
        for i, b in enumerate(timeline):
            h = (b["count"] / peak) * ch_h
            dr.add(Rect(30 + i * (bw + gap), 12, bw, max(h, 0.6 if b["count"] else 0), fillColor=C(INDIGO), strokeColor=None))
        dr.add(Line(30, 12, content_w, 12, strokeColor=C(LINE), strokeWidth=0.6))
        dr.add(String(0, 12 + ch_h - 6, str(peak), fontName="Helvetica", fontSize=7, fillColor=C(MUTED)))
        dr.add(String(0, 12, "0", fontName="Helvetica", fontSize=7, fillColor=C(MUTED)))
        dr.add(String(30, 1, fmt_time(timeline[0]["t"]), fontName="Helvetica", fontSize=7, fillColor=C(MUTED)))
        dr.add(String(content_w, 1, fmt_time(timeline[-1]["t"]), fontName="Helvetica", fontSize=7, fillColor=C(MUTED),
                      textAnchor="end"))
        story += section(f"Attack activity (events per {human((d.get('window') or {}).get('bucket_seconds'))})", dr)

    if ai:
        story.append(KeepTogether([Paragraph("AI investigation", h2), P(f"Model: {ai.get('model') or '-'}  |  confidence {round(float(ai.get('confidence') or 0) * 100)}%"
                       f"  |  {fmt_time(ai.get('generated_at'))}", small)]))
        for label, key in (("What happened", "attack_narrative"), ("Impact", "impact"), ("Root cause", "root_cause")):
            if ai.get(key):
                story.append(KeepTogether([Paragraph(label, h3), P(ai[key], base)]))
        if ai.get("hypotheses"):
            story.append(KeepTogether([Paragraph("Hypotheses", h3), table(["Hypothesis", "Confidence", "Supporting evidence"],
                               [[P(h.get("title")), P(f"{round(float(h.get('confidence') or 0) * 100)}%"),
                                 P("; ".join(h.get("supporting_evidence") or [])[:600] or "-")] for h in ai["hypotheses"][:5]],
                               [0.36, 0.12, 0.52])]))
        if ai.get("indicators"):
            story.append(KeepTogether([Paragraph("Indicators of compromise", h3), table(["Type", "Value", "Note"],
                               [[P(i.get("type"), cell_b), P(i.get("value"), mono, 300), P(i.get("note"))] for i in ai["indicators"]],
                               [0.16, 0.5, 0.34])]))

    if d.get("sources"):
        story += section("Attacking sources", table(
            ["Source IP", "Events", "First seen", "Last seen", "Status codes"],
            [[P(s["ip"], mono), P(s["events"]), P(fmt_time(s.get("first_seen"))), P(fmt_time(s.get("last_seen"))),
              P(", ".join(f"{k} x{v}" for k, v in (s.get("status_codes") or {}).items()) or "-")] for s in d["sources"]],
            [0.2, 0.1, 0.23, 0.23, 0.24]))

    if d.get("detections"):
        story += section("Detections that fired", table(
            ["Detection", "Kind", "Hits", "Confidence", "Matched"],
            [[P(x["name"], cell_b), P(x.get("kind") or "-"), P(x.get("hits")), P(f"{round(float(x.get('confidence') or 0) * 100)}%"),
              P(x.get("matched") or "-", mono, 200)] for x in d["detections"]],
            [0.32, 0.13, 0.08, 0.12, 0.35]))

    recs = d.get("recommendations") or []
    ai_resp = (ai or {}).get("response") or {}
    if ai_resp and any(ai_resp.get(k) for k in ("containment_steps", "eradication_steps", "recovery_steps")):
        recs = [{"phase": k.split("_")[0], "action": s.get("action"), "target": s.get("target"),
                 "description": s.get("description"), "risk": s.get("risk_level")}
                for k in ("containment_steps", "eradication_steps", "recovery_steps") for s in ai_resp.get(k) or []]
    if recs:
        story += section("Response plan (simulated, requires analyst approval)", table(
            ["Phase", "Action", "Target", "What to do", "Risk"],
            [[P(str(r.get("phase") or "").title(), cell_b), P(str(r.get("action") or "-").replace("_", " "), cell), P(r.get("target") or "-", mono, 120),
              P(r.get("description") or "-"), P(r.get("risk") or "-")] for r in recs],
            [0.12, 0.2, 0.18, 0.4, 0.1]))
    if ai and ai.get("recommendations"):
        story.append(Paragraph("Hardening recommendations", h3))
        story += [P(f"{i}. {r}", base) for i, r in enumerate(ai["recommendations"], 1)]

    logs = (d.get("logs") or [])[-60:]
    if logs:
        def hl(line: str, spans: Iterable[Sequence[int]]) -> str:
            out, at = [], 0
            for s, e in sorted(spans or []):
                if s < at:
                    continue
                out.append(escape(clean(line[at:s])))
                out.append(f"<font color='#DC2626'><b>{escape(clean(line[s:e]))}</b></font>")
                at = e
            out.append(escape(clean(line[at:])))
            return "".join(out)

        rows = [[P(fmt_time(l.get("time")).replace(" UTC", ""), small), P(l.get("source_ip"), mono),
                 P(l.get("status") or "-"), Paragraph(hl(l.get("line") or "", l.get("highlights") or []), mono)]
                for l in reversed(logs)]
        story += section(f"Log evidence (latest {len(logs)} lines, matches in red)",
                         table(["Time (UTC)", "Source", "Status", "Log line"], rows, [0.15, 0.15, 0.08, 0.62]))

    if not d:  # a report without structured data: render its markdown
        for kind, text in markdown_blocks(report.markdown_content):
            if kind == "h1":
                continue
            if kind == "h2":
                story.append(Paragraph(escape(clean(strip_md(text))), h2))
            elif kind == "li":
                story.append(P("- " + strip_md(text), base))
            elif kind == "row":
                story.append(P("  |  ".join(strip_md(c) for c in text), cell))
            else:
                story.append(P(strip_md(text), base))

    doc.build(story)
    return buf.getvalue()


# =============================================================================== Excel
def to_xlsx(report: Any, ai: Optional[Dict[str, Any]] = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    d = report.data_json or {}
    wb = Workbook()
    navy = PatternFill("solid", fgColor=NAVY[1:])
    indigo = PatternFill("solid", fgColor=INDIGO[1:])
    zebra = PatternFill("solid", fgColor=ZEBRA[1:])
    soft = PatternFill("solid", fgColor="EEF2FF")
    thin = Side(style="thin", color=LINE[1:])
    border = Border(bottom=thin)
    wrap = Alignment(wrap_text=True, vertical="top")
    hfont = Font(bold=True, color="FFFFFF", size=10)

    def naive(value: Any):
        dt = _dt(value)
        return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt else None

    def sheet_table(ws, title: str, header: List[str], rows: List[List[Any]], widths: List[int], dates: Sequence[int] = ()):
        ws.append([title])
        ws["A1"].font = Font(bold=True, size=13, color=INDIGO[1:])
        ws.row_dimensions[1].height = 22
        ws.append([])
        ws.append(header)
        for c in range(1, len(header) + 1):
            cell = ws.cell(row=3, column=c)
            cell.fill, cell.font = navy, hfont
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.row_dimensions[3].height = 20
        for i, row in enumerate(rows):
            ws.append([clean(v) if isinstance(v, str) else v for v in row])
            r = ws.max_row
            for c in range(1, len(header) + 1):
                cell = ws.cell(row=r, column=c)
                cell.alignment, cell.border = wrap, border
                if i % 2:
                    cell.fill = zebra
                if c - 1 in dates and cell.value is not None:
                    cell.number_format = "yyyy-mm-dd hh:mm:ss"
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = "A4"
        if rows:
            ws.auto_filter.ref = f"A3:{get_column_letter(len(header))}{ws.max_row}"
        ws.sheet_view.showGridLines = False

    # ---- Summary sheet
    ws = wb.active
    ws.title = "Summary"
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 90
    for r in range(1, 5):
        for c in (1, 2):
            ws.cell(row=r, column=c).fill = navy
        ws.row_dimensions[r].height = 18
    if LOGO.exists():
        try:
            img = XLImage(str(LOGO))
            img.height, img.width = 64, int(64 * 256 / 232)
            ws.add_image(img, "A1")
        except Exception:  # Pillow missing: keep the text header
            pass
    ws["B2"] = "SENTRIX AI"
    ws["B2"].font = Font(bold=True, size=18, color="FFFFFF")
    ws["B3"] = "Autonomous SOC platform  |  Security incident report"
    ws["B3"].font = Font(size=10, color="A5B4FC")
    for c in (1, 2):
        ws.cell(row=5, column=c).fill = indigo
    ws.row_dimensions[5].height = 3

    ws["A7"] = clean(report.title)
    ws["A7"].font = Font(bold=True, size=15, color=INK[1:])
    ws.merge_cells("A7:B7")
    ws.row_dimensions[7].height = 24
    row = 9
    sev = str(report_facts(report)["Severity"]).upper()
    for k, v in report_facts(report).items():
        ws.cell(row=row, column=1, value=k).font = Font(color=MUTED[1:], size=10)
        cell = ws.cell(row=row, column=2, value=clean(v))
        cell.font = Font(bold=True, size=10, color=(SEVERITY.get(sev, INK)[1:] if k == "Severity" else INK[1:]))
        cell.alignment = wrap
        for c in (1, 2):
            ws.cell(row=row, column=c).border = border
        row += 1

    def block(label: str, text: Optional[str]):
        nonlocal row
        if not text:
            return
        row += 1
        ws.cell(row=row, column=1, value=label).font = Font(bold=True, size=11, color=INDIGO[1:])
        row += 1
        cell = ws.cell(row=row, column=1, value=clean(text))
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
        cell.alignment, cell.fill = wrap, soft
        # merged cells do not auto-size: estimate the height from the text length
        ws.row_dimensions[row].height = max(18, 15 * (len(clean(text)) // 105 + 1 + clean(text).count("\n")))
        row += 1

    block("Summary", (ai or {}).get("executive_summary") or d.get("summary"))
    counts = d.get("counts") or {}
    if counts:
        row += 1
        ws.cell(row=row, column=1, value="Key figures").font = Font(bold=True, size=11, color=INDIGO[1:])
        for k, v in (("Events", "events"), ("Sources", "sources"), ("Targets", "targets"),
                     ("Detections", "detections"), ("4xx/5xx answers", "errors")):
            row += 1
            ws.cell(row=row, column=1, value=k).font = Font(color=MUTED[1:], size=10)
            ws.cell(row=row, column=2, value=int(counts.get(v) or 0)).font = Font(bold=True, size=10)
            ws.cell(row=row, column=2).alignment = Alignment(horizontal="left")
        row += 1
    if ai:
        block("What happened (AI investigation)", ai.get("attack_narrative"))
        block("Impact", ai.get("impact"))
        block("Root cause", ai.get("root_cause"))
        if ai.get("recommendations"):
            block("Hardening recommendations", "\n".join(f"{i}. {r}" for i, r in enumerate(ai["recommendations"], 1)))
        block("AI model", f"{ai.get('model') or '-'} (confidence {round(float(ai.get('confidence') or 0) * 100)}%)")
    row += 1
    note = ws.cell(row=row, column=1, value="Response actions are simulated mitigation plans and require analyst approval. Times are UTC.")
    note.font = Font(italic=True, size=9, color=MUTED[1:])
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)

    if not d:
        ws2 = wb.create_sheet("Report")
        sheet_table(ws2, clean(report.title), ["Section", "Text"],
                    [[k.upper() if k in ("h1", "h2") else "", strip_md(" | ".join(t) if isinstance(t, list) else t)]
                     for k, t in markdown_blocks(report.markdown_content)], [14, 110])

    if d.get("sources"):
        sheet_table(wb.create_sheet("Sources"), "Attacking sources",
                    ["Source IP", "Events", "First seen (UTC)", "Last seen (UTC)", "Status codes"],
                    [[s["ip"], s["events"], naive(s.get("first_seen")), naive(s.get("last_seen")),
                      ", ".join(f"{k} x{v}" for k, v in (s.get("status_codes") or {}).items())] for s in d["sources"]],
                    [20, 10, 21, 21, 34], dates=(2, 3))
    if d.get("detections"):
        sheet_table(wb.create_sheet("Detections"), "Detections that fired",
                    ["Detection", "Kind", "Hits", "Confidence", "Matched"],
                    [[x["name"], x.get("kind") or "", x.get("hits"), float(x.get("confidence") or 0), x.get("matched") or ""]
                     for x in d["detections"]], [44, 14, 8, 12, 50])
        ws_d = wb["Detections"]
        for r in range(4, ws_d.max_row + 1):
            ws_d.cell(row=r, column=4).number_format = "0%"
    if ai and ai.get("indicators"):
        sheet_table(wb.create_sheet("Indicators"), "Indicators of compromise", ["Type", "Value", "Note"],
                    [[i.get("type"), i.get("value"), i.get("note")] for i in ai["indicators"]], [16, 70, 40])
    if ai and ai.get("hypotheses"):
        sheet_table(wb.create_sheet("Hypotheses"), "AI hypotheses", ["Hypothesis", "Confidence", "Supporting evidence"],
                    [[h.get("title"), float(h.get("confidence") or 0), "\n".join(h.get("supporting_evidence") or [])]
                     for h in ai["hypotheses"]], [50, 12, 70])
        for r in range(4, wb["Hypotheses"].max_row + 1):
            wb["Hypotheses"].cell(row=r, column=2).number_format = "0%"
    if d.get("timeline"):
        sheet_table(wb.create_sheet("Timeline"), "Events over time", ["Time (UTC)", "Events"],
                    [[naive(b["t"]), b["count"]] for b in d["timeline"]], [22, 10], dates=(0,))
    recs = d.get("recommendations") or []
    ai_resp = (ai or {}).get("response") or {}
    if ai_resp and any(ai_resp.get(k) for k in ("containment_steps", "eradication_steps", "recovery_steps")):
        recs = [{"phase": k.split("_")[0], "action": s.get("action"), "target": s.get("target"),
                 "description": s.get("description"), "risk": s.get("risk_level")}
                for k in ("containment_steps", "eradication_steps", "recovery_steps") for s in ai_resp.get(k) or []]
    if recs:
        sheet_table(wb.create_sheet("Response plan"), "Response plan (simulated, requires analyst approval)",
                    ["Phase", "Action", "Target", "What to do", "Risk"],
                    [[str(r.get("phase") or "").title(), r.get("action") or "", r.get("target") or "",
                      r.get("description") or "", r.get("risk") or ""] for r in recs], [14, 26, 24, 60, 10])
    if d.get("logs"):
        sheet_table(wb.create_sheet("Log evidence"), "Log evidence",
                    ["Time (UTC)", "Source IP", "Method", "Path", "Status", "Severity", "Matched", "Log line"],
                    [[naive(l.get("time")), l.get("source_ip"), l.get("method") or "", l.get("path") or "", l.get("status"),
                      l.get("severity") or "", ", ".join(l.get("matched") or []), l.get("line") or ""]
                     for l in reversed(d["logs"])], [20, 16, 9, 40, 8, 11, 30, 80], dates=(0,))

    wb.properties.title = clean(report.title)
    wb.properties.creator = "SENTRIX AI"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
