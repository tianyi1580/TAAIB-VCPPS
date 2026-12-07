"""AAS evidence from ws-a context and hierarchy responses is readable and citable."""
from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.normalization.sources import AASNormalizer

CONTEXT = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")


def normalize(payload, capability):
    return AASNormalizer().normalize(
        payload=payload,
        capability=capability,
        context=CONTEXT,
        correlation_id="corr",
        source_ref="ws-a",
    )


def test_plant_context_becomes_one_summary_with_skus_and_status():
    [evidence] = normalize(
        {
            "tenant_id": "tenant-a",
            "vcpps_id": "line-01",
            "display_name": "Line 01",
            "status": "running",
            "active_sku": None,
            "available_skus": ["SKU1", "SKU2"],
            "production_horizon_options": ["shift", "day"],
        },
        "describe_context",
    )
    assert (
        evidence.summary
        == "Line 01 (vCPPS line-01), status running; SKUs SKU1, SKU2; production horizons shift, day."
    )
    assert evidence.source_record_id == "line-01"
    assert evidence.citations[0].label == "vCPPS context: Line 01"


def test_hierarchy_becomes_one_record_per_process_area_with_its_machines():
    evidence = normalize(
        {
            "source": "live",
            "process_areas": [
                {
                    "id": "p1",
                    "label": "Process Area P1",
                    "status": "ready",
                    "machines": [
                        {
                            "id": "p1-m1",
                            "label": "Machine P1-M1",
                            "sensor_count": 1,
                            "actuator_count": 0,
                        }
                    ],
                },
                {"id": "p2", "label": "Process Area P2", "status": "ready", "machines": []},
            ],
        },
        "resolve_asset",
    )
    assert [e.summary for e in evidence] == [
        "Process Area P1, status ready: 1 machine(s): Machine P1-M1 (1 sensors, 0 actuators).",
        "Process Area P2, status ready: 0 machine(s).",
    ]
    assert evidence[0].source_record_id == "p1"
    assert evidence[0].citations[0].label == "Plant hierarchy: Process Area P1"


def test_unknown_shapes_fall_back_to_the_generic_rules():
    [evidence] = normalize({"id": "asset-1", "name": "Mixer 1"}, "resolve_asset")
    assert evidence.summary == "Mixer 1"

