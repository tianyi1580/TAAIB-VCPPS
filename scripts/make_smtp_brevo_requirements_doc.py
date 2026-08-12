# -*- coding: utf-8 -*-
"""Generate SMTP Gmail/Brevo requirements tracking DOCX from client handoff."""
from pathlib import Path
import shutil

from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = Path(__file__).resolve().parents[1] / "docs" / "TAAIB_vCPPS_SMTP_Brevo_Requirements.docx"
DOWNLOADS = Path.home() / "Downloads" / OUT.name

SOURCE = (
    "TAAIB - vCPPS Platform Subcription Module Development "
    "(Gmail) status quo and new Production (Brevo) requirements.docx"
)


def set_run(run, size=10, bold=False, color=None):
    run.font.name = "Calibri"
    run._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = RGBColor(*color)


def P(doc, text, size=10, bold=False, after=4, before=0, color=None):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_after = Pt(after)
    pf.space_before = Pt(before)
    pf.line_spacing = 1.15
    set_run(p.add_run(text), size=size, bold=bold, color=color)
    return p


def M(doc, parts, size=10, after=4, before=0):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_after = Pt(after)
    pf.space_before = Pt(before)
    pf.line_spacing = 1.15
    for text, bold in parts:
        set_run(p.add_run(text), size=size, bold=bold)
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
    p.paragraph_format.line_spacing = 1.05
    set_run(p.add_run(text), size=size, bold=bold, color=color)


def add_req_table(doc, rows):
    t = doc.add_table(rows=1 + len(rows), cols=4)
    t.style = "Table Grid"
    headers = ("ID", "Requirement", "Details / acceptance", "Status")
    for i, h in enumerate(headers):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], "0F4C81")
    for ri, (rid, req, detail, status) in enumerate(rows, 1):
        cell(t.rows[ri].cells[0], rid, 9, True)
        cell(t.rows[ri].cells[1], req, 9)
        cell(t.rows[ri].cells[2], detail, 8.5)
        cell(t.rows[ri].cells[3], status, 9)
        if ri % 2 == 0:
            for ci in range(4):
                shade(t.rows[ri].cells[ci], "F5F7FA")
    for row in t.rows:
        row.cells[0].width = Cm(1.2)
        row.cells[1].width = Cm(5.5)
        row.cells[2].width = Cm(8.0)
        row.cells[3].width = Cm(2.5)
    doc.add_paragraph().paragraph_format.space_after = Pt(6)


