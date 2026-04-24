import unittest

from backend.app.services import enrich_dashboard_payload_for_rca


class RcaEnrichmentTests(unittest.TestCase):
    def _base_payload(self):
        return {
            "kpis": [],
            "zoneStatus": [
                {
                    "zoneId": "p1",
                    "zoneName": "Mixer",
                    "statusLabel": "At risk",
                    "severity": "high",
                    "alertsCount": 3,
                    "updatedAt": "2026-04-17T10:00:00+00:00",
                    "throughput": 225.0,
                    "source": "live_influx",
                    "bullets": [],
                },
                {
                    "zoneId": "p2",
                    "zoneName": "Packaging",
                    "statusLabel": "Stable",
                    "severity": "low",
                    "alertsCount": 0,
                    "updatedAt": "2026-04-17T10:01:00+00:00",
                    "throughput": 244.0,
                    "source": "live_influx",
                    "bullets": [],
                },
            ],
            "insight": {
                "zoneId": "p1",
                "zoneName": "Mixer",
                "timestampUtc": "2026-04-17T10:02:00+00:00",
                "summary": "Signal drift detected in upstream flow.",
                "actual": 21.0,
                "predicted": 25.2,
                "residual": -4.2,
                "regime": "DRIFT",
                "anomalyScore": 0.81,
                "threshold": 0.7,
                "isAnomaly": True,
                "confidenceScore": 0.76,
                "evidenceUsed": [],
                "modelUsed": "LIVE_INFLUX_IF",
                "policyProfile": "strict",
                "dqi": 0.95,
            },
            "forecast": {
                "points": [],
                "summary": "Throughput trend remains slightly below expected output.",
                "avgActual": 0.0,
                "avgPredicted": 0.0,
                "avgResidual": 0.0,
                "trend": "slight_down",
            },
            "maintenance": [
                {
                    "assetId": "m-22",
                    "assetName": "Filler Pump 22",
                    "zoneId": "p2",
                    "nextMaintenanceUtc": "2026-04-18T09:00:00+00:00",
                    "rulHours": 16,
                    "healthIndex": 0.61,
                    "riskScore": 0.72,
                    "recommendation": "Inspect seal wear and check suction pressure.",
                    "updatedAt": "2026-04-17T10:01:00+00:00",
                }
            ],
            "meta": {},
        }

    def test_marks_insight_as_run_level_when_selected_area_differs(self):
        payload = self._base_payload()
        context = {
            "workflowScopeProcessAreaIds": ["p2"],
        }

        enriched = enrich_dashboard_payload_for_rca(payload, context)
        rca = enriched["meta"]["rca"]

        self.assertEqual(rca["selectedArea"]["areaId"], "p2")
        self.assertTrue(rca["freshness"]["isRunLevelInsight"])
        self.assertEqual(rca["sourceClassification"], "model_based")

    def test_no_process_areas_sets_unavailable_reason(self):
        payload = self._base_payload()
        payload["zoneStatus"] = []

        enriched = enrich_dashboard_payload_for_rca(payload, {})
        reasons = set(enriched["meta"]["rca"]["availability"]["reasons"])

        self.assertIn("no_process_areas", reasons)

    def test_populates_evidence_and_next_checks_for_selected_area(self):
        payload = self._base_payload()
        context = {
            "workflowScopeProcessAreaIds": ["p2"],
        }

        enriched = enrich_dashboard_payload_for_rca(payload, context)
        rca = enriched["meta"]["rca"]

        self.assertGreaterEqual(len(rca["evidence"]), 2)
        self.assertGreaterEqual(len(rca["nextChecks"]), 1)
        self.assertEqual(rca["selectedArea"]["areaLabel"], "Packaging")

    def test_selector_handles_many_process_areas(self):
        payload = self._base_payload()
        payload["zoneStatus"] = [
            {
                "zoneId": f"p{i}",
                "zoneName": f"Process Area {i}",
                "statusLabel": "Stable",
                "severity": "low",
                "alertsCount": 0,
                "updatedAt": "2026-04-17T10:00:00+00:00",
                "throughput": 100.0,
                "source": "live_influx",
                "bullets": [],
            }
            for i in range(1, 41)
        ]

        enriched = enrich_dashboard_payload_for_rca(payload, {})
        rca = enriched["meta"]["rca"]

        self.assertEqual(len(rca["selectorAreas"]), 40)

    def test_selector_labels_remain_clean_process_area_names(self):
        payload = self._base_payload()
        payload["zoneStatus"][0]["zoneName"] = "Process Area P1 - Live telemetry (heuristic)"

        enriched = enrich_dashboard_payload_for_rca(payload, {})
        first_label = enriched["meta"]["rca"]["selectorAreas"][0]["areaLabel"]

        self.assertEqual(first_label, "Process Area P1")
        self.assertNotIn("heuristic", first_label.lower())
        self.assertNotIn("live telemetry", first_label.lower())

    def test_selected_area_summary_is_aligned_with_scope_selection(self):
        payload = self._base_payload()
        context = {
            "workflowScopeProcessAreaIds": ["p2"],
        }

        enriched = enrich_dashboard_payload_for_rca(payload, context)
        rca = enriched["meta"]["rca"]

        self.assertEqual(rca["selectedArea"]["areaId"], "p2")
        self.assertIn("Packaging", rca["operatorSummary"])

    def test_operator_summary_and_signals_hide_internal_model_codes(self):
        payload = self._base_payload()
        enriched = enrich_dashboard_payload_for_rca(payload, {})
        rca = enriched["meta"]["rca"]

        summary_text = str(rca.get("operatorSummary") or "")
        signal_details = " ".join(str(item.get("detail") or "") for item in rca.get("contributingSignals") or [])

        self.assertNotIn("LIVE_INFLUX_IF", summary_text)
        self.assertNotIn("LIVE_HEURISTIC", summary_text)
        self.assertNotIn("LIVE_INFLUX_IF", signal_details)
        self.assertNotIn("LIVE_HEURISTIC", signal_details)


if __name__ == "__main__":
    unittest.main()
