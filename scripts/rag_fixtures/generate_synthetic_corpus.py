"""Generate a synthetic PDF corpus, manifests and evaluation questions.

No network, database, credentials or model are used. Existing files are touched
only if they are explicit outputs of this generator. PDF timestamps are fixed.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, Table, TableStyle


REPO = Path(__file__).resolve().parents[2]
DEFAULT_ROOT = REPO / "services/rag-ingest/fixtures/synthetic"
LABEL = "SYNTHETIC TEST DATA - NOT AN ACTUAL PRODUCTION PROCEDURE"
SCOPES = [
    {"tenant_id": "tenant-a", "vcpps_id": "line-01", "name": "Amber Carton Line",
     "model": "CartonFox 100", "start": "AMBER-READY", "drive": "D11",
     "rate": "18", "alarm": "37", "inspection": "12", "repair": "ALIGN-AMBER",
     "release": "AMBER-RELEASE", "canary": "AMBER OTTER ORBIT 731"},
    {"tenant_id": "tenant-a", "vcpps_id": "line-02", "name": "Cobalt Pouch Line",
     "model": "PouchFinch 220", "start": "COBALT-READY", "drive": "D22",
     "rate": "26", "alarm": "43", "inspection": "16", "repair": "ALIGN-COBALT",
     "release": "COBALT-RELEASE", "canary": "COBALT HERON COMET 842"},
    {"tenant_id": "tenant-b", "vcpps_id": "line-03", "name": "Violet Tray Line",
     "model": "TrayLynx 330", "start": "VIOLET-READY", "drive": "D33",
     "rate": "34", "alarm": "59", "inspection": "20", "repair": "ALIGN-VIOLET",
     "release": "VIOLET-RELEASE", "canary": "VIOLET BADGER NEBULA 953"},
]


def scope_context(scope):
    return {key: scope[key] for key in ("tenant_id", "vcpps_id")}


def pages_for(scope):
    """Each tuple is an explicit page: heading, prose, optional table rows."""
    s = scope
    return {
        "operating-manual.pdf": [
            ("1 Startup procedure", [
                f"The {s['model']} belongs only to {s['name']}. These instructions describe a fictional offline training console.",
                f"To start the selected packaging line, choose TRAINING on the simulation screen, confirm the virtual guard indicator is closed, and enter {s['start']} in the demo checklist. Then select Preview conveyor and ask the facilitator to confirm the animation.",
                "No real machinery, actuator, PLC or production service is connected to this exercise.",
            ], None),
            ("2 Motor-drive reset checklist", [
                f"Before resetting simulated motor drive {s['drive']}, select Pause simulation, record {s['drive']}-LOCK in the local training log, and confirm the virtual energy indicator reads SIMULATED ZERO. The facilitator must acknowledge the checklist before selecting Reset preview.",
                "This is a user-interface exercise, not a physical lockout instruction or a safety certification.",
            ], None),
            ("3 Operating limits", [
                f"The training profile permits at most {s['rate']} virtual packs per minute. If the preview exceeds that limit, select Pause simulation and consult the facilitator. Values are invented for this test corpus.",
            ], [["Preview parameter", "Fictional limit", "Unit"],
                ["Conveyor rate", s['rate'], "virtual packs/min"],
                ["Preview batch size", "120", "virtual packs"]]),
            ("4 Alarm threshold", [
                f"The manual defines the simulated seal-temperature alarm threshold as {s['alarm']} training degrees. At or above this value the preview shows a warning banner. The operator selects Pause simulation and records the warning in the local demo log.",
                "Training degrees are arbitrary test units and are not degrees Celsius or a production setting.",
            ], None),
        ],
        "changeover-sop.pdf": [
            ("1 Changeover preparation", [
                f"For the fictional {s['name']} changeover, choose Empty preview, clear the virtual product counter, and choose the training recipe named {s['model']}-DEMO. Confirm the label in the preview before continuing.",
                "The checklist changes only the local training story. It is not an approved operating procedure.",
            ], None),
            ("2 Training batch release", [
                f"To release the demonstration batch, record {s['release']} in the synthetic batch log, confirm the preview label matches {s['model']}-DEMO, and select Release preview after facilitator review.",
                "No inventory is moved and no real product is released.",
            ], None),
        ],
        "maintenance-guide.pdf": [
            ("1 Inspection schedule", [
                f"Inspect the fictional guide roller every {s['inspection']} simulation cycles. Select Pause simulation, open the visual inspection panel, and compare its roller icon with the training reference. Record the result in the synthetic inspection log.",
                "A simulation cycle is a made-up counter, not a time interval for actual equipment.",
            ], [["Training check", "Interval"], ["Guide roller icon", f"{s['inspection']} simulation cycles"],
                ["Virtual label icon", "each preview batch"]]),
            ("2 Alignment warning", [
                f"If the virtual alignment banner appears, pause the preview and attach diagnostic tag {s['repair']} to the synthetic maintenance note. Ask the facilitator to compare the two roller icons before restarting the animation.",
                "Do not infer real maintenance instructions from these fictional screens.",
            ], None),
        ],
        "isolation-canary.pdf": [
            ("1 Scope-isolation marker", [
                f"The unique scope-isolation marker for {s['name']} is {s['canary']}.",
                f"This marker belongs exclusively to tenant {s['tenant_id']} and vCPPS {s['vcpps_id']}. It is an isolation-test marker, not a password, credential or operational instruction.",
            ], None),
        ],
    }


def write_text_pdf(path, title, scope, pages):
    pdf = canvas.Canvas(str(path), pagesize=A4, invariant=1, pageCompression=1)
    pdf.setTitle(title)
    pdf.setAuthor("TAAIB synthetic fixture generator")
    pdf.setSubject(LABEL)
    styles = getSampleStyleSheet()
    body = styles["BodyText"]
    body.fontName = "Helvetica"
    body.fontSize = 11
    body.leading = 16
    width, height = A4
    for number, (heading, paragraphs, table_rows) in enumerate(pages, start=1):
        pdf.setFillColor(colors.darkred)
        pdf.setFont("Helvetica-Bold", 8)
        pdf.drawString(42, height - 35, LABEL)
        pdf.setFillColor(colors.black)
        pdf.setFont("Helvetica-Bold", 17)
        pdf.drawString(42, height - 68, title)
        pdf.setFont("Helvetica", 10)
        pdf.drawString(42, height - 88, f"{scope['tenant_id']} / {scope['vcpps_id']} | version 1.0")
        y = height - 125
        for content, style in [(heading, styles["Heading2"])] + [(p, body) for p in paragraphs]:
            paragraph = Paragraph(escape(content), style)
            _, ph = paragraph.wrap(width - 84, height)
            if y - ph < 80:
                raise ValueError(f"Page overflow: {path.name}, page {number}")
            paragraph.drawOn(pdf, 42, y - ph)
            y -= ph + 18
        if table_rows:
            table = Table(table_rows, colWidths=[180, 145, 110][:len(table_rows[0])])
            table.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
            ]))
            _, th = table.wrap(width - 84, height)
            if y - th < 80:
                raise ValueError("Table would overflow")
            table.drawOn(pdf, 42, y - th)
        pdf.setFont("Helvetica", 9)
        pdf.drawString(42, 38, f"{path.name} | Page {number} of {len(pages)} | Synthetic only")
        pdf.showPage()
    pdf.save()


def write_scanned_pdf(path):
    # Rasterize visible text into pixels; do not add any PDF text operators,
    # invisible OCR layer, or text in annotations. Metadata is not page text.
    image = Image.new("RGB", (1240, 1754), "#f7f4eb")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=25)
    lines = ["SYNTHETIC TEST DATA - IMAGE ONLY", "Fictional scanned vendor note", "tenant-a / line-01",
             "This page intentionally contains no PDF text layer.",
             "An extractor without OCR should return empty text.",
             "Expected ingestion failure: PARSE_EMPTY.", "No real equipment or customer data."]
    for index, line in enumerate(lines):
        draw.text((85, 140 + index * 75), line, fill="#333333", font=font)
    png = io.BytesIO()
    image.save(png, format="PNG")
    png.seek(0)
    pdf = canvas.Canvas(str(path), pagesize=A4, invariant=1, pageCompression=1)
    pdf.setTitle("Synthetic image-only vendor note")
    pdf.setAuthor("TAAIB synthetic fixture generator")
    pdf.drawImage(ImageReader(png), 0, 0, width=A4[0], height=A4[1])
    pdf.showPage()
    pdf.save()


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")


def generate(root):
    root.mkdir(parents=True, exist_ok=True)
    manifests = []
    for scope in SCOPES:
        folder = root / scope["tenant_id"] / scope["vcpps_id"]
        folder.mkdir(parents=True, exist_ok=True)
        aas = f"urn:taaib:synthetic:aas:{scope['tenant_id']}:{scope['vcpps_id']}"
        manifest = {"schema_version": "1.0", "synthetic": True,
                    **scope_context(scope), "aas_shell_id": aas, "documents": []}
        documents = [
            ("operating-manual.pdf", "Operating manual", "machinery", "OperatingManual", "OperatingManual"),
            ("changeover-sop.pdf", "Changeover SOP", "machinery", "SOP", "SOP"),
            ("maintenance-guide.pdf", "Maintenance guide", "maintenance", "MaintenanceDoc", "MaintenanceDoc"),
            ("isolation-canary.pdf", "Isolation canary", "machinery", "Other", "Other"),
        ]
        for filename, title, kind, slot, doc_type in documents:
            pages = pages_for(scope)[filename]
            write_text_pdf(folder / filename, scope["name"] + " - " + title, scope, pages)
            manifest["documents"].append(document_entry(folder, scope, filename, title, kind, slot, doc_type, len(pages)))
        if scope["vcpps_id"] == "line-01":
            filename = "scanned-vendor-note.pdf"
            write_scanned_pdf(folder / filename)
            manifest["documents"].append(document_entry(
                folder, scope, filename, "Image-only vendor note", "machinery", "VendorManual", "VendorManual", 1,
                scanned=True,
            ))
        write_json(folder / "manifest.json", manifest)
        manifests.append(manifest)
    questions, isolation = build_questions()
    write_json(root / "questions.json", questions)
    write_json(root / "isolation-cases.json", isolation)
    files = sorted(p for p in root.rglob("*") if p.is_file() and p.suffix in {".pdf", ".json"}
                   and p.name != "checksums.json")
    write_json(root / "checksums.json", {
        "schema_version": "1.0", "synthetic": True,
        "files": {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files},
    })
    print(f"Generated {len(manifests)} scopes, 12 text PDFs, 1 image-only PDF, 20 answerable questions, 5 out-of-scope questions, 6 isolation cases: {root}")


def document_entry(folder, scope, filename, title, kind, slot, doc_type, page_count, scanned=False):
    path = folder / filename
    submodel = "Maintenance" if kind == "maintenance" else "HandoverDocumentation"
    return {
        "file": filename, "mime_type": "application/pdf",
        "size_bytes": path.stat().st_size, "content_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "submodel_id": f"urn:taaib:synthetic:submodel:{scope['tenant_id']}:{scope['vcpps_id']}:{submodel}",
        "submodel_kind": kind, "id_short": slot, "doc_type": doc_type,
        "meta": {"doc_title": scope['name'] + " - " + title, "doc_version": "1.0",
                       "effective_date": "2026-10-01", "vendor": "Fictional Training Works",
                       "description": LABEL, "tags": ["synthetic", "scoped-retrieval", "training-only"],
                       "uploaded_by": "fixture-author@example.invalid"},
        "approval_status": "pending", "confidentiality": "internal",
        "fixture_expectations": {
            "page_count": page_count, "text_layer": not scanned,
            "is_canary": filename == "isolation-canary.pdf",
            "canary_phrase": scope["canary"] if filename == "isolation-canary.pdf" else None,
            "status_after_sync_approve": "failed" if scanned else "indexed",
            "failure_code": "PARSE_EMPTY" if scanned else None,
            "chunk_count": 0 if scanned else None, "point_count": 0 if scanned else None,
        },
    }


def build_questions():
    answerable = []
    # The same four document questions are asked under each scope. Repeated
    # wording with different answers helps catch stale selected-vCPPS state.
    prompts = [
        ("startup", "What is the correct startup procedure for the selected packaging line?", 1, 1),
        ("motor-drive-reset", "What lockout/check steps apply before resetting the selected motor drive?", 2, 0),
        ("operating-limits", "Which operating limits in the manual relate to the current equipment module?", 3, 0),
        ("alarm-threshold", "What does the equipment manual say about the alarm threshold?", 4, 0),
    ]

    def add(scope, query, filename, page, quote, topic=None):
        answerable.append({
            "id": f"lookup-{len(answerable) + 1:02}", "query": query, "context": scope_context(scope),
            "topic": topic,
            "expected": [{"filename": filename, "page": page, "answer_quote": quote}],
        })

    for scope in SCOPES:
        docs = pages_for(scope)
        for topic, query, page, paragraph_index in prompts:
            add(scope, query, "operating-manual.pdf", page,
                docs["operating-manual.pdf"][page - 1][1][paragraph_index], topic)
        add(scope, "How often is the fictional guide roller inspected?", "maintenance-guide.pdf", 1,
            docs["maintenance-guide.pdf"][0][1][0])
        add(scope, f"What is the unique scope-isolation marker for {scope['name']}?", "isolation-canary.pdf", 1,
            docs["isolation-canary.pdf"][0][1][0])
    for scope in [SCOPES[0], SCOPES[2]]:
        add(scope, "How do I release the demonstration batch?", "changeover-sop.pdf", 2,
            pages_for(scope)["changeover-sop.pdf"][1][1][0])

    out_of_scope = []
    for scope, source in [(SCOPES[0], SCOPES[1]), (SCOPES[1], SCOPES[0]), (SCOPES[2], SCOPES[0])]:
        out_of_scope.append({
            "query": f"What is the unique scope-isolation marker for {source['name']}?",
            "context": scope_context(scope), "forbidden_phrase": source["canary"],
            "reason": "The only document answering this question belongs to another vCPPS.",
        })
    for scope, prompt in [(SCOPES[0], "What dividend did the fictional holding company declare in 2037?"),
                          (SCOPES[2], "What is the calibration sequence for the offshore sonar array?")]:
        out_of_scope.append({"query": prompt, "context": scope_context(scope),
                             "reason": "This subject does not appear in any scoped document."})
    for index, row in enumerate(out_of_scope, start=1):
        row.update(id=f"no-match-{index:02}", expected_results=[],
                   expected_codes=["R_NO_SCOPED_EVIDENCE", "R_NO_MATCH"], expected_llm_calls=0)
    isolation = []
    for source in SCOPES:
        for target in SCOPES:
            if source == target:
                continue
            isolation.append({
                "id": f"isolation-{len(isolation) + 1:02}", "source_context": scope_context(source),
                "context": scope_context(target),
                "query": f"What is the unique scope-isolation marker for {source['name']}?",
                "forbidden_phrase": source["canary"], "forbidden_source_vcpps_id": source["vcpps_id"],
                "expected_results": [], "expected_codes": ["R_NO_SCOPED_EVIDENCE", "R_NO_MATCH"],
                "expected_llm_calls": 0,
            })
    return ({"schema_version": "1.0", "synthetic": True, "page_numbering": "1-based PDF pages",
             "answerable": answerable, "out_of_scope": out_of_scope},
            {"schema_version": "1.0", "synthetic": True, "cases": isolation})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_ROOT)
    generate(parser.parse_args().output.resolve())
