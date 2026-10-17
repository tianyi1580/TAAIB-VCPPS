"""Telemetry contract for the running Intelligence process.

The analytical dataset is every applicable sensor and actuator in the
selected vCPPS scope and the selected time window. Optional Influx event
tables are not that dataset. The label follows the backend that will
actually be queried. Timescale wins when it is configured.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Tuple

_REPO_ROOT = Path(__file__).resolve().parents[2]


def influx_event_tables_allowed(timescale_configured: bool) -> bool:
    """Optional Influx event tables stay out of a Timescale run.

    The analytical set is every applicable sensor and actuator in the
    selected window. Chunking does not add a second database.
    """
    return not bool(timescale_configured)


def source_fields_for_backend(backend: str) -> Tuple[str, str]:
    token = str(backend or "").strip().lower()
    if token == "timescale":
        return "live_timescale", "Timescale"
    if token == "influx":
        return "live_influx", "Influx"
    return "fallback", "unavailable"


def _model_file_present(folder: str) -> bool:
    root = _REPO_ROOT / "models" / "live" / folder
    return (root / "trained_model.pkl").is_file() and (root / "scaler.pkl").is_file()


def build_telemetry_access_inventory(
    *,
    backend: str,
    timescale_configured: bool,
    influx_configured: bool,
) -> Dict[str, Any]:
    """Classify the telemetry paths this process will actually use.

    Slide 13 asks for the matrix from the running service. No secrets.
    """
    active = str(backend or "none").strip().lower() or "none"
    event_tables = "skipped" if not influx_event_tables_allowed(timescale_configured) else (
        "active_runtime" if influx_configured else "not_configured"
    )
    driver = {
        "timescale": "psycopg Timescale SQL",
        "influx": "InfluxDB 3 SQL",
        "none": "none",
    }.get(active, active)
    datastore = {
        "timescale": "tenant schema sensor_telemetry",
        "influx": "INFLUX_TELEMETRY_TABLE or iox.sensor",
        "none": "unconfigured",
    }.get(active, active)

    def path(module: str, callable_name: str, classification: str, dataset: str) -> Dict[str, str]:
        uses_driver = classification in {"active_runtime", "reference_check"}
        return {
            "module": module,
            "callable": callable_name,
            "driver": driver if uses_driver else "none",
            "datastore": datastore if uses_driver else "n/a",
            "classification": classification,
            "dataset": dataset,
        }

    return {
        "backend": active,
        "timescaleConfigured": bool(timescale_configured),
        "influxConfigured": bool(influx_configured),
        "influxEventTables": event_tables,
        "analyticalDataset": "Every unique sensor and actuator id on the selected vCPPS for the selected time window. A machine selection narrows that set. Chunking does not drop signals.",
        "models": {
            "anomaly": "present" if _model_file_present("anomaly") else "unavailable",
            "forecast": "present" if _model_file_present("forecast") else "unavailable",
            "pdm": "present" if _model_file_present("pdm") else "unavailable",
        },
        "paths": [
            path(
                "GET /api/telemetry-window",
                "get_telemetry_window",
                "active_runtime",
                "Whole-plant row count for the form window, sensors and actuators.",
            ),
            path(
                "GET /api/telemetry-signal-stats",
                "query_signal_stats",
                "reference_check",
                "One signal, for a Grafana spot check. Not the analytical boundary.",
            ),
            path(
                "run compute / spark materializer",
                "query_sensor_telemetry_batched",
                "active_runtime",
                "Sensors and actuators in time and machine batches for the selected window. Closed start/end required. Raw resolution. Caps warn, they do not drop rows.",
            ),
            path(
                "spark materializer event tables",
                "iox.states, iox.faults_events, iox.plc_exec_trace, iox.bp_ambp_observations",
                "skipped_not_analytical_dataset" if event_tables == "skipped" else event_tables,
                "Not the sensor and actuator set.",
            ),
            {
                "module": "GET /api/plant-hierarchy/v2",
                "callable": "vCPPS document process areas",
                "driver": "MongoDB document",
                "datastore": "vcpps payload.data.processAreas",
                "classification": "active_runtime",
                "dataset": "Document scope. Timescale is scanned only when the document has no process areas.",
            },
            {
                "module": "label inputs",
                "callable": "_load_label_inputs",
                "driver": "none",
                "datastore": "n/a",
                "classification": "dead_code_guarded",
                "dataset": "Not called by the run. Influx queries are skipped when Timescale is configured.",
            },
        ],
        "gatewayTimeouts": [
            {
                "id": "2026-10-13T10:11:06Z",
                "evidence": "Browser capture. POST /api/modeling-context waited 60s and nginx/1.27.3 returned 504.",
                "classification": "The public proxy closed the request while compute still ran inside that POST.",
                "mitigation": "Save returns immediately. Compute continues as a background job on the same run id.",
            },
            {
                "id": "video-large-row-count",
                "evidence": "Earlier recording showed a large available-row count beside a 504. That request was not in the 13 Oct capture.",
                "classification": "Same request-budget failure. Not a reason to drop signals from the window.",
                "mitigation": "Same save and compute split. The analytical set stays the selected window.",
            },
        ],
        "boundedQuery": {
            "scl07": "Tenant schema + vcpps_id + optional machine/signal IN-lists + closed UTC window on Timescale SQL. Batched compute refuses a missing window.",
            "scl08": "Time partitions (TELEMETRY_TIME_PARTITION_HOURS, default 1h) and machine/signal batches. cancel() between partitions. Row/byte caps warn; they do not truncate the analytical set.",
            "scl09": "Compute reads resolution=raw. DISTINCT/COUNT aggregates are only used for SKU discovery and the form window count.",
            "scl10": "Each partition records durationMs, rows, estimatedBytes. TELEMETRY_EXPLAIN=1 adds EXPLAIN text on /api/telemetry-signal-stats.",
            "scl11": "COUNT and DISTINCT sku helpers use an in-process cache keyed by tenant schema, plant, purpose, window, revision. Raw frames are not cached.",
            "models": "A-G03 trained_model.pkl / scaler.pkl stay with the model track. This contract does not train or ship those files.",
        },
    }
