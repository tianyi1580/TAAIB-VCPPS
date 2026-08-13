# -*- coding: utf-8 -*-
"""Generate SMTP Gmail/Brevo manual test plan DOCX."""
from pathlib import Path
import shutil

from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = Path(__file__).resolve().parents[1] / "docs" / "TAAIB_vCPPS_SMTP_Brevo_Test_Plan.docx"
DOWNLOADS = Path.home() / "Downloads" / OUT.name


def set_run(run, size=10, bold=False, color=None):
    run.font.name = "Calibri"
    run._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = RGBColor(*color)


def P(doc, text, size=10, bold=False, after=4, color=None):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.15
    set_run(p.add_run(text), size=size, bold=bold, color=color)
    return p


def shade(cell, hex_color):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), hex_color)
    shd.set(qn("w:val"), "clear")
    tc_pr.append(shd)


def cell(c, text, size=9, bold=False, color=None):
    c.text = ""
    p = c.paragraphs[0]
    p.paragraph_format.space_before = Pt(1)
    p.paragraph_format.space_after = Pt(1)
    set_run(p.add_run(text), size=size, bold=bold, color=color)


def add_table(doc, headers, rows, col_widths=None):
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    for i, h in enumerate(headers):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], "0F4C81")
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            cell(t.rows[ri].cells[ci], val, 9, ci == 0)
            if ri % 2 == 0:
                shade(t.rows[ri].cells[ci], "F5F7FA")
    if col_widths:
        for row in t.rows:
            for i, w in enumerate(col_widths):
                row.cells[i].width = Cm(w)
    doc.add_paragraph().paragraph_format.space_after = Pt(6)
    return t


