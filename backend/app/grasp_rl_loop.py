from __future__ import annotations

import json
import math
import os
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

_STATE_PATH = Path(__file__).resolve().parents[1] / "runtime_data" / "grasp_rl_loop_state.json"


@dataclass
class Candidate:
    policy_id: str
    params: Dict[str, float]
    expected_improvement: Dict[str, float]
    objective_score: float
    constraints: Dict[str, Any]
    rationale: str


def _load_state() -> Dict[str, Any]:
    if not _STATE_PATH.exists():
        return {"version": "1.0", "contexts": {}}
    try:
        payload = json.loads(_STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {"version": "1.0", "contexts": {}}
    if not isinstance(payload, dict):
        return {"version": "1.0", "contexts": {}}
    payload.setdefault("version", "1.0")
    payload.setdefault("contexts", {})
    if not isinstance(payload["contexts"], dict):
        payload["contexts"] = {}
    return payload


def _save_state(payload: Dict[str, Any]) -> None:
    _STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    _STATE_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        num = float(value)
    except Exception:
        return default
    if math.isnan(num) or math.isinf(num):
        return default
    return num


def _base_param_space(regime: str) -> Dict[str, Tuple[float, float]]:
    if regime == "bad":
        return {
            "throughput_step_pct": (0.5, 2.5),
            "hold_minutes": (8.0, 20.0),
            "sensitivity": (0.15, 0.45),
            "quality_floor_pct": (96.0, 99.0),
        }
    if regime == "degraded":
        return {
            "throughput_step_pct": (1.0, 4.0),
            "hold_minutes": (6.0, 15.0),
            "sensitivity": (0.20, 0.60),
            "quality_floor_pct": (95.5, 98.5),
        }
    return {
        "throughput_step_pct": (1.5, 6.0),
        "hold_minutes": (4.0, 12.0),
        "sensitivity": (0.30, 0.75),
        "quality_floor_pct": (95.0, 98.0),
    }


def _predict_candidate_effect(
    *,
    regime: str,
    params: Dict[str, float],
    kpi_proxy: Dict[str, float],
    anomaly_pressure: float,
    avg_health: float,
) -> Dict[str, float]:
    throughput = _safe_float(kpi_proxy.get("throughput"), 0.0)
    quality = _safe_float(kpi_proxy.get("quality_yield"), 95.0)
    downtime = _safe_float(kpi_proxy.get("downtime_minutes"), 0.0)

    step = _safe_float(params["throughput_step_pct"])
    hold = _safe_float(params["hold_minutes"])
    sensitivity = _safe_float(params["sensitivity"])
    quality_floor = _safe_float(params["quality_floor_pct"])

    regime_gain = {"good": 1.0, "degraded": 0.72, "bad": 0.42}.get(regime, 0.70)
    health_factor = _clamp(avg_health, 0.1, 1.0)
    anomaly_penalty = _clamp(anomaly_pressure, 0.0, 1.0)

    throughput_pct = step * regime_gain * (0.85 + 0.3 * health_factor) * (1.0 - 0.45 * anomaly_penalty)
    throughput_pct *= (12.0 / (hold + 6.0))
    throughput_pct = _clamp(throughput_pct, 0.0, 12.0)

    quality_delta = -0.04 * step * (0.8 + anomaly_penalty)
    quality_delta += 0.03 * (quality_floor - 95.0)
    quality_delta -= 0.10 * max(0.0, sensitivity - 0.55)
    quality_delta = _clamp(quality_delta, -1.4, 0.6)

    downtime_delta_pct = -2.0 * sensitivity * (0.5 + health_factor) + 1.3 * anomaly_penalty
    downtime_delta_pct = _clamp(downtime_delta_pct, -9.0, 6.0)

    energy_delta_pct = 0.28 * step - 0.22 * sensitivity + 0.05 * anomaly_penalty
    energy_delta_pct = _clamp(energy_delta_pct, -4.0, 5.0)

    projected_quality = quality + quality_delta
    projected_downtime = downtime * (1.0 + downtime_delta_pct / 100.0)
    projected_throughput = throughput * (1.0 + throughput_pct / 100.0)

    return {
        "throughput_pct": round(float(throughput_pct), 4),
        "quality_delta_pct": round(float(quality_delta), 4),
        "downtime_delta_pct": round(float(downtime_delta_pct), 4),
        "energy_delta_pct": round(float(energy_delta_pct), 4),
        "projected_throughput": round(float(projected_throughput), 4),
        "projected_quality": round(float(projected_quality), 4),
        "projected_downtime": round(float(projected_downtime), 4),
    }


def _objective(
    effects: Dict[str, float],
    *,
    quality_floor: float,
    quality_now: float,
) -> float:
    throughput_term = effects["throughput_pct"] * 1.6
    quality_term = effects["quality_delta_pct"] * 2.8
    downtime_term = (-effects["downtime_delta_pct"]) * 1.1
    energy_term = (-effects["energy_delta_pct"]) * 0.35

    floor_violation = max(0.0, quality_floor - (quality_now + effects["quality_delta_pct"]))
    penalty = floor_violation * 12.0
    return float(throughput_term + quality_term + downtime_term + energy_term - penalty)


def _grasp_candidates(
    *,
    seed: int,
    regime: str,
    kpi_proxy: Dict[str, float],
    anomaly_pressure: float,
    avg_health: float,
    n_iterations: int,
    rcl_size: int,
) -> List[Candidate]:
    rng = random.Random(seed)
    space = _base_param_space(regime)
    quality_now = _safe_float(kpi_proxy.get("quality_yield"), 95.0)

    all_candidates: List[Candidate] = []
    for idx in range(max(n_iterations, 8)):
        local_pool: List[Candidate] = []
        for probe in range(14):
            params = {
                name: rng.uniform(bounds[0], bounds[1])
                for name, bounds in space.items()
            }
            effects = _predict_candidate_effect(
                regime=regime,
                params=params,
                kpi_proxy=kpi_proxy,
                anomaly_pressure=anomaly_pressure,
                avg_health=avg_health,
            )
            score = _objective(effects, quality_floor=params["quality_floor_pct"], quality_now=quality_now)
            policy_id = f"policy_{regime}_{idx:02d}_{probe:02d}"
            constraints = {
                "quality_min_pct": round(float(params["quality_floor_pct"]), 2),
                "requires_human_approval": True,
                "simulation_precheck_required": True,
                "max_step_pct": round(float(params["throughput_step_pct"]), 2),
            }
            local_pool.append(
                Candidate(
                    policy_id=policy_id,
                    params={k: round(float(v), 4) for k, v in params.items()},
                    expected_improvement=effects,
                    objective_score=score,
                    constraints=constraints,
                    rationale=(
                        f"Rule-based heuristic candidate for regime={regime} balancing throughput, quality, downtime, and energy under quality floor {constraints['quality_min_pct']}%."
                    ),
                )
            )

        local_pool.sort(key=lambda item: item.objective_score, reverse=True)
        top = local_pool[: max(rcl_size, 1)]
        if not top:
            continue
        chosen = rng.choice(top)
        all_candidates.append(chosen)

    # Deduplicate by rounded parameter tuple and keep best score.
    dedup: Dict[str, Candidate] = {}
    for candidate in all_candidates:
        key = json.dumps(candidate.params, sort_keys=True)
        existing = dedup.get(key)
        if existing is None or candidate.objective_score > existing.objective_score:
            dedup[key] = candidate

    ranked = sorted(dedup.values(), key=lambda item: item.objective_score, reverse=True)
    for rank, candidate in enumerate(ranked, start=1):
        candidate.policy_id = f"policy_{regime}_{rank:02d}"
    return ranked[:10]


def _context_key(
    *,
    tenant: str,
    vcpps: str,
    stream: str,
    regime: str,
    sku_values: List[str],
) -> str:
    sku_key = "|".join(sorted([str(item).strip().lower() for item in sku_values if str(item).strip()])) or "none"
    return f"tenant={tenant}|vcpps={vcpps}|stream={stream}|regime={regime}|sku={sku_key}"


def _reward_from_transition(prev_obs: Dict[str, Any], current_obs: Dict[str, Any]) -> float:
    prev_throughput = _safe_float(prev_obs.get("throughput"), 0.0)
    cur_throughput = _safe_float(current_obs.get("throughput"), 0.0)
    prev_quality = _safe_float(prev_obs.get("quality_yield"), 95.0)
    cur_quality = _safe_float(current_obs.get("quality_yield"), 95.0)
    prev_downtime = _safe_float(prev_obs.get("downtime_minutes"), 0.0)
    cur_downtime = _safe_float(current_obs.get("downtime_minutes"), 0.0)

    throughput_delta_pct = 0.0 if prev_throughput <= 1e-9 else ((cur_throughput - prev_throughput) / prev_throughput) * 100.0
    quality_delta = cur_quality - prev_quality
    downtime_delta_pct = 0.0 if prev_downtime <= 1e-9 else ((cur_downtime - prev_downtime) / prev_downtime) * 100.0

    reward = 1.5 * throughput_delta_pct + 3.2 * quality_delta - 0.7 * downtime_delta_pct
    return float(_clamp(reward, -80.0, 80.0))


def _choose_policy(
    *,
    candidates: List[Candidate],
    q_values: Dict[str, float],
    counts: Dict[str, int],
    epsilon: float,
    ucb_scale: float,
    seed: int,
) -> Tuple[Candidate, Dict[str, Any]]:
    rng = random.Random(seed)
    total_pulls = max(sum(int(v) for v in counts.values()), 1)

    scored: List[Tuple[float, Candidate, Dict[str, float]]] = []
    for candidate in candidates:
        pid = candidate.policy_id
        q = _safe_float(q_values.get(pid), 0.0)
        n = max(int(counts.get(pid, 0)), 0)
        bonus = ucb_scale * math.sqrt(math.log(total_pulls + 1.0) / (n + 1.0))
        prior = 0.08 * candidate.objective_score
        blended = q + bonus + prior
        scored.append((blended, candidate, {"q_value": q, "ucb_bonus": bonus, "prior_score": prior, "pulls": float(n)}))

    scored.sort(key=lambda item: item[0], reverse=True)
    explore = rng.random() < epsilon
    if explore:
        chosen_score, chosen_candidate, components = rng.choice(scored[: max(3, min(5, len(scored)))])
        mode = "explore"
    else:
        chosen_score, chosen_candidate, components = scored[0]
        mode = "exploit"

    trace = {
        "selection_mode": mode,
        "epsilon": epsilon,
        "ucb_scale": ucb_scale,
        "selected_blended_score": round(float(chosen_score), 6),
        "selected_components": {k: round(float(v), 6) for k, v in components.items()},
        "candidate_ranking": [
            {
                "policy_id": item[1].policy_id,
                "blended_score": round(float(item[0]), 6),
                "q_value": round(float(item[2]["q_value"]), 6),
                "ucb_bonus": round(float(item[2]["ucb_bonus"]), 6),
                "prior_score": round(float(item[2]["prior_score"]), 6),
                "pulls": int(item[2]["pulls"]),
            }
            for item in scored[:6]
        ],
    }
    return chosen_candidate, trace


def _is_missing_kpi(value: Any) -> bool:
    if value is None or isinstance(value, bool):
        return True
    try:
        num = float(value)
    except Exception:
        return True
    return math.isnan(num) or math.isinf(num)


def optimize_grasp_rl_recommendations(
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
    regime: str,
    sku_values: List[str],
    kpi_proxy: Dict[str, Any],
    maintenance_items: List[Dict[str, Any]],
    anomaly_pressure: float,
    feature_importance: Dict[str, float],
    missing_inputs: Optional[List[str]] = None,
) -> Dict[str, Any]:
    missing: List[str] = [str(item) for item in (missing_inputs or []) if str(item).strip()]
    for required_key in ("throughput", "quality_yield", "downtime_minutes"):
        if required_key not in missing and _is_missing_kpi(kpi_proxy.get(required_key)):
            missing.append(required_key)
    if missing or regime == "unavailable":
        if not missing:
            missing = ["regime"]
        reason_text = f"Required KPI inputs unavailable: {', '.join(missing)}"
        return {
            "status": "unavailable",
            "provenance_mode": "rule_based_heuristic",
            "reason": "missing_required_kpi_inputs",
            "missing_inputs": missing,
            "degraded_reason": reason_text,
            "policy_candidates": [],
            "selected_policy": None,
            "control_mode": "recommendation_only",
            "safety_constraints": [
                "requires_human_approval",
                "simulation_precheck_required",
                "bounded_step_only",
                "no_direct_factory_control",
            ],
            "evidence": [
                f"Rule-based heuristic policy evaluation skipped because required KPI inputs are unavailable: {', '.join(missing)}."
            ],
        }

    seed = int(abs(hash(f"{run_id}|{tenant}|{vcpps}|{stream}|{regime}")) % (2**31 - 1))
    avg_health = 0.82
    if maintenance_items:
        scores = [_safe_float(item.get("healthScore"), 0.0) for item in maintenance_items]
        if scores:
            avg_health = float(sum(scores) / len(scores))

    n_iterations = int(os.getenv("GRASP_ITERATIONS", "36"))
    rcl_size = int(os.getenv("GRASP_RCL_SIZE", "4"))
    epsilon = float(os.getenv("RL_EPSILON", "0.18"))
    ucb_scale = float(os.getenv("RL_UCB_SCALE", "1.35"))

    candidates = _grasp_candidates(
        seed=seed,
        regime=regime,
        kpi_proxy=kpi_proxy,
        anomaly_pressure=anomaly_pressure,
        avg_health=avg_health,
        n_iterations=n_iterations,
        rcl_size=rcl_size,
    )
    if not candidates:
        return {
            "status": "unavailable",
            "provenance_mode": "rule_based_heuristic",
            "reason": "no_grasp_candidates",
            "missing_inputs": [],
            "degraded_reason": "No heuristic candidates generated.",
            "policy_candidates": [],
            "selected_policy": None,
            "control_mode": "recommendation_only",
            "safety_constraints": ["requires_human_approval", "simulation_precheck_required"],
        }

    context_key = _context_key(tenant=tenant, vcpps=vcpps, stream=stream, regime=regime, sku_values=sku_values)
    state = _load_state()
    contexts = state.setdefault("contexts", {})
    ctx_state = contexts.setdefault(
        context_key,
        {
            "q_values": {},
            "counts": {},
            "last_selected_policy_id": None,
            "last_observed": None,
            "history": [],
        },
    )

    q_values = ctx_state.setdefault("q_values", {})
    counts = ctx_state.setdefault("counts", {})
    history = ctx_state.setdefault("history", [])

    update_trace: Dict[str, Any] = {"updated": False}
    last_selected = ctx_state.get("last_selected_policy_id")
    last_observed = ctx_state.get("last_observed")
    current_obs = {
        "throughput": _safe_float(kpi_proxy.get("throughput"), 0.0),
        "quality_yield": _safe_float(kpi_proxy.get("quality_yield"), 95.0),
        "downtime_minutes": _safe_float(kpi_proxy.get("downtime_minutes"), 0.0),
        "run_id": run_id,
        "timestamp_utc": pd.Timestamp.now(tz="UTC").isoformat(),
    }
    if isinstance(last_observed, dict) and isinstance(last_selected, str) and last_selected:
        reward = _reward_from_transition(last_observed, current_obs)
        old_q = _safe_float(q_values.get(last_selected), 0.0)
        old_n = max(int(counts.get(last_selected, 0)), 0)
        new_n = old_n + 1
        alpha = 1.0 / float(new_n)
        new_q = old_q + alpha * (reward - old_q)
        q_values[last_selected] = round(float(new_q), 6)
        counts[last_selected] = int(new_n)
        update_trace = {
            "updated": True,
            "policy_id": last_selected,
            "reward": round(float(reward), 6),
            "old_q": round(float(old_q), 6),
            "new_q": round(float(new_q), 6),
            "old_count": int(old_n),
            "new_count": int(new_n),
        }

    selected, selection_trace = _choose_policy(
        candidates=candidates,
        q_values=q_values,
        counts=counts,
        epsilon=epsilon,
        ucb_scale=ucb_scale,
        seed=seed + 7919,
    )

    ctx_state["last_selected_policy_id"] = selected.policy_id
    ctx_state["last_observed"] = current_obs
    history.append(
        {
            "run_id": run_id,
            "regime": regime,
            "selected_policy_id": selected.policy_id,
            "selection_mode": selection_trace.get("selection_mode"),
            "kpi": current_obs,
            "rl_update": update_trace,
        }
    )
    ctx_state["history"] = history[-40:]
    _save_state(state)

    candidate_payload = [
        {
            "policy_id": c.policy_id,
            "provenance_mode": "rule_based_heuristic",
            "description": (
                f"Bounded step {c.params['throughput_step_pct']:.2f}% with hold {c.params['hold_minutes']:.1f}m, sensitivity {c.params['sensitivity']:.2f}."
            ),
            "expected_improvement": {
                "throughput_pct": c.expected_improvement["throughput_pct"],
                "quality_delta_pct": c.expected_improvement["quality_delta_pct"],
                "energy_delta_pct": c.expected_improvement["energy_delta_pct"],
                "downtime_delta_pct": c.expected_improvement["downtime_delta_pct"],
            },
            "constraints": c.constraints,
            "objective_score": round(float(c.objective_score), 6),
            "rationale": c.rationale,
            "grasp_params": c.params,
        }
        for c in candidates
    ]

    top_features = sorted(feature_importance.items(), key=lambda item: float(item[1]), reverse=True)[:6]
    evidence = [
        "Provenance: rule_based_heuristic (bounded heuristic parameter search with contextual bandit scoring; not a validated offline RL model).",
        f"Regime context: {regime}",
        f"Observed throughput={current_obs['throughput']:.2f} units/hr, quality={current_obs['quality_yield']:.2f}%, downtime={current_obs['downtime_minutes']:.2f} min.",
        f"Heuristic search evaluated {n_iterations} parameter samples and kept {len(candidate_payload)} constrained candidates.",
        f"Heuristic bandit scorer selected {selected.policy_id} via {selection_trace.get('selection_mode')} with contextual Q/UCB scoring.",
    ]
    if top_features:
        evidence.append(
            "Top condition features: " + ", ".join(f"{name} ({float(score):.3f})" for name, score in top_features)
        )
    if update_trace.get("updated"):
        evidence.append(
            f"Heuristic bandit update: policy {update_trace['policy_id']} reward {update_trace['reward']:+.3f}, Q {update_trace['old_q']:.3f}->{update_trace['new_q']:.3f}."
        )

    selected_payload = next((item for item in candidate_payload if item["policy_id"] == selected.policy_id), None)

    return {
        "status": "available",
        "provenance_mode": "rule_based_heuristic",
        "missing_inputs": [],
        "degraded_reason": None,
        "control_mode": "recommendation_only",
        "context_key": context_key,
        "grasp_iterations": n_iterations,
        "rl_algorithm": "contextual_bandit_ucb_heuristic",
        "rl_update": update_trace,
        "rl_selection_trace": selection_trace,
        "policy_candidates": candidate_payload,
        "selected_policy": selected_payload,
        "safety_constraints": [
            "requires_human_approval",
            "simulation_precheck_required",
            "bounded_step_only",
            "no_direct_factory_control",
        ],
        "evidence": evidence,
    }
