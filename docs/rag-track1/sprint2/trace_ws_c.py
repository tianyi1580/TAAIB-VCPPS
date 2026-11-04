"""Run AgenticService handlers locally on a synthetic request and record which rag/agentic_* functions execute.

No network: socket connections are refused. No file or database writes. Local code evidence only, not production.
"""
import asyncio
import collections
import json
import os
import socket
import sys

BACKEND = sys.argv[1]
sys.path.insert(0, BACKEND)
for k in ("LLM_API_URL", "LLM_API_TOKEN", "MONGODB_URI", "MONGO_URI", "TIMESCALE_HOST", "TIMESCALE_PASSWORD"):
    os.environ.pop(k, None)


def refuse(*a, **k):
    raise OSError("network disabled for this trace")


socket.socket.connect = refuse
socket.create_connection = refuse

from app.agentic_service import AgenticService  # noqa: E402

hits = collections.Counter()
TARGET = os.path.join("app", "rag") + os.sep


def prof(frame, event, arg):
    if event == "call":
        fn = frame.f_code.co_filename
        if TARGET in fn and "agentic_" in os.path.basename(fn):
            slf = frame.f_locals.get("self")
            qual = (type(slf).__name__ + "." if slf is not None else "") + frame.f_code.co_name
            hits[(os.path.basename(fn), qual)] += 1


TELEMETRY = {"P1M1S1": [1.0, 2.0, 2.5, 9.0, 2.2]}
COMMON = dict(
    tenant_id="tenant-a", plant_id="line-01", machine_ids=["P1M1"], time_window_start="2026-10-01T00:00:00Z",
    time_window_end="2026-10-01T01:00:00Z", sku="SKU1", telemetry_data=TELEMETRY,
    model_outputs={"anomaly": {"score": 0.2}}, aas_context={"assets": [{"id": "P1M1", "name": "Press"}]},
    grasp_rl_artifacts={"selected_features": ["P1M1S1"]},
)


async def run():
    svc = AgenticService()
    out = {}
    out["explain"] = await svc.handle_explain_request(
        user_question="Why did machine P1M1 show a pressure anomaly in this window?", modeling_goals=["throughput"],
        human_in_loop_enabled=False, **COMMON)
    out["recommend"] = await svc.handle_recommend_request(
        user_question="What should we adjust on machine P1M1 to improve throughput?", goal="throughput", **COMMON)
    out["draft_logic"] = await svc.handle_draft_logic_request(
        user_question="Draft logic to reduce pressure spikes on machine P1M1", goal="reduce spikes", **COMMON)
    return out


sys.setprofile(prof)
try:
    results = asyncio.run(run())
finally:
    sys.setprofile(None)

report = collections.defaultdict(list)
for (fn, qual), n in sorted(hits.items()):
    report[fn].append(f"{qual} x{n}")
for fn, items in sorted(report.items()):
    print(f"{fn}: {len(items)} functions")
    for i in items:
        print("   ", i)
print("\nresponse keys:", {k: sorted(v.keys())[:8] for k, v in results.items()})
print("statuses:", {k: (v.get("status"), v.get("success")) for k, v in results.items()})
print("\nNOT executed module classes check:")
for name, needle in [("Director", "AgenticDirector."), ("Director stages", "Stage."), ("Helpers", "agentic_helpers.py"),
                     ("Utils", "agentic_helpers_utils.py"), ("StoryGame", "agentic_storygame.py")]:
    n = sum(c for (f, q), c in hits.items() if (needle in q or needle == f) and not q.endswith("__init__") and "__post_init__" not in q and "setup_handlers" not in q and "<" not in q)
    print(f"  {name}: {n} calls")
