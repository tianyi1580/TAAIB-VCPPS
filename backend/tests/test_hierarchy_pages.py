import unittest

from backend.app.hierarchy_pages import (
    build_plant_manifest,
    decode_cursor,
    machine_signal_detail,
    page_area_machines,
    page_scope_keys,
)


def _payload(machine_count: int) -> dict:
    machines = []
    for index in range(machine_count):
        machines.append({
            "id": f"P1M{index + 1}",
            "name": f"Machine {index + 1}",
            "sensors": [{"id": "S1", "name": "Temperature"}],
            "actuators": [{"id": "A1", "name": "Valve"}],
        })
    return {
        "updatedAt": "2026-10-15",
        "data": {
            "processAreas": {
                "SKU1": [
                    {"id": "P1", "name": "Boiler", "machineries": machines},
                    {"id": "P2", "name": "Empty", "machineries": []},
                ]
            }
        },
    }


class HierarchyPagesTest(unittest.TestCase):
    def test_manifest_has_counts_and_no_machine_bodies(self):
        manifest = build_plant_manifest(_payload(5), "SKU1")
        self.assertFalse(manifest["smallPlant"])
        self.assertEqual(manifest["totalAreas"], 2)
        self.assertEqual(manifest["totalMachines"], 5)
        self.assertEqual(manifest["totalSensors"], 5)
        self.assertEqual(manifest["areas"][0]["machineCount"], 5)
        self.assertNotIn("machines", manifest["areas"][0])
        self.assertNotIn("sensors", manifest["areas"][0])

    def test_manifest_sku_can_be_popped_before_response_kwargs(self):
        # The API passes sku= once; unpacking the helper dict must not pass it again.
        manifest = build_plant_manifest(_payload(5), "SKU1")
        self.assertEqual(manifest.pop("sku"), "SKU1")

        def build_response(*, sku, **fields):
            return {"sku": sku, **fields}

        response = build_response(sku="SKU1", tenant="t1", **manifest)
        self.assertEqual(response["totalMachines"], 5)
        self.assertEqual(response["sku"], "SKU1")

    def test_four_machines_stay_on_the_full_hierarchy(self):
        manifest = build_plant_manifest(_payload(4), "SKU1")
        self.assertTrue(manifest["smallPlant"])

    def test_machine_page_omits_signal_lists_and_keeps_the_scope_id(self):
        page = page_area_machines(_payload(5), "SKU1", "P1", page_size=2)
        self.assertEqual(len(page["machines"]), 2)
        self.assertEqual(page["nextCursor"], "2")
        self.assertEqual(page["machines"][0]["id"], "P1::P1M1")
        self.assertNotIn("sensors", page["machines"][0])
        rest = page_area_machines(_payload(5), "SKU1", "P1", cursor=page["nextCursor"], page_size=2)
        self.assertEqual(rest["offset"], 2)
        self.assertEqual(len(rest["machines"]), 2)

    def test_scope_keys_match_the_card_id_the_screen_already_wraps(self):
        page = page_scope_keys(_payload(5), "SKU1", page_size=100)
        self.assertEqual(page["scopeKeys"][0], "P1::P1::P1M1")
        self.assertIsNone(page["nextCursor"])
        self.assertEqual(page["totalMachines"], 5)

    def test_machine_detail_is_one_machine(self):
        detail = machine_signal_detail(_payload(5), "SKU1", "P1::P1M1")
        self.assertEqual(detail["sensors"][0]["label"], "Temperature")
        self.assertEqual(detail["actuators"][0]["value"], "A1")

    def test_bad_cursor_is_rejected(self):
        with self.assertRaises(ValueError):
            decode_cursor("next")


if __name__ == "__main__":
    unittest.main()
