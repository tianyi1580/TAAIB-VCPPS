"""
Write a sample fixture folder for the local RAG stack, until the team's test data (C-02) exists.

    python services/rag-ingest/tests/make_local_fixtures.py [target]

The target defaults to services/rag-ingest/.local-fixtures. It gets tenant-A/line-01 with two
text PDFs (an operating manual and an SOP) and a manifest, plus scan.pdf, an image-only page
that is not in the manifest; add it to see a `failed / PARSE_EMPTY` document.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tests.pdfgen import image_pdf, text_pdf  # noqa: E402

SHELL = "https://tiemaccorporation.com/ids/AAS/SimulationAAS_tenant-A_line_01"
HANDOVER = "https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_tenant-A_line_01"

START_UP = (
    "The filler must only be started by trained operators. Before start-up, verify that all guard "
    "interlocks are closed and that the CIP valve is in the RUN position. Check the product level in "
    "the buffer tank and confirm that the capping head is free of debris."
)
MAINTENANCE = (
    "Inspect the capping head seals every 500 operating hours. Replace a seal when its surface shows "
    "cracks or when the torque check fails. Lubricate the star wheel bearings with food-grade grease "
    "and record the work order number in the maintenance log."
)
CHANGEOVER = (
    "A changeover to another SKU family starts with an empty line. Remove the format parts, clean the "
    "contact surfaces and fit the parts listed for the new SKU. Run ten test containers and check the "
    "fill level before releasing the line to production."
)


def manual_pdf(edition: str = "4.0") -> bytes:
    return text_pdf([
        [(20, f"Filler FX-200 Operating Manual, edition {edition}"), (14, "1 Safety"), (10, START_UP),
         (14, "2 Start-up"), (10, START_UP)],
        [(14, "3 Maintenance"), (10, MAINTENANCE), (10, MAINTENANCE)],
    ])


def sop_pdf() -> bytes:
    return text_pdf([[(16, "Changeover SOP"), (10, CHANGEOVER), (10, CHANGEOVER)]])


def write(target: Path) -> Path:
    folder = target / "tenant-A" / "line-01"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "fx200-manual.pdf").write_bytes(manual_pdf())
    (folder / "changeover-sop.pdf").write_bytes(sop_pdf())
    (folder / "scan.pdf").write_bytes(image_pdf())
    manifest = {
        "tenant_id": "tenant-A",
        "vcpps_id": "vcpps-line-01",
        "aas_shell_id": SHELL,
        "documents": [
            {"file": "fx200-manual.pdf", "submodel_kind": "machinery", "submodel_id": HANDOVER,
             "id_short": "OperatingManual", "doc_type": "OperatingManual",
             "meta": {"doc_title": "Filler FX-200 Operating Manual", "doc_version": "4.0", "vendor": "Acme"}},
            {"file": "changeover-sop.pdf", "submodel_kind": "machinery", "submodel_id": HANDOVER,
             "id_short": "SOP", "doc_type": "SOP", "meta": {"doc_title": "Changeover SOP", "doc_version": "2"}},
        ],
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return folder


if __name__ == "__main__":
    default = Path(__file__).resolve().parents[1] / ".local-fixtures"
    print(write(Path(sys.argv[1]) if len(sys.argv) > 1 else default))
