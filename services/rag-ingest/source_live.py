"""Read a complete plant-level vCPPS document listing before changing the index."""
import json
import os
from urllib.error import URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

from config import ConfigError
from models import SourceDocument
from source_fixture import ScopeError


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def load_live(tenant, vcpps, limit):
    base = os.getenv("VCPPS_API_BASE_URL", "").rstrip("/")
    key = os.getenv("VCPPS_API_KEY")
    if not base or not key:
        raise ConfigError("set VCPPS_API_BASE_URL and VCPPS_API_KEY or pass --source")
    root = base + "/vcpps/" + quote(vcpps, safe="") + "/documents"
    opener = build_opener(NoRedirect())

    def read(path, maximum):
        request = Request(root + path, headers={"X-API-Key": key})
        try:
            with opener.open(request, timeout=30) as response:
                data = response.read(maximum + 1)
        except (URLError, OSError) as exc:
            raise ConfigError("vcpps-api request failed; sync stopped before indexing") from exc
        if len(data) > maximum:
            raise ConfigError("vcpps-api response exceeded the configured limit")
        return data

    try:
        listing = json.loads(read("?strict=true", 8 * 1024 * 1024))
        if listing.get("complete") is not True:
            raise ConfigError("source did not confirm a complete listing")
        if listing["tenantId"] != tenant or listing["vcppsId"] != vcpps or not tenant.strip():
            raise ScopeError("listing belongs to a different tenant or vCPPS")
        shell = listing["aasShellId"]
        rows = listing["documents"]
        if not shell or not isinstance(rows, list) or listing["count"] != len(rows):
            raise ConfigError("invalid document listing")
        sources = []
        for row in rows:
            section, slot = row["section"], row["idShort"]
            kind = {"machinery":"machinery", "maintenance":"maintenance", "bom":"bom",
                    "processArea":"process_area"}[section]
            target = "process-area" if section == "processArea" else section
            path = "/" + target + "/" + quote(slot, safe="") + "/download"
            if section == "bom":
                path += "?skuId=" + quote(row["skuId"], safe="")
            data = read(path, limit)
            sources.append(SourceDocument(tenant, vcpps, shell, row["submodelId"], kind, slot,
                "BOMSourceFile" if section == "bom" else slot, row["fileName"], row["contentType"],
                data, sku_id=row.get("skuId"), basyx_meta={dest:row.get(src) for src,dest in
                (("title","doc_title"),("version","doc_version"),("uploadedBy","uploaded_by"),
                 ("uploadedAt","uploaded_at"),("effectiveDate","effective_date"),("vendor","vendor"),
                 ("tags","tags"),("description","description"))}))
        return sources
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise ConfigError("invalid vcpps-api listing") from exc
