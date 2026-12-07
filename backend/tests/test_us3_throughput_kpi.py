"""User Story 3 & Stretch S6 tests: scoped machine throughput, provenance & empty-window 'No data'."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

from backend.app.run_compute import _detect_missing_grasp_kpi_inputs
from backend.app.services import _run_output_store, build_dashboard
from backend.app.telemetry_adapter import load_vcpps_states_window_throughput
from backend.app.vcpps_sku import (
    aggregate_vcpps_states_throughput,
    apply_document_production_kpis,
    build_empty_window_kpi_cards,
    document_throughput_cards,
    format_kpi_window_label,
    has_configured_daily_target,
    sku_production_window_units,
)


def _sample_states_doc() -> dict:
    return {
        "vcppsId": "line-01",
        "lastUpdated": "2026-12-03T01:36:00Z",
        "sensorStates": {
            "P1": {
                "Rotary Rinser": {
                    "produced_units": {
                        "currentValue": 520,
                        "unit": "units",
                        "history": [
                            # Out-of-window (before start_ts) — must be excluded
                            {"timestamp": "2026-12-02T19:00:00Z", "value": 50},
                            # In-window [20:00, 22:00] -> 100 -> 280 (+180), reset -> 40 (+40), -> 120 (+80) = 300 units
                            {"timestamp": "2026-12-02T20:00:00Z", "value": 100},
                            {"timestamp": "2026-12-02T20:30:00Z", "value": 280},
                            {"timestamp": "2026-12-02T21:00:00Z", "value": 40},
                            {"timestamp": "2026-12-02T21:55:00Z", "value": 120},
                            # Out-of-window (after end_ts) — must be excluded
                            {"timestamp": "2026-12-02T23:00:00Z", "value": 900},
                        ],
                    },
                    "S1": {
                        "currentValue": 4.9,
                        "history": [{"timestamp": "2026-12-02T21:00:00Z", "value": 4.9}],
                    },
                }
            },
            "P2": {
                "Linear Gravity Filler": {
                    "produced_units": {
                        "currentValue": 260,
                        "unit": "units",
                        "history": [
                            {"timestamp": "2026-12-02T20:10:00Z", "value": 200},
                            {"timestamp": "2026-12-02T21:50:00Z", "value": 260},  # +60 units
                        ],
                    }
                }
            },
        },
    }


def test_vcpps_states_scoped_window_and_machine_aggregation():
    res = aggregate_vcpps_states_throughput(
        _sample_states_doc(),
        start_ts="2026-12-02T20:00:00Z",
        end_ts="2026-12-02T22:00:00Z",
        window_seconds=7200.0,
    )
    assert res["signal_status"] == "ok"
    assert res["signal_name"] == "produced_units"
    # P1: 300 units (with 1 reset) + P2: 60 units = 360 units over 2h = 180.0 units/hr
    assert res["produced_units_total"] == 360.0
    assert res["throughput_units_per_hour"] == 180.0
    assert res["counter_resets"] == 1
    assert res["throughput_by_process_area"] == {"P1": 150.0, "P2": 30.0}
    assert res["latest_timestamp_utc"] == "2026-12-02T21:55:00Z"

    # Changing machine/process-area context changes the aggregated query result
    p2_only = aggregate_vcpps_states_throughput(
        _sample_states_doc(),
        start_ts="2026-12-02T20:00:00Z",
        end_ts="2026-12-02T22:00:00Z",
        window_seconds=7200.0,
        process_area_ids=["P2"],
    )
    assert p2_only["produced_units_total"] == 60.0
    assert p2_only["throughput_units_per_hour"] == 30.0

    # Empty time window returns explicit no_data status, never fabricated numbers
    empty_win = aggregate_vcpps_states_throughput(
        _sample_states_doc(),
        start_ts="2026-12-01T00:00:00Z",
        end_ts="2026-12-01T02:00:00Z",
        window_seconds=7200.0,
    )
    assert empty_win["signal_status"] == "no_data"
    assert empty_win["throughput_units_per_hour"] is None
    assert empty_win["observation_count"] == 0


def test_mongo_vcpps_states_enforces_tenant_ownership():
    fake_db = MagicMock()
    # Foreign tenant returns None on owner lookup -> must not read vcpps_states
    fake_db.__getitem__.side_effect = lambda name: (
        MagicMock(find_one=MagicMock(return_value=None))
        if name == "vcpps"
        else MagicMock(find_one=MagicMock(return_value=_sample_states_doc()))
    )
    fake_client = MagicMock()
    with patch("backend.app.telemetry_adapter._mongo_client", return_value=(fake_client, None)), patch(
        "backend.app.telemetry_adapter._mongo_db", return_value=fake_db
    ):
        denied = load_vcpps_states_window_throughput(
            "line-01",
            tenant_id="tenant-b",
            start_ts="2026-12-02T20:00:00Z",
            end_ts="2026-12-02T22:00:00Z",
            window_seconds=7200.0,
        )
    assert denied["signal_status"] == "no_data"
    assert denied["throughput_units_per_hour"] is None


def test_total_switching_mode_zero_daily_volume_labels_no_data_not_zero_units():
    # Matches backend/demo_data/vcpps_sample.json (skuSwitchingMode='total', dailyVolume=0, no dailyTarget)
    total_mode_prod = {
        "SKU1": {"total": 2, "dailyTotal": 2, "volume": 5000, "dailyVolume": 0},
        "SKU2": {"total": 0, "dailyTotal": 0, "volume": 5000, "dailyVolume": 0},
    }
    assert has_configured_daily_target(total_mode_prod, ["SKU1", "SKU2"]) is False
    units = sku_production_window_units(total_mode_prod, ["SKU1", "SKU2"], 14400.0)
    assert units == 0.0
    # Early partial cards stay empty rather than flashing "0 units, From vCPPS skuProduction"
    assert document_throughput_cards(units, configured_daily_target=False) == []

    base_cards = [
        {"id": "oee", "label": "OEE", "value": 98.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "throughput", "label": "Throughput", "value": 360.0, "unit": "rows/hr", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "downtime", "label": "Downtime", "value": 0.0, "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "quality-yield", "label": "Quality Yield", "value": 100.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
    ]
    win_label = format_kpi_window_label("2026-12-02T20:00:00Z", "2026-12-03T00:00:00Z", 14400.0)
    resolved = apply_document_production_kpis(
        base_cards,
        units,
        configured_daily_target=False,
        window_label=win_label,
        timestamp_utc="2026-12-02T23:59:00Z",
    )
    by_id = {c["id"]: c for c in resolved}
    assert by_id["throughput"]["sourceMode"] == "no_data"
    assert by_id["throughput"]["windowLabel"] == "2026-12-02 20:00 – 2026-12-03 00:00 UTC (4h)"
    assert by_id["throughput"]["timestampUtc"] == "2026-12-02T23:59:00Z"
    assert by_id["throughput"]["sourceLabel"] == "vCPPS skuProduction (no daily target)"
    # DG-02 invariant: GRASP+RL treats no_data throughput and unavailable sibling KPIs as missing
    missing = _detect_missing_grasp_kpi_inputs({"throughput": 0.0, "quality_yield": 0.0, "downtime_minutes": 0.0}, resolved)
    assert set(missing) >= {"throughput", "quality_yield", "downtime_minutes"}

    # When measured machine counter throughput exists, it overrides unconfigured dailyVolume=0 with real units/hr
    measured_cards = apply_document_production_kpis(
        base_cards,
        units,
        configured_daily_target=False,
        measured_machine_throughput=180.0,
        measured_machine_source="MongoDB vcpps_states (produced_units)",
        window_label=win_label,
        timestamp_utc="2026-12-02T21:55:00Z",
    )
    m_tp = {c["id"]: c for c in measured_cards}["throughput"]
    assert m_tp["sourceMode"] == "measured"
    assert m_tp["value"] == 180.0
    assert m_tp["unit"] == "units/hr"
    assert m_tp["sourceLabel"] == "MongoDB vcpps_states (produced_units)"
    assert m_tp["windowLabel"] == win_label
    assert m_tp["timestampUtc"] == "2026-12-02T21:55:00Z"


def test_empty_window_dashboard_never_reuses_previous_run_and_labels_no_data():
    empty_cards = build_empty_window_kpi_cards(
        window_label="2026-12-01 00:00 – 2026-12-01 04:00 UTC (4h)"
    )
    tp = next(c for c in empty_cards if c["id"] == "throughput")
    assert tp["sourceMode"] == "no_data"
    assert tp["deltaLabel"] == "No data in selected time window"

    with patch.object(_run_output_store, "get", return_value=(None, "not_found")), patch.object(
        _run_output_store,
        "get_latest_for_scope",
        return_value=({"run_id": "stale-run", "payload": {"kpis": [{"id": "throughput", "label": "Throughput", "value": 999.0, "unit": "units", "deltaValue": 0.0, "deltaLabel": "Stale", "status": "neutral", "sourceMode": "measured"}]}}, "ok"),
    ) as latest_spy:
        resp = build_dashboard(
            {
                "tenantId": "tenant-a",
                "vcppsId": "line-01",
                "runId": "run-empty-window",
                "run_compute_status": "no_valid_rows_after_spark_materialization",
                "window_start": "2026-12-01T00:00:00Z",
                "window_end": "2026-12-01T04:00:00Z",
            }
        )
    latest_spy.assert_not_called()
    assert resp.meta.get("data_status") == "no_data"
    assert not resp.meta.get("served_from_previous_successful_run")
    tp_card = next(k for k in resp.kpis if k.id == "throughput")
    assert tp_card.sourceMode == "no_data"
    assert tp_card.windowLabel == "2026-12-01 00:00 – 2026-12-01 04:00 UTC (4h)"