def main():
    doc = Document()
    for section in doc.sections:
        section.top_margin = Cm(1.5)
        section.bottom_margin = Cm(1.5)
        section.left_margin = Cm(1.8)
        section.right_margin = Cm(1.8)

    blue = (15, 76, 129)

    P(doc, "TAAIB – vCPPS Platform", 16, True, 2, 0, blue)
    P(doc, "Subscription Module — SMTP Requirements (Gmail Dev / Brevo Production)", 12, True, 2)
    P(
        doc,
        f"Source document: {SOURCE}\n"
        "Purpose: Extract and track the actual requirements for email configuration.\n"
        "Scope: Platform Admin → Payment Config → SMTP / Email Configuration panel only.\n"
        "Date: August 2026",
        9,
        False,
        8,
        0,
        (80, 80, 80),
    )

    # 1 Background
    P(doc, "1. Background (what the shared document is asking for)", 12, True, 4, 0, blue)
    P(
        doc,
        "Today the platform uses Gmail SMTP for development/testing. For production, Tiemac wants to use Brevo "
        "(formerly Sendinblue) as the email relay. The shared document proposes one elegant approach: a single "
        "admin screen with an Environment Mode toggle so admins can switch between Development (Gmail) and "
        "Production (Brevo) without duplicating code or confusing labels.",
        10,
        False,
        4,
    )
    P(
        doc,
        "Emails affected: verification emails, tenant invitations, approval/rejection notices, payment confirmations, "
        "platform staff invites, and other flows already handled by the subscription emailService.",
        10,
        False,
        8,
    )

    # 2 Status quo
    P(doc, "2. Current status quo (Development — Gmail)", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            (
                "SQ-1",
                "Gmail SMTP for development",
                "Admins configure host, port, username (Gmail address), and app password manually in Payment Config.",
                "Existing",
            ),
            (
                "SQ-2",
                "Typical Gmail defaults",
                "Server: smtp.gmail.com · Port: 587 · Protocol: STARTTLS.",
                "Existing",
            ),
            (
                "SQ-3",
                "Credentials stored encrypted",
                "SMTP password stored encrypted in MongoDB platform_configuration (smtp_pass).",
                "Existing",
            ),
            (
                "SQ-4",
                "Connection test on save",
                "After Save SMTP Config, server tests connection and shows Connected / failed badge.",
                "Existing",
            ),
            (
                "SQ-5",
                "Clear configuration",
                "Admin can clear all SMTP settings (Clear / Switch account).",
                "Existing",
            ),
        ],
    )

    # 3 Production requirements
    P(doc, "3. New production requirements (Brevo)", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            (
                "BR-1",
                "Brevo as production SMTP provider",
                "Production mode must use Brevo relay: smtp-relay.brevo.com.",
                "Required",
            ),
            (
                "BR-2",
                "Brevo login format",
                "Username is the Brevo SMTP login (e.g. 97f91e001@smtp-brevo.com), not a normal Gmail address.",
                "Required",
            ),
            (
                "BR-3",
                "Brevo SMTP Key as password",
                "Brevo calls it “SMTP Key value” or “Master Password”; it is the SMTP authenticator string.",
                "Required",
            ),
            (
                "BR-4",
                "Same port/protocol as dev",
                "Default: port 587, STARTTLS (unless Brevo account requires 465 SSL/TLS).",
                "Required",
            ),
            (
                "BR-5",
                "Production send must work for all existing email flows",
                "Verification, invite, approval, rejection, payment, platform invite emails must send via saved Brevo config.",
                "Required",
            ),
        ],
    )

    # 4 UI requirements
    P(doc, "4. UI requirements (from shared document)", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            (
                "UI-1",
                "Environment Mode dropdown",
                "Options: Development (Gmail) and Production (Brevo). Single panel — no duplicate screens.",
                "Required",
            ),
            (
                "UI-2",
                "Auto-fill server defaults on mode switch",
                "Development → smtp.gmail.com. Production → smtp-relay.brevo.com. Also set port 587 and STARTTLS.",
                "Required",
            ),
            (
                "UI-3",
                "Dynamic field labels",
                "Dev: “SMTP username” + “SMTP password”. Prod: “Brevo Login” + “Brevo SMTP Key value (Master Password)”.",
                "Required",
            ),
            (
                "UI-4",
                "Dynamic placeholders",
                "Dev username example: yourname@gmail.com. Prod username example: 97f91e001@smtp-brevo.com.",
                "Required",
            ),
            (
                "UI-5",
                "Security wiper on mode change",
                "When user switches Development ↔ Production, automatically clear username and password fields so Gmail credentials are never saved into Brevo mode (and vice versa).",
                "Required",
            ),
            (
                "UI-6",
                "Standard SMTP fields remain visible",
                "SMTP Server, Port, Protocol (STARTTLS / SSL-TLS), From address — admin can still edit if needed.",
                "Required",
            ),
            (
                "UI-7",
                "Save SMTP Config button",
                "Submits configuration to backend API; must trigger connection test.",
                "Required",
            ),
            (
                "UI-8",
                "Clear credentials action",
                "Button to clear username/password without wiping entire config (document: clearConfig).",
                "Required",
            ),
            (
                "UI-9",
                "Clear / Switch account",
                "Button to fully clear SMTP config when switching provider accounts.",
                "Required",
            ),
            (
                "UI-10",
                "Connection status indicator",
                "Show Connected (green) or connection failed (red) after save/test.",
                "Required",
            ),
            (
                "UI-11",
                "Match existing admin styling",
                "Use current Platform Admin Payment Config styling — do not require a separate Tailwind-only component.",
                "Required",
            ),
            (
                "UI-12",
                "Permission-aware",
                "Only Subscription/Super Admin roles with canManageSmtp can edit; others view-only.",
                "Existing",
            ),
        ],
    )

    # 5 Backend
    P(doc, "5. Backend / data requirements", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            (
                "BE-1",
                "No database schema change",
                "Gmail app password and Brevo SMTP Key both map to the same field: smtp_pass. Backend logic stays identical.",
                "Required",
            ),
            (
                "BE-2",
                "Persist environment mode",
                "Save selected mode (development | production) with SMTP config so UI reloads correctly.",
                "Required",
            ),
            (
                "BE-3",
                "Existing config keys unchanged",
                "smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from, smtp_secure — same as today.",
                "Required",
            ),
            (
                "BE-4",
                "Encrypt sensitive values",
                "Password/SMTP key encrypted at rest via existing platform_configuration + MASTER_ENCRYPTION_KEY.",
                "Existing",
            ),
            (
                "BE-5",
                "Bulk save API",
                "POST /api/subscription/config/bulk/smtp accepts host, port, user, pass, from, secure, environment.",
                "Required",
            ),
            (
                "BE-6",
                "Clear API",
                "DELETE /api/subscription/config/bulk/smtp clears all SMTP keys including environment.",
                "Required",
            ),
            (
                "BE-7",
                "SMTP verify after save",
                "testSmtpConnection runs after save; store smtp_connection_status for UI badge.",
                "Existing",
            ),
            (
                "BE-8",
                "Audit log entry",
                "smtp_config.update / smtp_config.delete written to audit log.",
                "Existing",
            ),
        ],
    )

    # 6 Explicit non-requirements
    P(doc, "6. Explicitly NOT in the shared document (out of scope)", 12, True, 4, 0, blue)
    bullets = [
        "Replacing nodemailer or rewriting emailService.js from scratch.",
        "Brevo REST API integration (only SMTP relay is specified).",
        "Auto-detecting dev vs prod from server hostname — admin chooses mode manually.",
        "Separate Mongo collections or new subscription plan entitlements for email.",
        "Changing Stripe, Keycloak, or tenant lifecycle flows.",
        "Email template redesign or branding changes.",
    ]
    for b in bullets:
        p = doc.add_paragraph(b, style="List Bullet")
        p.paragraph_format.space_after = Pt(2)
        for run in p.runs:
            set_run(run, size=10)

    P(doc, "", 4, False, 6)

    # 7 Acceptance
    P(doc, "7. Acceptance criteria (how we know it is done)", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            (
                "AC-1",
                "Mode toggle works",
                "Switching Development/Production updates labels, placeholders, and default server without page reload.",
                "To verify",
            ),
            (
                "AC-2",
                "Credential safety",
                "Switching mode clears username/password; no cross-contamination between Gmail and Brevo.",
                "To verify",
            ),
            (
                "AC-3",
                "Gmail dev send",
                "Save Gmail config → connection test passes → at least one real email sends (e.g. verification).",
                "To verify",
            ),
            (
                "AC-4",
                "Brevo prod send",
                "Save Brevo config → connection test passes → at least one real email sends via Brevo relay.",
                "To verify",
            ),
            (
                "AC-5",
                "Persistence",
                "Reload Payment Config page — mode, host, port, from address, connection status restored.",
                "To verify",
            ),
            (
                "AC-6",
                "No regression",
                "Existing subscription registration, invite, and approval flows still work when SMTP is configured.",
                "To verify",
            ),
        ],
    )

    # 8 Implementation location
    P(doc, "8. Where this lives in the codebase", 12, True, 4, 0, blue)
    add_req_table(
        doc,
        [
            ("LOC-1", "Admin UI", "dashboard/client/src/views/subscription/PlatformAdminSubscription.vue — Payment Config tab", "—"),
            ("LOC-2", "Client API", "dashboard/client/src/api/subscriptionApi.ts — configApi.setSmtp / clearSmtp", "—"),
            ("LOC-3", "Server routes", "dashboard/server/subscription/routes/configRoutes.js — POST/DELETE /bulk/smtp", "—"),
            ("LOC-4", "Config keys", "dashboard/server/subscription/config.js — CONFIG_KEYS.SMTP_*", "—"),
            ("LOC-5", "Email sender", "dashboard/server/subscription/services/emailService.js — reads saved SMTP config", "—"),
        ],
    )

    P(
        doc,
        "End of requirements extract. Use the Status column above for your own tracking (Required / In progress / Done / Verified).",
        9,
        False,
        0,
        0,
        (100, 100, 100),
    )

    doc.save(OUT)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    DOWNLOADS.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(OUT, DOWNLOADS)
    print(f"Wrote {OUT}")
    print(f"Copied {DOWNLOADS}")


if __name__ == "__main__":
    main()