def main():
    doc = Document()
    for s in doc.sections:
        s.top_margin = Cm(1.5)
        s.bottom_margin = Cm(1.5)
        s.left_margin = Cm(1.8)
        s.right_margin = Cm(1.8)

    blue = (15, 76, 129)

    P(doc, "TAAIB – vCPPS Platform", 16, True, 2, blue)
    P(doc, "SMTP Gmail / Brevo — Manual Test Plan", 13, True, 2)
    P(
        doc,
        "Feature: Environment Mode toggle (Development Gmail / Production Brevo)\n"
        "Where to test: Platform Admin → Payment Config → SMTP / Email Configuration\n"
        "URL: https://client.tiemac.com\n"
        "Version tested after deploy: commits d08325a → f47dedd (Aug 2026)",
        9,
        False,
        8,
        (80, 80, 80),
    )

    P(doc, "1. Before you start", 12, True, 4, blue)
    P(doc, "Prerequisites:", 10, True, 2)
    bullets = [
        "Server and dashboard redeployed on .90 after git pull (see restart commands in handover).",
        "Login as Platform Admin with canManageSmtp (Super Admin or Subscription Admin).",
        "Gmail: Google account + App Password (not normal Gmail password).",
        "Brevo: SMTP login (e.g. 97f91e001@smtp-brevo.com) + SMTP Key from Brevo dashboard.",
        "Valid From address (e.g. noreply@tiemac.com) verified in Brevo if using production.",
        "Browser: hard refresh (Ctrl+F5) after deploy.",
    ]
    for b in bullets:
        doc.add_paragraph(b, style="List Bullet")

    P(doc, "2. What you should see in the UI", 12, True, 4, blue)
    add_table(
        doc,
        ["UI element", "Expected"],
        [
            ("Environment Mode", "Dropdown: Development (Gmail) / Production (Brevo)"),
            ("Mode badge", "Shows current mode next to SMTP heading"),
            ("SMTP Server", "Auto-fills smtp.gmail.com or smtp-relay.brevo.com on mode switch"),
            ("Port / Protocol", "Default 587 + STARTTLS; SSL/TLS switches port to 465"),
            ("Username label", "Gmail: SMTP username | Brevo: Brevo Login"),
            ("Password label", "Gmail: SMTP password | Brevo: Brevo SMTP Key value"),
            ("Save SMTP Config", "Saves + runs connection test; shows Connected or failed"),
            ("Clear credentials", "Clears username/password only"),
            ("Clear / Switch account", "Clears all SMTP config from DB"),
        ],
        [4.5, 12.5],
    )

    P(doc, "3. Positive test cases", 12, True, 4, blue)
    add_table(
        doc,
        ["ID", "Steps", "Expected result", "Pass?"],
        [
            ("POS-01", "Select Development (Gmail). Confirm host = smtp.gmail.com, port 587, STARTTLS.", "Defaults match Gmail dev preset.", "☐"),
            ("POS-02", "Enter Gmail address + App Password. From = noreply@tiemac.com. Save.", "Badge: ✓ Connected. Flash: SMTP saved — connection verified.", "☐"),
            ("POS-03", "Register new tenant OR resend verification email.", "Email arrives in inbox (not console-only fallback).", "☐"),
            ("POS-04", "Switch to Production (Brevo).", "Host → smtp-relay.brevo.com. Username/password fields cleared.", "☐"),
            ("POS-05", "Enter Brevo Login + SMTP Key. Save.", "✓ Connected badge. No Gmail credentials saved.", "☐"),
            ("POS-06", "Send tenant invitation OR resend invite from admin.", "Email arrives via Brevo.", "☐"),
            ("POS-07", "Reload Payment Config page.", "Mode, host, port, from address, connection status restored.", "☐"),
            ("POS-08", "Update config without re-entering password (leave pass blank). Save.", "Save succeeds using stored smtp_pass.", "☐"),
            ("POS-09", "Change Protocol to SSL/TLS (465). Save with valid creds.", "Port auto-sets to 465; connection test runs.", "☐"),
            ("POS-10", "Click Clear credentials.", "Username and password fields empty; host/settings remain.", "☐"),
        ],
        [1.8, 5.5, 5.5, 1.2],
    )

    P(doc, "4. Negative test cases", 12, True, 4, blue)
    add_table(
        doc,
        ["ID", "Steps", "Expected result", "Pass?"],
        [
            ("NEG-01", "Development mode. Leave host empty. Save.", "Error: SMTP server is required. No save.", "☐"),
            ("NEG-02", "Development mode. Host filled, username empty. Save.", "Error: SMTP username is required.", "☐"),
            ("NEG-03", "First save (not configured). Leave password empty. Save.", "Error: password/SMTP key required on first save.", "☐"),
            ("NEG-04", "Production mode. Username empty. Save.", "Error: Brevo Login is required.", "☐"),
            ("NEG-05", "Enter wrong Gmail App Password. Save.", "Saved but badge: ✗ Connection failed. Last error shown.", "☐"),
            ("NEG-06", "Enter wrong Brevo SMTP key. Save.", "✗ Connection failed. Error message visible.", "☐"),
            ("NEG-07", "Switch Development → Production → back to Development.", "Credentials wiped each switch (no cross-contamination).", "☐"),
            ("NEG-08", "View-only admin (no canManageSmtp). Open Payment Config.", "Fields disabled; cannot save.", "☐"),
            ("NEG-09", "Clear / Switch account. Confirm.", "Not configured badge. All SMTP keys removed from DB.", "☐"),
            ("NEG-10", "Invalid From address (not-an-email). Save.", "Client or server rejects invalid From.", "☐"),
        ],
        [1.8, 5.5, 5.5, 1.2],
    )

    P(doc, "5. Security / regression checks", 12, True, 4, blue)
    add_table(
        doc,
        ["ID", "Check", "Expected", "Pass?"],
        [
            ("SEC-01", "Save Gmail creds, switch to Brevo without saving.", "Gmail password not visible in Brevo fields.", "☐"),
            ("SEC-02", "After save, password field cleared in UI.", "Pass field empty; only encrypted value in DB.", "☐"),
            ("REG-01", "Login / logout still works.", "Keycloak auth unaffected.", "☐"),
            ("REG-02", "Subscription registration flow.", "Still works with SMTP configured.", "☐"),
            ("REG-03", "Simulation dashboard loads.", "No regression from SMTP work.", "☐"),
        ],
        [1.8, 5.5, 5.5, 1.2],
    )

    P(doc, "6. Email flows to spot-check (any one proves end-to-end)", 12, True, 4, blue)
    add_table(
        doc,
        ["Flow", "How to trigger", "Pass?"],
        [
            ("Email verification", "New tenant registration → verify email link", "☐"),
            ("Tenant invitation", "Platform Admin invites tenant user", "☐"),
            ("Approval notification", "Approve pending tenant", "☐"),
            ("Platform staff invite", "Invite platform staff from admin", "☐"),
        ],
        [4.5, 9.5, 1.5],
    )

    P(doc, "7. Sign-off", 12, True, 4, blue)
    add_table(
        doc,
        ["Field", "Value"],
        [
            ("Tester name", ""),
            ("Test date", ""),
            ("Environment", "Production (.90) / Staging / Local"),
            ("Gmail (Development) result", "Pass / Fail — notes:"),
            ("Brevo (Production) result", "Pass / Fail — notes:"),
            ("Overall sign-off", "Pass / Fail"),
        ],
        [4.5, 12.5],
    )

    P(
        doc,
        "Automated tests (for dev reference): cd dashboard/server && npm run test:smtp",
        9,
        False,
        0,
        (100, 100, 100),
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    shutil.copy2(OUT, DOWNLOADS)
    print(f"Wrote {OUT}")
    print(f"Copied {DOWNLOADS}")


if __name__ == "__main__":
    main()
