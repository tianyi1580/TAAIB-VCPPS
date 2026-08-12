# -*- coding: utf-8 -*-
"""Generate a simple 2-page new-developer orientation DOCX."""
from pathlib import Path
import shutil

from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = Path(__file__).resolve().parents[1] / "docs" / "TAAIB_vCPPS_New_Developer_Orientation_Brief.docx"
DOWNLOADS = Path.home() / "Downloads" / OUT.name


def set_run(run, size=9, bold=False, color=None):
    run.font.name = "Calibri"
    run._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = RGBColor(*color)


def P(doc, text, size=8, bold=False, after=2, before=0, color=None):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_after = Pt(after)
    pf.space_before = Pt(before)
    pf.line_spacing = 1.02
    set_run(p.add_run(text), size=size, bold=bold, color=color)
    return p


def M(doc, parts, size=8, after=2, before=0):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_after = Pt(after)
    pf.space_before = Pt(before)
    pf.line_spacing = 1.02
    for text, bold in parts:
        set_run(p.add_run(text), size=size, bold=bold)
    return p


def shade(cell, hex_color):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), hex_color)
    shd.set(qn("w:val"), "clear")
    tc_pr.append(shd)


def cell(c, text, size=7, bold=False, color=None):
    c.text = ""
    p = c.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 0.95
    set_run(p.add_run(text), size=size, bold=bold, color=color)


