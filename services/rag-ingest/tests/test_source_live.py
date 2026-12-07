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


def test_platform_approval_is_carried_with_each_document():
    row = dict(listing()["documents"][0], approvedForAi=True, approverRole="Admin", approverUserId="u-1",
               approverName="Tenant Admin", approvedAt="2026-11-23T10:00:00Z")
    docs, _ = run(dict(listing(), documents=[row]))
    approval = docs[0].approval
    assert approval.approved and approval.approver_role == "Admin" and approval.approver_user_id == "u-1"
    assert approval.approver_name == "Tenant Admin" and approval.approved_at == "2026-11-23T10:00:00Z"


@pytest.mark.parametrize("fields", [
    {},                                                    # platform without the approval fields
    {"approvedForAi": False, "approverRole": "", "approverUserId": "", "approverName": "", "approvedAt": ""},
    {"approvedForAi": "true", "approverRole": "Admin", "approverUserId": "u-1"},  # not a boolean
])
def test_missing_or_unapproved_flag_is_not_approved(fields):
    docs, _ = run(dict(listing(), documents=[dict(listing()["documents"][0], **fields)]))
    approval = docs[0].approval
    assert approval is not None and not approval.approved
    assert approval.approver_name == approval.approved_at == ""
