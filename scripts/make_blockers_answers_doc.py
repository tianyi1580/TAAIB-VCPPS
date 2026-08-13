# -*- coding: utf-8 -*-
"""Recommended answers for TIEMAC Blockers — BLOCKING BEFORE IMPLEMENTATION (1.1–1.11)."""
from pathlib import Path
import shutil
from datetime import date

from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

OUT = Path(__file__).resolve().parents[1] / "docs" / "TAAIB_vCPPS_Blockers_Recommended_Answers.docx"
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
    p.paragraph_format.line_spacing = 1.12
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


def add_table(doc, headers, rows):
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    for i, h in enumerate(headers):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], "0F4C81")
    for ri, row in enumerate(rows, 1):
        for ci, val in enumerate(row):
            cell(t.rows[ri].cells[ci], val, 8.5 if ci else 9, ci == 0)
            if ri % 2 == 0:
                shade(t.rows[ri].cells[ci], "F5F7FA")
    doc.add_paragraph().paragraph_format.space_after = Pt(6)


def main():
    doc = Document()
    for s in doc.sections:
        s.top_margin = Cm(1.5)
        s.bottom_margin = Cm(1.5)
        s.left_margin = Cm(1.5)
        s.right_margin = Cm(1.5)

    blue = (15, 76, 129)
    today = date.today().strftime("%d %B %Y")

    P(doc, "TAAIB – vCPPS / Intelligence Layer", 16, True, 2, blue)
    P(doc, "Recommended answers — BLOCKING BEFORE IMPLEMENTATION (1.1–1.11)", 13, True, 2)
    P(doc, f"Date: {today}  |  Source: current TAAIB-vCPPS platform (not isolated Intelligence checkout only)", 9, False, 4, (80, 80, 80))
    P(
        doc,
        "These are recommended CTO decisions grounded in what the live platform already does "
        "(Keycloak, Mongo Vcpps, BaSyx, vcpps-api document upload, ws-a/b/c/d). "
        "They are not yet signed; they are the answers we should take into the CTO discussion.",
        10,
        False,
        8,
    )

    P(doc, "1.1 Canonical identity and selected-vCPPS context", 12, True, 4, blue)
    P(doc, "Question: What is the identifier contract? Is plantId ever equivalent to vcppsId?", 10, True, 3)
    P(doc, "Recommended decision: Documented hierarchical identity. plantId is NOT a separate entity — it is a UI display alias of vcppsId today and must not be treated as a second source of truth.", 10, False, 4)
    add_table(doc, ("ID", "Meaning in TAAIB-vCPPS", "Canonical?"), [
        ("tenantId / companyID", "Mongo Companies._id. Subscription tenant. Keycloak user belongs to a company.", "Yes"),
        ("site", "Not a first-class ID. Location is a display label only (e.g. Atlanta).", "No — do not invent yet"),
        ("vcppsId", "Mongo Vcpps.payload.vcppsId. The selected digital twin / simulation instance. Spine for hierarchy, KPI, documents, AI.", "Yes — selected context"),
        ("plantId / plant_id", "UI label for the same vCPPS (displayPlantLabel). ws-d used plant_id as a fallback.", "Alias of vcppsId — temporary, retire as a distinct field"),
        ("simulationSMID", "BaSyx AAS shell ID for that simulation. Stored on SimulationHistory and Vcpps.payload.simulationSMID.", "Yes — AAS shell"),
        ("processAreaSMID / machinarySMID / plcSMID / sensorSMID / actuatorSMID", "Child AAS submodels/elements for P-areas, machines, PLCs, sensors, actuators.", "Yes — scoped under the shell"),
        ("asset_ids", "Telemetry/RAG assets = machine / sensor / actuator short IDs (e.g. P1M1, P1M1S1) plus BaSyx File elements.", "Yes — always under selected vcppsId"),
    ])
    P(doc, "Composite context the platform should issue after login + vCPPS selection: { tenantId, companyID, vcppsId, simulationSMID, userId, roles }. Cache keys, RAG filters, and auth checks must use tenantId + vcppsId, never plant_id alone.", 10, False, 8)

    P(doc, "1.2 Authoritative AAS/BaSyx environment and vCPPS-to-shell mapping", 12, True, 4, blue)
    P(doc, "Question: Which AAS source is authoritative, and where is vcppsId → aasShellId stored?", 10, True, 3)
    P(doc, "Recommended decision: Mapping is owned by the TIEMAC platform API / Mongo — not by a new Intelligence-Layer registry.", 10, False, 4)
    P(doc, "Authoritative environment: production BaSyx at https://basyx.tiemac.com (repo BASYX_BASE_URL).", 10, False, 3)
    P(doc, "Canonical mapping: Vcpps.payload.vcppsId → Vcpps.payload.simulationSMID (AAS shell). SimulationHistory holds the same simulationSMID plus child SMIDs. Intelligence Layer must resolve selected vcppsId through vcpps-api / Mongo, then call BaSyx. Do not list /api/shells unscoped.", 10, False, 8)

    P(doc, "1.3 Meaning of module and submodule in the current AAS model", 12, True, 4, blue)
    P(doc, "Question: Which AAS constructs are “module” and “submodule”?", 10, True, 3)
    P(doc, "Recommended decision: Adopt the existing platform convention — do not invent a new AAS profile.", 10, False, 4)
    add_table(doc, ("Project term", "AAS / UI construct", "Example"), [
        ("Module", "Process Area — Process Area submodel / P{n} (processAreaSMID)", "P37"),
        ("Submodule", "Machine under that process area — Machinery submodel element P{n}M{m}", "M3 on P37"),
        ("Asset (telemetry)", "Sensor / actuator child IDs", "P37M3S1"),
        ("Document attachment point", "File submodel element on machinery OR process-area submodel (vcpps-api target=machinery|process-area)", "OperatingManual File + _Meta"),
    ])
    P(doc, "v1 UI that renders “submodels as machines” is a display adaptation. RAG metadata must store processAreaId + machineId + vcppsId, not a generic “module string”.", 10, False, 8)

    P(doc, "1.4 Plant Hierarchy source policy", 12, True, 4, blue)
    P(doc, "Question: AAS-only, or telemetry fallback/augmentation?", 10, True, 3)
    P(doc, "Recommended decision: AAS is authoritative for structure. Telemetry may enrich status only, and must be labeled. Do not let Influx topology replace AAS hierarchy in production.", 10, False, 4)
    P(doc, "Policy: (1) Selected vCPPS → Mongo Vcpps → simulationSMID → BaSyx traversal = Plant Hierarchy. (2) Influx/live tags may colour nodes (running / fault) but must not add or remove nodes. (3) Telemetry-only tree is allowed in local/demo with an explicit “estimated / demo” badge — never silently in production.", 10, False, 8)

    P(doc, "1.5 Authoritative MongoDB throughput contract", 12, True, 4, blue)
    P(doc, "Question: What does “MongoDB-sourced throughput” mean?", 10, True, 3)
    P(doc, "Recommended decision: Option (2) — a derived KPI persisted into Mongo. Not a live recalculation from raw production events inside the Intelligence Layer.", 10, False, 4)
    P(doc, "Authoritative for the dashboard/KPI card: the materialized run-output / simulation KPI already written to Mongo (SimulationHistory.throughput and Intelligence run-output collection). Calculation remains owned by Spark/Influx pipelines; they persist the result. Intelligence Layer READs that document for selected vcppsId + time window (value, unit, window start/end, source collection + document id). It must not invent a third calculator.", 10, False, 8)

    P(doc, "1.6 Throughput fallback policy", 12, True, 4, blue)
    P(doc, "Question: May Influx/Spark proxy remain when Mongo KPI is absent?", 10, True, 3)
    P(doc, "Recommended decision: Fallback only with explicit non-authoritative labeling. Never silent.", 10, False, 4)
    P(doc, "Production: show Mongo KPI if present. If absent, show a clearly labeled “Estimated from live telemetry” value OR “No throughput data” — product choice, but it must never look like the official KPI. Local/demo: proxy allowed with a Demo/Estimated badge. The authoritative field in the API must include source: mongo | influx_estimate | none.", 10, False, 8)

    P(doc, "1.7 Document ownership, upload, storage, and registration", 12, True, 4, blue)
    P(doc, "Question: Where are AAS documents uploaded, and who owns registration?", 10, True, 3)
    P(doc, "Recommended decision: Event-driven handoff. Platform owns binaries and registration; Intelligence Layer owns derived chunks/indexes.", 10, False, 4)
    P(doc, "Already in this repo: POST /vcpps/{vcppsId}/documents/upload (vcpps-api) stores the file as a BaSyx File submodel-element attachment (machinery or process-area) plus a _Meta element (title, version, dates, vendor, tags, uploadedBy). One slot per docType (overwrite, no version history today). Intelligence Layer must consume those File + Meta elements (or a future registry event), not add a second upload UI. Chunks/embeddings live in the vector store keyed by tenantId + vcppsId + processAreaId + machineId + docType.", 10, False, 8)

    P(doc, "1.8 Production RAG and GenAI service ownership", 12, True, 4, blue)
    P(doc, "Question: Is ws-d the retriever? Does ws-b stay the façade and ws-c generation? Who enforces grounding?", 10, True, 3)
    P(doc, "Recommended decision: Keep the documented topology. Do not collapse services.", 10, False, 4)
    add_table(doc, ("Service", "Owns"), [
        ("Gateway (nginx /intelligence)", "JWT validation, path routing, inject trusted identity headers"),
        ("ws-a", "Descriptive / context APIs (hierarchy, KPI, session) under /api/*"),
        ("ws-b", "Public RAG façade under /rag/*. Calls ws-d. Returns the operator-facing RAG contract."),
        ("ws-d", "Production retriever + grounding enforcement (Director → Helpers → Enforcement). Internal only."),
        ("ws-c", "Agentic / LLM generation under /agentic/*. Must consume ws-d evidence packets; must not retrieve ad-hoc from Mongo/PDFs."),
        ("Main dashboard backend", "Must not remain a second RAG/LLM path in production. Disable legacy in-process adapter when platform mode is on."),
    ])
    P(doc, "Final grounding/enforcement owner: ws-d Enforcement module. ws-b must not return an answer ws-d has not approved. ws-c generation is blocked if evidence set is empty (see 2.3 later).", 10, False, 8)

    P(doc, "1.9 Vector database and embedding model", 12, True, 4, blue)
    P(doc, "Question: Which vector DB and embedding model?", 10, True, 3)
    P(doc, "Recommended decision: Self-hosted embedding all-MiniLM-L6-v2 (already in ws-d config, 384 dimensions). Vector index: MongoDB Atlas Vector Search if Atlas is available; otherwise a dedicated Chroma/Qdrant sidecar with mandatory tenantId + vcppsId filters. Do not start with a cloud embedding API (data residency).", 10, False, 4)
    P(doc, "Isolation: every vector row must include tenantId, vcppsId, processAreaId, machineId, docId, version, approvalState. Re-embed on document overwrite (current upload already overwrites the File slot). Regional: same region as Mongo/BaSyx (.90 / existing TIEMAC hosting).", 10, False, 8)

    P(doc, "1.10 Canonical document metadata, governance, and citation contract", 12, True, 4, blue)
    P(doc, "Question: Which approval/version fields and citation granularity?", 10, True, 3)
    P(doc, "Recommended decision: Page + bounding box + downloadable BaSyx/platform link. Search only the current approved version until version history exists.", 10, False, 4)
    add_table(doc, ("Field", "Mandatory?", "Notes"), [
        ("tenantId, vcppsId, simulationSMID", "Yes", "Scope"),
        ("processAreaId, machineId (if machinery target)", "Yes", "Module/submodule"),
        ("docType, docTitle, docVersion, uploadedAt, uploadedBy", "Yes", "Already on File _Meta"),
        ("approvalState", "Yes", "Start with: registered | approved | deprecated. Only approved is searchable in production RAG."),
        ("citation: document + page + bbox", "Yes (handoff)", "Parser/OpenDataLoader must emit page + bbox per chunk"),
        ("citation: AAS File deep link / download URL", "Yes", "Operator can open the source PDF"),
        ("historical versions searchable", "No for v1", "Upload currently overwrites; do not promise history until the platform adds it"),
    ])

    P(doc, "1.11 Production identity and authentication trust contract", 12, True, 4, blue)
    P(doc, "Question: What should gateway/ws-* trust, and who validates tokens?", 10, True, 3)
    P(doc, "Recommended decision: Gateway validates Keycloak JWT and injects trusted headers. Internal services trust those headers only in platform mode. Never trust client-supplied tenant/vcpps.", 10, False, 4)
    P(doc, "Production IdP: Keycloak TAAIBRealm, client taaib-vcpps-public (same as client.tiemac.com). Gateway (intelligence nginx + existing dashboard Bearer) verifies the access token, then sets X-TAAIB-Tenant-Id, X-TAAIB-User-Id, X-TAAIB-Roles, X-TAAIB-Vcpps-Id (selected context). ws-a/b/c/d in platform mode require TRUST_GATEWAY_IDENTITY_HEADERS=true (already in intelligence/.env.platform.example). Service-to-service: ws-b → ws-d on the internal Docker network; do not expose ws-d publicly. HITL/write paths need the same JWT + role (existing platform_admin / tenant_admin).", 10, False, 8)

    P(doc, "Summary for CTO discussion (60 seconds)", 12, True, 4, blue)
    P(
        doc,
        "Use the live platform contract: company = tenant, selected vCPPS is the spine, plantId is only a label for vcppsId, BaSyx on basyx.tiemac.com is the AAS, mapping lives on Mongo Vcpps.simulationSMID, module = process area, submodule = machine, documents already upload into BaSyx via vcpps-api, Intelligence Layer indexes them, ws-b façade / ws-d retrieve+enforce / ws-c generate, MiniLM + Mongo-or-Qdrant vectors, citations page+bbox+file link, Keycloak JWT at the gateway. That unblocks implementation without inventing a parallel identity or document system.",
        10,
        False,
        8,
    )

    P(doc, "Sign-off", 12, True, 4, blue)
    t = doc.add_table(rows=4, cols=3)
    t.style = "Table Grid"
    for i, h in enumerate(["Role", "Name", "Date / decision"]):
        cell(t.rows[0].cells[i], h, 9, True, (255, 255, 255))
        shade(t.rows[0].cells[i], "0F4C81")
    for ri, role in enumerate(["Recommended by (engineering)", "CTO / platform owner", "Intelligence Layer lead"], 1):
        cell(t.rows[ri].cells[0], role, 9)
        cell(t.rows[ri].cells[1], "", 9)
        cell(t.rows[ri].cells[2], today if ri == 1 else "", 9)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    shutil.copy2(OUT, DOWNLOADS)
    print(f"Wrote {OUT}")
    print(f"Copied {DOWNLOADS}")


if __name__ == "__main__":
    main()
