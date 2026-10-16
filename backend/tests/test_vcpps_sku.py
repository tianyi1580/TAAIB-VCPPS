import unittest

from backend.app.vcpps_sku import (
    apply_document_production_kpis,
    document_signal_ids,
    document_throughput_cards,
    process_areas_by_sku_from_payload,
    signals_with_zero_rows,
    sku_ids_from_vcpps_payload,
    sku_production_window_units,
)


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


class SkuProductionWindowUnitsTest(unittest.TestCase):
    def test_scales_daily_target_to_the_selected_window(self):
        production = {"SKU1": {"volume": 28800, "dailyTarget": 960, "dailyVolume": 1}}
        four_hours = 4 * 3600
        self.assertEqual(sku_production_window_units(production, ["SKU1"], four_hours), 160.0)

    def test_uses_daily_volume_when_target_is_missing(self):
        production = {"SKU2": {"volume": 960, "dailyVolume": 48}}
        self.assertEqual(sku_production_window_units(production, ["SKU2"], 86400), 48.0)

    def test_empty_sku_list_sums_every_key(self):
        production = {
            "SKU1": {"dailyTarget": 24},
            "SKU2": {"dailyTarget": 48},
        }
        self.assertEqual(sku_production_window_units(production, [], 43200), 36.0)

    def test_skips_a_sku_with_neither_daily_field(self):
        production = {"SKU1": {"volume": 28800}, "SKU2": {"dailyTarget": 24}}
        self.assertEqual(sku_production_window_units(production, ["SKU1", "SKU2"], 86400), 24.0)

    def test_missing_selection_does_not_invent_a_number(self):
        production = {"SKU1": {"dailyTarget": 960}}
        self.assertIsNone(sku_production_window_units(production, ["SKU9"], 14400))
        self.assertIsNone(sku_production_window_units({}, [], 14400))
        self.assertIsNone(sku_production_window_units(production, ["SKU1"], 0))


class DocumentProductionKpiCardsTest(unittest.TestCase):
    def _cards(self):
        return [
            {"id": "oee", "label": "Overall Equipment Effectiveness", "value": 100.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
            {"id": "throughput", "label": "Throughput", "value": 44800.0, "unit": "units/hr", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
            {"id": "downtime", "label": "Downtime", "value": 0.0, "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
            {"id": "quality-yield", "label": "Quality Yield", "value": 100.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        ]

    def test_document_throughput_hides_placeholder_scores(self):
        cards = apply_document_production_kpis(self._cards(), 160.0)
        by_id = {card["id"]: card for card in cards}
        self.assertEqual(by_id["throughput"]["value"], 160.0)
        self.assertEqual(by_id["throughput"]["unit"], "units")
        self.assertEqual(by_id["throughput"]["sourceMode"], "measured")
        for kpi_id in ("oee", "downtime", "quality-yield"):
            self.assertEqual(by_id[kpi_id]["sourceMode"], "unavailable")
            self.assertEqual(by_id[kpi_id]["deltaLabel"], "Not on the vCPPS document")
            self.assertNotEqual(by_id[kpi_id]["value"], 100.0)

    def test_missing_document_keeps_the_telemetry_cards(self):
        original = self._cards()
        self.assertEqual(apply_document_production_kpis(original, None), original)

    def test_reading_cards_use_the_document_and_hide_the_other_three(self):
        cards = document_throughput_cards(234.67)
        by_id = {card["id"]: card for card in cards}
        self.assertEqual(by_id["throughput"]["value"], 234.67)
        self.assertEqual(by_id["throughput"]["unit"], "units")
        self.assertEqual(by_id["throughput"]["deltaLabel"], "From vCPPS skuProduction")
        for kpi_id in ("oee", "downtime", "quality-yield"):
            self.assertEqual(by_id[kpi_id]["sourceMode"], "unavailable")
            self.assertEqual(by_id[kpi_id]["deltaLabel"], "Not on the vCPPS document")
        self.assertEqual(document_throughput_cards(None), [])


class DocumentSignalGapTest(unittest.TestCase):
    def _payload(self):
        return {
            "data": {
                "processAreas": {
                    "SKU1": [
                        {
                            "id": "P10",
                            "machineries": [
                                {
                                    "id": "P10M1",
                                    "sensors": [{"id": "P10M1S4"}, {"id": "P10M1S5"}],
                                    "actuators": [{"id": "P10M1A1"}],
                                },
                                {
                                    "id": "P10M2",
                                    "sensors": [{"id": "P10M2S1"}],
                                    "actuators": [],
                                },
                            ],
                        }
                    ]
                }
            }
        }

    def test_same_id_on_two_skus_counts_once(self):
        payload = self._payload()
        payload["data"]["processAreas"]["SKU2"] = payload["data"]["processAreas"]["SKU1"]
        signals = document_signal_ids(payload)
        self.assertEqual(len(signals), 4)

    def test_machine_filter_keeps_only_that_machine(self):
        ids = [item["signalId"] for item in document_signal_ids(self._payload(), machine_ids=["P10M1"])]
        self.assertEqual(ids, ["P10M1S4", "P10M1S5", "P10M1A1"])

    def test_zero_row_signals_are_the_document_ids_with_no_rows(self):
        signals = document_signal_ids(self._payload())
        gap = signals_with_zero_rows(signals, ["P10M1S4", "P10M1A1"])
        self.assertEqual(gap["documentSignalCount"], 4)
        self.assertEqual(gap["signalsWithRows"], 2)
        self.assertEqual(gap["signalsWithZeroRows"], 2)
        self.assertEqual(gap["missingSignalIds"], ["P10M1S5", "P10M2S1"])


if __name__ == "__main__":
    unittest.main()
