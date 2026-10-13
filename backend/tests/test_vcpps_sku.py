import unittest

from backend.app.vcpps_sku import process_areas_by_sku_from_payload, sku_ids_from_vcpps_payload


class VcppsSkuIdsTest(unittest.TestCase):
    def test_reads_process_areas_and_sku_production(self):
        payload = {
            "data": {"processAreas": {"SKU1": [], "SKU2": []}},
            "skuProduction": {"SKU2": {"volume": 1}, "SKU10": {"volume": 0}},
            "activeSku": "SKU3",
        }
        self.assertEqual(
            sku_ids_from_vcpps_payload(payload),
            ["SKU1", "SKU2", "SKU10", "SKU3"],
        )

    def test_reads_root_process_areas_when_data_is_missing(self):
        payload = {"processAreas": {"SKU7": []}, "skuProduction": {}}
        self.assertEqual(sku_ids_from_vcpps_payload(payload), ["SKU7"])

    def test_process_areas_prefer_data_over_root(self):
        payload = {
            "data": {"processAreas": {"SKU1": [{"id": "P10"}]}},
            "processAreas": {"SKU9": [{"id": "P1"}]},
        }
        self.assertEqual(
            list(process_areas_by_sku_from_payload(payload)),
            ["SKU1"],
        )

    def test_process_areas_fall_back_to_payload_root(self):
        payload = {"processAreas": {"SKU2": [{"id": "P10"}]}}
        self.assertIn("SKU2", process_areas_by_sku_from_payload(payload))

    def test_empty_payload_does_not_invent_demo_ids(self):
        self.assertEqual(sku_ids_from_vcpps_payload({}), [])
        self.assertEqual(sku_ids_from_vcpps_payload(None), [])


if __name__ == "__main__":
    unittest.main()
