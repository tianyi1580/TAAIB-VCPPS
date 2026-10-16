import unittest
from unittest.mock import patch

from backend.app.basyx_adapter import _fallback_zones_response
from backend.app.services import (
    build_live_plant_hierarchy,
    build_operator_plant_hierarchy_v2_from_payload,
)


class PlantHierarchySourceTest(unittest.TestCase):
    def test_document_counts_are_not_capped_at_the_detail_list(self):
        sensors = [{"name": f"S{index}"} for index in range(10)]
        actuators = [{"name": f"A{index}"} for index in range(3)]
        payload = {
            "companyId": "tenant-1",
            "vcppsId": "vcpps-1",
            "data": {
                "processAreas": {
                    "SKU1": [
                        {
                            "id": "P1",
                            "name": "Heat Recovery",
                            "machineries": [
                                {
                                    "id": "M1",
                                    "name": "HRSG",
                                    "sensors": sensors,
                                    "actuators": actuators,
                                }
                            ],
                        }
                    ]
                }
            },
        }

        hierarchy = build_operator_plant_hierarchy_v2_from_payload(
            payload=payload,
            requested_tenant="tenant-1",
            requested_vcpps="vcpps-1",
            requested_sku="SKU1",
            resolved_sku="SKU1",
            storage_backend="mongodb",
        )

        machine = hierarchy.process_areas[0].machines[0]
        self.assertEqual(hierarchy.storage_backend, "mongodb")
        self.assertEqual(hierarchy.source, "live")
        self.assertEqual(machine.sensor_count, 10)
        self.assertEqual(machine.actuator_count, 3)
        self.assertEqual(len(machine.detail.sensors), 8)
        self.assertEqual(len(machine.detail.actuators), 3)

    def test_basyx_demo_fallback_is_not_returned_as_the_plant(self):
        demo = _fallback_zones_response()
        self.assertTrue(demo.items)
        self.assertEqual(demo.source, "fallback")
        with patch("backend.app.services.get_basyx_zones", return_value=demo):
            self.assertIsNone(build_live_plant_hierarchy("tenant-1", "vcpps-1", "SKU1"))


if __name__ == "__main__":
    unittest.main()
