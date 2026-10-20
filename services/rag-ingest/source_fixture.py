"""
Fixture source (api.md §4): PDFs in a folder plus a manifest.json that names each file's
BaSyx slot. Used in tests and until the vcpps-api key arrives (Q-05).

    {
      "tenant_id": "tenant-A",
      "vcpps_id": "vcpps-line-01",
      "aas_shell_id": "https://tiemaccorporation.com/ids/AAS/SimulationAAS_tenant-A_line_01",
      "site_id": null,
      "plant_id": null,
      "documents": [
        {
          "file": "fx200-manual.pdf",
          "submodel_kind": "machinery",
          "submodel_id": "https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_tenant-A_line_01",
          "id_short": "OperatingManual",
          "doc_type": "OperatingManual",
          "sku_id": null,
          "meta": {"doc_title": "Filler FX-200 Operating Manual", "doc_version": "4.0",
                   "effective_date": "2026-01-15", "vendor": "Acme", "description": null,
                   "tags": ["filler"], "uploaded_by": "test@example.com"}
        }
      ]
    }
"""

from __future__ import annotations

import json
import mimetypes
from pathlib import Path
from typing import List

from config import ConfigError
from models import SourceDocument

MANIFEST_NAME = "manifest.json"
SUBMODEL_KINDS = {"machinery", "process_area", "maintenance", "bom"}
REQUIRED_FIELDS = ("file", "submodel_kind", "submodel_id", "id_short", "doc_type")
META_FIELDS = ("doc_title", "doc_version", "effective_date", "vendor", "description", "tags", "uploaded_by")


class ScopeError(Exception):
    """The source belongs to another tenant or vCPPS. The CLI exits with code 3."""


def load_fixture(folder: Path, tenant_id: str, vcpps_id: str) -> List[SourceDocument]:
    folder = Path(folder).resolve()
    manifest_path = folder / MANIFEST_NAME
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ConfigError(f"cannot read {manifest_path}: {exc}") from exc

    if manifest.get("tenant_id") != tenant_id or manifest.get("vcpps_id") != vcpps_id:
        raise ScopeError(
            f"{manifest_path} is for tenant {manifest.get('tenant_id')!r}, vCPPS {manifest.get('vcpps_id')!r}; "
            f"expected tenant {tenant_id!r}, vCPPS {vcpps_id!r}"
        )
    aas_shell_id = manifest.get("aas_shell_id")
    if not aas_shell_id:
        raise ConfigError(f"{manifest_path} has no aas_shell_id")

    documents: List[SourceDocument] = []
    slots = set()
    for number, entry in enumerate(manifest.get("documents") or [], start=1):
        missing = [name for name in REQUIRED_FIELDS if not entry.get(name)]
        if missing:
            raise ConfigError(f"manifest document {number} has no {', '.join(missing)}")
        if entry["submodel_kind"] not in SUBMODEL_KINDS:
            raise ConfigError(f"manifest document {number}: unknown submodel_kind {entry['submodel_kind']!r}")
        path = (folder / entry["file"]).resolve()
        if folder not in path.parents:
            raise ConfigError(f"manifest document {number}: {entry['file']} is outside {folder}")
        slot = (entry["submodel_id"], entry["id_short"])
        if slot in slots:
            raise ConfigError(f"manifest document {number}: a second file for slot {entry['id_short']} in {entry['submodel_id']}")
        slots.add(slot)
        try:
            data = path.read_bytes()
        except OSError as exc:
            raise ConfigError(f"manifest document {number}: cannot read {path}: {exc}") from exc

        meta = entry.get("meta") or {}
        documents.append(SourceDocument(
            tenant_id=tenant_id,
            vcpps_id=vcpps_id,
            aas_shell_id=aas_shell_id,
            submodel_id=entry["submodel_id"],
            submodel_kind=entry["submodel_kind"],
            id_short=entry["id_short"],
            doc_type=entry["doc_type"],
            filename=path.name,
            mime_type=entry.get("mime_type") or mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            data=data,
            sku_id=entry.get("sku_id"),
            site_id=manifest.get("site_id"),
            plant_id=manifest.get("plant_id"),
            basyx_meta={name: (list(meta.get(name) or []) if name == "tags" else meta.get(name)) for name in META_FIELDS},
        ))
    return documents
