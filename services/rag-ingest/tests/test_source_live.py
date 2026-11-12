import io
import json
from unittest.mock import patch

import pytest

from config import ConfigError
from source_fixture import ScopeError
from source_live import load_live


def listing():
    return dict(complete=True, vcppsId="line", tenantId="tenant", aasShellId="shell",
                count=1, documents=[dict(section="bom", idShort="SourceFile", skuId="SKU1",
                fileName="parts.pdf", contentType="application/pdf", submodelId="bom-model")])


def run(payload):
    with patch.dict("os.environ", VCPPS_API_BASE_URL="https://test.invalid", VCPPS_API_KEY="test"),             patch("source_live.build_opener") as build:
        fetch = build.return_value.open
        fetch.side_effect = [io.BytesIO(json.dumps(payload).encode()), io.BytesIO(b"pdf")]
        result = load_live("tenant", "line", 1000)
        return result, fetch


def test_bom_slot_keeps_case_and_provenance():
    docs, fetch = run(listing())
    assert fetch.call_args.args[0].full_url.endswith("/documents/bom/SourceFile/download?skuId=SKU1")
    assert docs[0].slot == ("bom-model", "SourceFile")
    assert docs[0].aas_shell_id == "shell"
    assert docs[0].data == b"pdf"


@pytest.mark.parametrize("changes,error", [({"complete":False}, ConfigError), ({"count":2}, ConfigError),
                                          ({"tenantId":"other"}, ScopeError)])
def test_invalid_listing_stops_sync(changes, error):
    with pytest.raises(error):
        run(dict(listing(), **changes))
