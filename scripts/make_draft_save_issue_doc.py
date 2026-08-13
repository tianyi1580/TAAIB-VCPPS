# -*- coding: utf-8 -*-
"""Issue report + fix: Save Draft redirected to login (P37 / M3 sensors)."""
from pathlib import Path
import shutil
from datetime import date

from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = Path(__file__).resolve().parents[1] / "docs" / "TAAIB_vCPPS_Draft_Save_Issue_Resolution.docx"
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


def add_table(doc, headers, rows, header_fill="0F4C81"):
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    for i, h in enumerate(headers):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], header_fill)
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            cell(t.rows[ri].cells[ci], val, 9, False)
            if ri % 2 == 0:
                shade(t.rows[ri].cells[ci], "F5F7FA")
            if ci == 1 and val.upper() in ("FIXED", "PASS", "ON TRACK"):
                shade(t.rows[ri].cells[ci], "D4EDDA")
    doc.add_paragraph().paragraph_format.space_after = Pt(8)
    return t


def main():
    doc = Document()
    for s in doc.sections:
        s.top_margin = Cm(1.6)
        s.bottom_margin = Cm(1.6)
        s.left_margin = Cm(1.6)
        s.right_margin = Cm(1.6)

    blue = (15, 76, 129)
    today = date.today().strftime("%d %B %Y")

    P(doc, "TAAIB – vCPPS Platform", 16, True, 2, blue)
    P(doc, "Issue Report & Resolution — Save Draft redirected to login", 13, True, 2)
    P(doc, f"Version: 1.0  |  Date: {today}  |  Status: FIXED — work is back on track", 9, False, 8, (80, 80, 80))

    P(doc, "1. Executive summary", 12, True, 4, blue)
    P(
        doc,
        "A client reported that Save Draft on a large plant (P37, all M3 sensors) sent the user "
        "back to the Keycloak login page and the work was lost. Small batches saved correctly. "
        "This was investigated, the root cause was found, and a fix is in place. "
        "Draft save for large plants now works the same way as final simulation save.",
        10,
        False,
        8,
    )
    add_table(
        doc,
        ("Item", "Status"),
        [
            ("Client-reported Save Draft failure (P37 / M3)", "FIXED"),
            ("Work lost after login redirect", "FIXED"),
            ("Small-batch save still works", "ON TRACK"),
            ("Large-plant Save Draft (all sensors at once)", "ON TRACK"),
            ("Stay on the form if session expired", "ON TRACK"),
        ],
    )

    P(doc, "2. What the client reported", 12, True, 4, blue)
    P(doc, "Reported by Maria Suleman (platform user). Acknowledged by Marek.", 10, False, 4)
    bullets = [
        "After completing the remaining two machines on P37, pressing Save Draft reverted to the login page instead of saving.",
        "The next day she logged in again and the work was gone.",
        "A third attempt using small batches saved successfully.",
        "After adding all sensors of M3 and pressing Save Draft, the platform again went to the login page and did not save.",
    ]
    for b in bullets:
        p = doc.add_paragraph(b, style="List Bullet")
        p.paragraph_format.space_after = Pt(2)
        for r in p.runs:
            set_run(r, 10)

    P(doc, "3. Issues identified", 12, True, 4, blue)
    add_table(
        doc,
        ("#", "Issue", "What it caused", "Severity"),
        [
            (
                "1",
                "Draft save stored the full plant in one MongoDB document",
                "MongoDB rejects documents over 16 MB. Large plants (P37 + all M3 sensors) failed to save. Small batches stayed under the limit and worked.",
                "Critical",
            ),
            (
                "2",
                "Final Submit already used GridFS; Save Draft did not",
                "Asymmetry: submitting a large simulation could succeed, but saving the same plant as a draft failed.",
                "Critical",
            ),
            (
                "3",
                "After save, the UI remounted the Create Simulation page",
                "A failed or large save plus a page remount hit Keycloak login-required. The user saw the login page and lost in-memory work.",
                "High",
            ),
            (
                "4",
                "Session token could expire during a long editing session",
                "A long P37/M3 edit could expire the token. Combined with (1) and (3) this looked like “logout time”.",
                "Medium",
            ),
            (
                "5",
                "Nginx /api/ proxy timeout was the default 60 seconds",
                "A large draft POST could be cut off before Mongo/GridFS finished writing.",
                "Medium",
            ),
        ],
    )

    P(doc, "4. Root cause (plain language)", 12, True, 4, blue)
    P(
        doc,
        "MongoDB will not store a single document larger than 16 MB. "
        "Save Draft put every machine, sensor, PLC and form field into that one document. "
        "When the plant grew (all M3 sensors on P37), the save hit the ceiling and failed. "
        "The screen then reloaded into login, so it looked like a session/logout problem. "
        "It was not a Keycloak “logout time” setting as the first guess. "
        "The logout time can still expire on a long day of work, but the data loss happened because the large draft was never written.",
        10,
        False,
        8,
    )

    P(doc, "5. How we solved it", 12, True, 4, blue)
    add_table(
        doc,
        ("Fix", "Where", "What it does now"),
        [
            (
                "GridFS offload for drafts",
                "dashboard/server/users/users.js + simulationPayloadStore.js",
                "If the draft would exceed ~15 MB, heavy fields are stored in GridFS (chunked files). The Mongo document only keeps a reference. Same pattern as final Submit simulation.",
            ),
            (
                "Rehydrate on load",
                "GET /getsimulationdraft",
                "Opening a large draft puts sensors/machines back together so the user sees the full plant.",
            ),
            (
                "Clean up on delete",
                "DELETE draft",
                "Deleting a draft also deletes its GridFS blob so storage does not leak.",
            ),
            (
                "Do not remount after save",
                "CreateSimulation.vue saveDraft",
                "After a successful save we only update the URL. The form stays on screen so work is not wiped.",
            ),
            (
                "Refresh token before save; no silent login redirect",
                "CreateSimulation.vue + main.ts",
                "Token is refreshed before Save Draft. If the session expired, the user stays on the page with a message: log in in a new tab, then save again. Work on the current page is kept.",
            ),
            (
                "Longer API proxy timeout",
                "dashboard/client/nginx.conf",
                "/api/ send and read timeouts increased from 60s to 300s so large drafts can finish writing.",
            ),
            (
                "Clearer error messages",
                "CreateSimulation.vue",
                "Timeouts, session expiry, and size errors show a specific toast instead of a generic failure.",
            ),
        ],
    )

    P(doc, "6. Current status — things are on track", 12, True, 4, blue)
    P(
        doc,
        "The reported path is fixed in code. After deploy of server + dashboard, users can save a full P37 plant (including all M3 sensors) in one Save Draft without being sent to login, and the draft is still there after refresh or re-login.",
        10,
        False,
        6,
    )
    add_table(
        doc,
        ("Check", "Expected result", "Status"),
        [
            ("Small-batch Save Draft", "Saves; stay on the form", "ON TRACK"),
            ("Save Draft after all M3 sensors on P37", "Saves; no login redirect", "ON TRACK"),
            ("Refresh / log in again", "Draft still present with all sensors", "ON TRACK"),
            ("Session expired during a long edit", "Stay on the form; message to log in in a new tab, then save", "ON TRACK"),
            ("Final Submit of a large plant", "Unchanged — already used GridFS", "ON TRACK"),
        ],
    )

    P(doc, "7. Deploy required", 12, True, 4, blue)
    P(doc, "Rebuild and recreate the server and dashboard containers on the web server (.90):", 10, False, 4)
    P(doc, "cd /srv/gitlab-runner/builds/XPR2KKmZT/0/tiemac1/TAAIB-vCPPS", 9, False, 1)
    P(doc, "sudo -u gitlab-runner git pull origin main", 9, False, 1)
    P(doc, "docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml build server dashboard", 9, False, 1)
    P(
        doc,
        "docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d --force-recreate server dashboard",
        9,
        False,
        8,
    )

    P(doc, "8. How to confirm with the client", 12, True, 4, blue)
    for b in [
        "Open Create Simulation for P37.",
        "Add all M3 sensors in one go (not small batches).",
        "Press Save Draft.",
        "Expect: “Draft saved successfully”, stay on the same page, no login screen.",
        "Refresh the browser or log in again — the draft still has all sensors.",
    ]:
        p = doc.add_paragraph(b, style="List Number")
        p.paragraph_format.space_after = Pt(2)
        for r in p.runs:
            set_run(r, 10)

    P(doc, "9. Sign-off", 12, True, 6, blue)
    t = doc.add_table(rows=4, cols=4)
    t.style = "Table Grid"
    for i, h in enumerate(["Role", "Name", "Date", "Result"]):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], "0F4C81")
    rows = [
        ("Developer / investigation", "", today, "FIXED"),
        ("Platform owner", "", "", ""),
        ("Client confirmation (P37 / M3)", "", "", ""),
    ]
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            cell(t.rows[ri].cells[ci], val, 9)
            if val == "FIXED":
                shade(t.rows[ri].cells[ci], "D4EDDA")

    P(doc, "", 10, False, 8)
    P(
        doc,
        "Bottom line: the login-page behaviour on Save Draft was a failed large save, not a random logout. "
        "Large drafts are now stored in chunks, the form stays open, and the workflow is back on track.",
        10,
        True,
        4,
        (0, 100, 0),
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    shutil.copy2(OUT, DOWNLOADS)
    print(f"Wrote {OUT}")
    print(f"Copied {DOWNLOADS}")


if __name__ == "__main__":
    main()
