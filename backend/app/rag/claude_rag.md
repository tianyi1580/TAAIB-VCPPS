Claude.md: Backend Intelligence Layer (Agentic RAG)

This document serves as the implementation guide for the Backend GenAI workstream, utilizing the Agentic Orchestration Framework as defined in the TAAIB-vCPPS Platform Guide.

1. MISSION & "DEFINITION OF DONE"

The backend must deliver a governed, AAS-grounded, model-assisted GenAI capability that answers operator questions and produces actionable outputs (Human + Machine logic templates) without hallucinations [1.2.1].

Capstone Acceptance Tests:

Demo A (Explain): Cite assets, telemetry, and AAS constraints for throughput drops [1.2.2].

Demo B (Recommend): Provide options + tradeoffs + safety/quality constraints [1.2.2].

Demo C (Draft Logic): Generate a structured PLC logic template with explicit triggers and interlocks [1.2.2].

2. THE 7-MODULE ORCHESTRATION LAYER

Module 1: AgenticBuckets (State & Memory Controller)

Tech: MongoDB with tenant-scoped keys.

Requirements: Single source of truth for the "live job" state.

Contents: Must store tenant, role, plant/machine IDs, time windows, retrieved evidence (AAS, telemetry, GRASP+RL), and audit trail pointers [1.5.1].

Mandate: Implement TTL (Time-To-Live) for stale sessions to ensure context safety and isolation [1.5.1].

Module 2: AgenticDirector (The Orchestrator / State Machine)

Requirement: Implement a deterministic stage progression [1.5.2]:

Intake: Request classification.

Scope: Resolve missing context (plant/line/machine/window).

Evidence Plan: Determine tool needs.

Retrieve & Summarize: Via Helpers + Booster.

Reason: Governed LLM inference.

Enforce: Final safety check.

Publish: Push to review queue [1.6.1].

Module 3: AgenticBooster (Context Builder + Evidence Compressor)

Requirement: Prepare the prompt package.

Logic: Slice AAS to relevant assets only, compress telemetry into statistical summaries, and inject GRASP+RL artifacts (regimes, feature importance) [1.5.3].

Module 4: AgenticEnforcement (Governance & Safety)

Requirement: Act as the final gatekeeper [1.5.4].

Enforcement Rules: - RBAC/Tenant validation.

Schema compliance for JSON/Logic templates.

No evidence, no action rule.

Safety check: Ensure no unbounded actuator commands [1.5.4].

Module 5: AgenticHelpers (Tool Layer / Data Access)

Requirement: Deterministic, testable "tools" [1.5.5].

Required Tools:

AAS Tools: getAssetDetails, getBPDefinitions (Behavior Profile), getAMBPDefinitions.

Telemetry Tools: getTelemetryWindow, summarizeTelemetry.

Model Tools: Fetch anomaly/forecast outputs from Workstream A.

GRASP+RL Integration: Retrieve regime segmentation and policy insights.

Module 6 & 7: Utils & StoryGame

Utils: Centralize JSON validation, ID normalization, and prompt injection resistance [1.5.6].

StoryGame: Manage user-facing flow, minimal clarifying questions, and continuity across turns [1.5.7].

3. MANDATORY UPSTREAM INTEGRATION (GRASP + RL)

The backend must not "reinvent" intelligence. It must retrieve and explain artifacts produced by Workstream A [1.8]:

Regime Segmentation: "Good run vs. bad run" operating modes.

Feature Sets: Sensors that matter most for maintenance/throughput.

Policy Candidates: Suggested parameter adjustments under constraints.

4. OUTPUT CONTRACTS [1.7]

Human Output (Explain/Recommend)

Must include: What/Where/When, Evidence summary (telemetry + GRASP insights), Ranked causes, Confidence, and Assumptions.

Machine-Ready Output (Draft No-Code PLC Logic Template)

Strict Requirement: No freeform control logic.

Fields: Target machines, Bounded sensor triggers, Bounded actuator actions, Timing rules (debounce/dwell), Rollback conditions, and Safety interlocks.