def main():
    doc = Document()
    for section in doc.sections:
        section.top_margin = Cm(1.0)
        section.bottom_margin = Cm(1.0)
        section.left_margin = Cm(1.3)
        section.right_margin = Cm(1.3)

    blue = (15, 76, 129)

    P(doc, "TAAIB – vCPPS Platform", 14, True, 0, 0, blue)
    P(doc, "Simple guide for a new developer (read this first)", 11, True, 1)
    P(
        doc,
        "2 pages  |  Easy words  |  August 2026  |  Next step after this: Intelligence Layer handoff PDF",
        7.5,
        False,
        4,
        0,
        (100, 100, 100),
    )

    # 1
    P(doc, "1. What is this platform? (in plain words)", 10, True, 1, 0, blue)
    P(
        doc,
        "Think of a real factory. It has machines, sensors, people, and papers (manuals).",
        8.5,
        False,
        1,
    )
    P(
        doc,
        "Our platform makes a safe digital copy of that factory on a computer. We call that digital factory a vCPPS "
        "(say: “V-C-P-P-S”). People can try ideas in the digital world before changing the real factory.",
        8.5,
        False,
        2,
    )
    P(
        doc,
        "The big goal: help factory teams see what is going on, run “what if” simulations, keep documents in one place, "
        "and ask a smart helper (AI) questions — always about THEIR factory, not someone else’s.",
        8.5,
        False,
        3,
    )

    # 2
    P(doc, "2. The simple story of how it works", 10, True, 1, 0, blue)
    P(
        doc,
        "1) You log in (like showing your ID card).  2) The system knows your company.  "
        "3) You open or create a digital factory (vCPPS / simulation).  "
        "4) The plant layout and files live in a digital twin called AAS (Asset Administration Shell).  "
        "5) Live numbers can come from sensors.  "
        "6) The Intelligence Layer is the “smart helper” that answers using that plant’s layout, numbers, and documents.",
        8,
        False,
        2,
    )
    M(
        doc,
        [
            ("Important rule: ", True),
            (
                "the smart helper must only use the selected digital factory. "
                "If you switch factories, the answers, score cards, and documents must switch too.",
                False,
            ),
        ],
        8,
        3,
    )

    # 3 existing work
    P(doc, "3. What we already built (do not rebuild these)", 10, True, 1, 0, blue)

    P(doc, "A) Front door + company access (Subscription Module)", 9, True, 1, 0, (30, 90, 140))
    P(
        doc,
        "This is like a club membership desk. New companies sign up. An admin says yes or no. "
        "Paid plans pay with Stripe. Each plan unlocks different doors (how many users, how many simulations, "
        "which tools). Old demo users can get a special “bypass pass” so they keep working. "
        "This part is mostly done. Please do not break login or membership checks.",
        8,
        False,
        2,
    )

    P(doc, "B) Simulation workshop (Dashboard)", 9, True, 1, 0, (30, 90, 140))
    P(
        doc,
        "This is the main app at client.tiemac.com. Users build a plant step by step (products, areas, sensors, machines). "
        "They can save drafts and finished simulations. The home page shows recent work and drafts. "
        "People in the same company should see the same company simulations. This is working and recently fixed.",
        8,
        False,
        2,
    )

    P(doc, "C) Digital twin shelf (BaSyx AAS)", 9, True, 1, 0, (30, 90, 140))
    P(
        doc,
        "Imagine a labeled filing cabinet for every machine and area. That cabinet is AAS (BaSyx). "
        "It holds structure and uploaded papers (manuals, specs). The Intelligence Layer must use THIS cabinet — "
        "not invent a second fake plant tree.",
        8,
        False,
        2,
    )

    P(doc, "D) Smart helper (Intelligence Layer) — foundation yes, finish line is your job", 9, True, 1, 0, (30, 90, 140))
    P(
        doc,
        "Some pieces already exist (services called ws-a, ws-b, ws-c, ws-d behind intelligence.tiemac.com). "
        "Your job is to finish the loose ends: make the live site match the latest code; show the real AAS plant tree; "
        "show the real throughput number from MongoDB for the selected factory; teach the helper to read AAS-uploaded PDFs "
        "(RAG) and show where the answer came from. Details are in the handoff PDF.",
        8,
        False,
        2,
    )

    P(doc, "E) Live factory pipes (ops tools)", 9, True, 1, 0, (30, 90, 140))
    P(
        doc,
        "Other boxes already run: Node-RED, MQTT, InfluxDB, Grafana, Spark/LLM. "
        "They move live signals and charts. You usually use them as data sources; do not casually break their login proxies.",
        8,
        False,
        3,
    )

    # 4 table
    P(doc, "4. One tiny map", 10, True, 1, 0, blue)
    rows = [
        ("Piece", "Kid-friendly meaning"),
        ("Dashboard", "The workshop where people build and open digital factories"),
        ("Subscription", "The membership desk (who can enter which rooms)"),
        ("AAS / BaSyx", "The labeled filing cabinet for plant structure + papers"),
        ("Intelligence", "The smart helper that must stay tied to the selected factory"),
        ("MongoDB", "The big notebook that stores companies, sims, and scores"),
        ("Keycloak", "The ID card checker at the door"),
    ]
    t = doc.add_table(rows=len(rows), cols=2)
    t.style = "Table Grid"
    for i, (a, b) in enumerate(rows):
        if i == 0:
            cell(t.rows[i].cells[0], a, 7, True, (255, 255, 255))
            cell(t.rows[i].cells[1], b, 7, True, (255, 255, 255))
            shade(t.rows[i].cells[0], "0F4C81")
            shade(t.rows[i].cells[1], "0F4C81")
        else:
            cell(t.rows[i].cells[0], a, 7, True)
            cell(t.rows[i].cells[1], b, 7)
            if a.startswith("Intelligence"):
                shade(t.rows[i].cells[0], "E8F1FB")
                shade(t.rows[i].cells[1], "E8F1FB")
    for row in t.rows:
        row.cells[0].width = Cm(3.6)
        row.cells[1].width = Cm(14.0)

    P(doc, "", 4, False, 2)

    # 5 abbreviations - simple
    P(doc, "5. Hard words → easy words", 10, True, 1, 0, blue)
    abbr = [
        ("vCPPS", "Digital copy of a factory / plant simulation"),
        ("AAS", "Digital twin “ID card + filing cabinet” for an asset"),
        ("BaSyx", "The software that stores and shows AAS"),
        ("RAG", "AI that looks up real documents before answering"),
        ("KPI", "A score number (like throughput = how much was produced)"),
        ("PLC", "A small factory computer that controls machines"),
        ("Keycloak", "Login / ID system"),
        ("JWT / Bearer", "The temporary pass you send with API calls"),
        ("MongoDB", "Main database (companies, users, simulations, KPIs)"),
        ("InfluxDB", "Database for time-based sensor numbers"),
        ("MQTT", "Fast message pipe for machine signals"),
        ("Node-RED", "Visual wiring tool between plant and software"),
        ("Stripe", "Online payment for paid plans"),
        ("LLM / GenAI", "The chatty AI brain"),
        ("OpenDataLoader", "Tool that reads PDF manuals into text for RAG"),
        ("ws-a / ws-b / ws-c / ws-d", "Intelligence helper services (context, RAG, agent, RAG engine)"),
        ("Tenant / companyID", "One customer company and its ID"),
        ("SMID", "ID that links a simulation to AAS pieces"),
        ("Legacy bypass", "Special pass for old demo users without full subscription signup"),
        ("Subscription plan", "Membership level (Trial, Starter, Basic, … Full Scale)"),
    ]
    t2 = doc.add_table(rows=1 + len(abbr), cols=2)
    t2.style = "Table Grid"
    cell(t2.rows[0].cells[0], "Word", 7, True, (255, 255, 255))
    cell(t2.rows[0].cells[1], "Easy meaning", 7, True, (255, 255, 255))
    shade(t2.rows[0].cells[0], "0F4C81")
    shade(t2.rows[0].cells[1], "0F4C81")
    for i, (k, v) in enumerate(abbr, 1):
        cell(t2.rows[i].cells[0], k, 6.5, True)
        cell(t2.rows[i].cells[1], v, 6.5)
        if i % 2 == 0:
            shade(t2.rows[i].cells[0], "F5F7FA")
            shade(t2.rows[i].cells[1], "F5F7FA")
    for row in t2.rows:
        row.cells[0].width = Cm(4.0)
        row.cells[1].width = Cm(13.6)

    P(doc, "", 2, False, 1)

    # 6
    P(doc, "6. What you should do first (before writing big code)", 10, True, 1, 0, blue)
    P(
        doc,
        "1) Read this guide.  2) Read the Intelligence Layer handoff PDF.  "
        "3) Log into client.tiemac.com and click around (dashboard, create simulation).  "
        "4) Open the AAS site and the Intelligence site with the same login.  "
        "5) Write one short page: what you saw, what is already done, what you will fix.  "
        "6) Wait for go-ahead, then work in small safe steps.",
        8,
        False,
        2,
    )
    M(
        doc,
        [
            ("Please protect: ", True),
            (
                "login, subscription membership rules, company simulation lists, and AAS file uploads. "
                "Your job is to finish the smart helper — not rebuild the whole factory platform.",
                False,
            ),
        ],
        8,
        0,
    )

    doc.save(OUT)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    DOWNLOADS.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(OUT, DOWNLOADS)
    print(f"Wrote {OUT}")
    print(f"Copied {DOWNLOADS}")


if __name__ == "__main__":
    main()
