#!/usr/bin/env python3
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MOD = ROOT / "frontend/src/modules/five-source-workbench"

required = [
    "FiveSourceWorkbench.vue",
    "components/ContextHeader.vue",
    "components/SourceStatusGrid.vue",
    "components/OrchestrationFlow.vue",
    "components/WhySourcesPanel.vue",
    "components/ExecutionTraceTimeline.vue",
    "components/EvidenceInspector.vue",
    "components/SourceDecisionTable.vue",
    "components/ReplayAuditPanel.vue",
    "components/SourceReadinessPanel.vue",
    "components/PolicyAdminPanel.vue",
    "components/GapPolicyPanel.vue",
    "components/AnswerEvidencePanel.vue",
    "development/DemoWorkbenchApi.ts",
    "development/WorkbenchDemoHost.vue",
    "integration/module.ts",
    "styles/tokens.css",
    "styles/workbench.css",
]

missing = [p for p in required if not (MOD / p).exists()]
if missing:
    raise SystemExit(f"Missing required CP03 files: {missing}")

vue_files = list(MOD.rglob("*.vue"))
for path in vue_files:
    text = path.read_text(encoding="utf-8")
    if "<template>" not in text:
        raise SystemExit(f"Vue SFC has no template: {path}")
    if "<script setup lang=\"ts\">" not in text:
        raise SystemExit(f"Vue SFC has no TypeScript script-setup block: {path}")

all_text = "\n".join(p.read_text(encoding="utf-8") for p in MOD.rglob("*") if p.is_file())
for forbidden in [
    r"Bearer\s+[A-Za-z0-9._-]{16,}",
    r"password\s*[:=]\s*['\"][^'\"]+",
    r"connection_string\s*[:=]\s*['\"][^'\"]+",
]:
    if re.search(forbidden, all_text, flags=re.I):
        raise SystemExit(f"Potential secret-like material matched: {forbidden}")

# This seed must not bake in source service URLs. API calls remain relative to the
# workbench mount path and are configurable through WorkbenchApi options.
for path in MOD.rglob("*.ts"):
    text = path.read_text(encoding="utf-8")
    if re.search(r"https?://", text):
        raise SystemExit(f"Hard-coded external URL found in frontend seed: {path}")

root_text = (MOD / "FiveSourceWorkbench.vue").read_text(encoding="utf-8")
for token in [
    "ContextHeader", "SourceStatusGrid", "OrchestrationFlow", "WhySourcesPanel",
    "ExecutionTraceTimeline", "EvidenceInspector", "SourceDecisionTable",
    "ReplayAuditPanel", "SourceReadinessPanel", "PolicyAdminPanel"
]:
    if token not in root_text:
        raise SystemExit(f"Root workbench does not wire required component: {token}")

print(f"CP03 frontend static validation PASS: {len(vue_files)} Vue SFCs checked")
