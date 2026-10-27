import unittest

from backend.app.hierarchy_pages import (
    MAX_PAGE_SIZE,
    RevisionMismatchError,
    build_plant_manifest,
    decode_continuation,
    decode_cursor,
    encode_continuation,
    machine_signal_detail,
    page_area_machines,
    page_scope_keys,
)


def _payload(machine_count: int, *, updated_at: str = "2026-10-15") -> dict:
    machines = []
    for index in range(machine_count):
        machines.append({
            "id": f"P1M{index + 1}",
            "name": f"Machine {index + 1}",
            "sensors": [{"id": "S1", "name": "Temperature"}],
            "actuators": [{"id": "A1", "name": "Valve"}],
        })
    return {
        "updatedAt": updated_at,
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
        self.assertNotIn("machines", manifest["areas"][0])
        self.assertIn(":", manifest["revision"])

    def test_four_machines_stay_on_the_full_hierarchy(self):
        manifest = build_plant_manifest(_payload(4), "SKU1")
        self.assertTrue(manifest["smallPlant"])

    def test_machine_page_uses_revision_token_not_bare_offset(self):
        page = page_area_machines(_payload(5), "SKU1", "P1", page_size=2)
        self.assertEqual(len(page["machines"]), 2)
        self.assertFalse(str(page["nextCursor"]).isdigit())
        self.assertEqual(page["machines"][0]["id"], "P1::P1M1")
        rest = page_area_machines(
            _payload(5),
            "SKU1",
            "P1",
            cursor=page["nextCursor"],
            page_size=2,
            revision=page["revision"],
        )
        self.assertEqual(rest["offset"], 2)
        self.assertEqual(len(rest["machines"]), 2)
        self.assertEqual(rest["revision"], page["revision"])

    def test_revision_mismatch_when_document_equipment_changes(self):
        first = page_area_machines(_payload(5), "SKU1", "P1", page_size=2)
        changed = _payload(5)
        changed["data"]["processAreas"]["SKU1"][0]["machineries"].append({
            "id": "P1M99",
            "name": "Extra",
            "sensors": [],
            "actuators": [],
        })
        with self.assertRaises(RevisionMismatchError):
            page_area_machines(
                changed,
                "SKU1",
                "P1",
                cursor=first["nextCursor"],
                page_size=2,
                revision=first["revision"],
            )

    def test_fingerprint_changes_revision_without_updated_at(self):
        a = build_plant_manifest(_payload(5, updated_at=""), "SKU1")["revision"]
        payload = _payload(5, updated_at="")
        payload["data"]["processAreas"]["SKU1"][0]["machineries"][0]["id"] = "P1M1-renamed"
        b = build_plant_manifest(payload, "SKU1")["revision"]
        self.assertNotEqual(a, b)

    def test_scope_keys_match_the_card_id_the_screen_already_wraps(self):
        page = page_scope_keys(_payload(5), "SKU1", page_size=100)
        self.assertEqual(page["scopeKeys"][0], "P1::P1M1")
        self.assertIsNone(page["nextCursor"])
        self.assertEqual(page["totalMachines"], 5)

    def test_machine_detail_is_one_machine(self):
        detail = machine_signal_detail(_payload(5), "SKU1", "P1::P1M1")
        self.assertEqual(detail["sensors"][0]["label"], "Temperature")
        self.assertEqual(detail["actuators"][0]["value"], "A1")

    def test_bad_cursor_is_rejected(self):
        with self.assertRaises(ValueError):
            decode_cursor("next")
        with self.assertRaises(ValueError):
            decode_continuation("!!!", "rev")

    def test_encode_decode_round_trip(self):
        token = encode_continuation("SKU1:2:5::abc", 20)
        self.assertEqual(decode_continuation(token, "SKU1:2:5::abc"), 20)

    def test_page_size_is_clamped_to_one_hundred(self):
        page = page_area_machines(_payload(120), "SKU1", "P1", page_size=10_000)
        self.assertEqual(page["pageSize"], MAX_PAGE_SIZE)
        self.assertEqual(len(page["machines"]), MAX_PAGE_SIZE)

    def test_one_hundred_machine_fixture_pages_without_gaps_or_duplicates(self):
        payload = _payload(100)
        manifest = build_plant_manifest(payload, "SKU1")
        self.assertFalse(manifest["smallPlant"])
        self.assertEqual(manifest["totalMachines"], 100)
        self.assertNotIn("machines", manifest["areas"][0])

        seen = []
        cursor = None
        revision = None
        pages = 0
        while True:
            page = page_area_machines(
                payload,
                "SKU1",
                "P1",
                cursor=cursor,
                page_size=20,
                revision=revision,
            )
            pages += 1
            revision = page["revision"]
            self.assertLessEqual(len(page["machines"]), 20)
            seen.extend(item["id"] for item in page["machines"])
            cursor = page["nextCursor"]
            if cursor is None:
                break
        self.assertEqual(pages, 5)
        self.assertEqual(len(seen), 100)
        self.assertEqual(len(set(seen)), 100)
        self.assertEqual(seen[0], "P1::P1M1")
        self.assertEqual(seen[-1], "P1::P1M100")

    def test_ten_thousand_machine_fixture_keeps_pages_bounded(self):
        payload = _payload(10_000)
        manifest = build_plant_manifest(payload, "SKU1")
        self.assertEqual(manifest["totalMachines"], 10_000)
        self.assertFalse(manifest["smallPlant"])
        self.assertNotIn("machines", manifest["areas"][0])

        first = page_area_machines(payload, "SKU1", "P1", page_size=500)
        self.assertEqual(first["pageSize"], MAX_PAGE_SIZE)
        self.assertEqual(len(first["machines"]), MAX_PAGE_SIZE)
        self.assertIsNotNone(first["nextCursor"])

        seen = [item["id"] for item in first["machines"]]
        cursor = first["nextCursor"]
        revision = first["revision"]
        pages = 1
        while cursor:
            page = page_area_machines(
                payload,
                "SKU1",
                "P1",
                cursor=cursor,
                page_size=100,
                revision=revision,
            )
            pages += 1
            self.assertEqual(len(page["machines"]), min(100, 10_000 - len(seen)))
            seen.extend(item["id"] for item in page["machines"])
            cursor = page["nextCursor"]
            revision = page["revision"]
        self.assertEqual(pages, 100)
        self.assertEqual(len(seen), 10_000)
        self.assertEqual(len(set(seen)), 10_000)
        self.assertEqual(seen[0], "P1::P1M1")
        self.assertEqual(seen[-1], "P1::P1M10000")

    def test_scope_keys_page_a_hundred_machine_fixture(self):
        payload = _payload(100)
        keys = []
        cursor = None
        revision = None
        while True:
            page = page_scope_keys(
                payload,
                "SKU1",
                cursor=cursor,
                page_size=40,
                revision=revision,
            )
            keys.extend(page["scopeKeys"])
            cursor = page["nextCursor"]
            revision = page["revision"]
            if cursor is None:
                break
        self.assertEqual(len(keys), 100)
        self.assertEqual(len(set(keys)), 100)


if __name__ == "__main__":
    unittest.main()
