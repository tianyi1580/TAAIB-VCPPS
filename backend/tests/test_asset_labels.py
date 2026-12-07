import unittest
from unittest.mock import patch

import pandas as pd

from backend.app.asset_labels import asset_display_label
from backend.app.hierarchy_pages import machine_signal_detail, page_area_machines
from backend.app.services import (
    _build_telemetry_operator_plant_hierarchy_v2,
    build_operator_plant_hierarchy_v2_from_payload,
)


def _payload() -> dict:
    return {
        "companyId": "tenant-1",
        "vcppsId": "vcpps-1",
        "pausedMachines": ["Rinsing.Rotary Rinser"],
        "data": {
            "processAreas": {
                "SKU1": [
                    {
                        "id": "P1",
                        "name": "Rinsing",
                        "machineries": [
                            {
                                "id": "P1M1",
                                "name": "Rotary Rinser",
                                "sensors": [{"id": "S1", "name": "Water Pressure"}, {"id": "S2"}],
                                "actuators": [{"id": "A1", "name": "Spray Valve"}],
                            },
                            {"id": "P1M2", "name": "P1M2"},
                            {"name": "Conveyor"},
                        ],
                    }
                ]
            }
        },
    }


class AssetDisplayLabelTest(unittest.TestCase):
    def test_name_is_shown_next_to_the_id(self):
        self.assertEqual(asset_display_label("Rotary Rinser", "P1M1"), "Rotary Rinser (P1M1)")

    def test_id_is_not_repeated(self):
        self.assertEqual(asset_display_label("P1M1", "P1M1"), "P1M1")
        self.assertEqual(asset_display_label("P1 M1", "P1M1"), "P1M1")
        self.assertEqual(asset_display_label("Rotary Rinser (P1M1)", "P1M1"), "Rotary Rinser (P1M1)")

    def test_missing_name_or_id(self):
        self.assertEqual(asset_display_label("", "P1M1"), "P1M1")
        self.assertEqual(asset_display_label("Rotary Rinser", None), "Rotary Rinser")
        self.assertEqual(asset_display_label(None, None, "Machine 1"), "Machine 1")


class HierarchyLabelTest(unittest.TestCase):
    def _document_hierarchy(self):
        return build_operator_plant_hierarchy_v2_from_payload(
            payload=_payload(),
            requested_tenant="tenant-1",
            requested_vcpps="vcpps-1",
            requested_sku="SKU1",
            resolved_sku="SKU1",
            storage_backend="mongodb",
        )

    def test_document_hierarchy_shows_name_and_id(self):
        machines = self._document_hierarchy().process_areas[0].machines
        self.assertEqual([m.label for m in machines], ["Rotary Rinser (P1M1)", "P1M2", "Conveyor"])
        self.assertEqual(machines[0].id, "P1::P1M1")
        self.assertEqual([item.label for item in machines[0].detail.sensors], ["Water Pressure (S1)", "S2"])
        self.assertEqual([item.label for item in machines[0].detail.actuators], ["Spray Valve (A1)"])

    def test_paused_machine_is_still_matched_by_its_name(self):
        self.assertEqual(self._document_hierarchy().process_areas[0].machines[0].status, "paused")
        page = page_area_machines(_payload(), "SKU1", "P1", paused_machines={"Rinsing.Rotary Rinser"})
        self.assertEqual(page["machines"][0]["status"], "paused")

    def test_paged_hierarchy_shows_name_and_id(self):
        page = page_area_machines(_payload(), "SKU1", "P1")
        self.assertEqual([m["label"] for m in page["machines"]], ["Rotary Rinser (P1M1)", "P1M2", "Conveyor"])
        self.assertEqual(machine_signal_detail(_payload(), "SKU1", "P1::P1M1")["label"], "Rotary Rinser (P1M1)")

    def _telemetry_hierarchy(self, rows):
        frame = pd.DataFrame(rows)
        with patch("backend.app.services._query_influx_zone_rows", return_value=frame):
            return _build_telemetry_operator_plant_hierarchy_v2("tenant-1", "vcpps-1", None, None, None, None, None)

    def test_telemetry_hierarchy_uses_the_telemetry_machine_name(self):
        hierarchy = self._telemetry_hierarchy([
            {"pa": "P1", "machine": "P1M1", "machineName": "Rotary Rinser", "sensor": "S1", "value": 1.0},
            {"pa": "P2", "machine": "M1", "machineName": "Linear Gravity Filler", "sensor": "S2", "value": 2.0},
        ])
        labels = {m.id: m.label for area in hierarchy.process_areas for m in area.machines}
        self.assertEqual(labels, {"p1m1": "Rotary Rinser (P1M1)", "m1": "Linear Gravity Filler (M1)"})

    def test_telemetry_hierarchy_without_a_name_keeps_the_id(self):
        hierarchy = self._telemetry_hierarchy([
            {"pa": "P1", "machine": "M1", "sensor": "S1", "value": 1.0},
            {"pa": "P1", "machine": "P1M2", "machineName": "P1M2", "sensor": "S1", "value": 1.0},
        ])
        self.assertEqual([m.label for m in hierarchy.process_areas[0].machines], ["Machine M1", "Machine P1M2"])


if __name__ == "__main__":
    unittest.main()
