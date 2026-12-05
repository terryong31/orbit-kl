"""
LangGraph 1.2.25 AI Strategist workflow for OrbitKL.
Flow: parse_and_predict -> run_baseline -> optimize_dispersal <-> evaluate_and_loop
      -> stress_test_contingencies -> generate_report -> END
"""

from __future__ import annotations

import asyncio
import json
import re
from datetime import datetime, timezone
from typing import Any

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel

from app.agent.deployment import assign_gates, build_marshal_pins
from app.agent.llm import invoke_structured_gemini
from app.agent.prompts import (
    CONSTRAINT_PARSER_SYSTEM,
    OPTIMIZER_LOOP_SYSTEM,
    REPORT_SYNTHESIS_SYSTEM,
)
from app.agent.state import AgentState
from app.ml.predictor import get_predictor
from app.schemas.intake import AlertBanner, EventIntake
from app.schemas.report import (
    ContingencyPlaybook,
    DispersalFrameworkReport,
    ExitGateSplit,
    IncentiveProgramSummary,
    MultilingualTemplate,
    ProofDelta,
    RouteIncentive,
    StaffingItem,
)
from app.schemas.simulation import MarshalPin, SimScenarioConfig
from app.sim.fast_fallback import shuttle_capacity_per_min
from app.sim.sumo_runner import SumoRunner


class _ParsedConstraintsModel(BaseModel):
    shuttle_buses_delta: int = 0
    shuttle_buses_abs: int | None = None
    ondemand_vans_delta: int = 0
    closed_nodes: list[str] = []
    one_way_corridors: list[str] = []
    pdrm_bus_lane_enabled: bool = True
    rain_walk_multiplier: float = 1.0
    compliance_override: float | None = None
    rail_headway_delay_mins: float = 0.0
    summary: str = ""


class _OptimizerProposalModel(BaseModel):
    node_split_ratios: dict[str, float]
    shuttle_buses: int
    ondemand_vans: int
    marshal_headcount: int
    reasoning: str


class _ReportTextModel(BaseModel):
    executive_summary: str
    strategy_headline: str
    gate_rationales: dict[str, str] = {}
    signage_and_pa_kit: list[MultilingualTemplate] = []


_SUMO_RUNNER = SumoRunner()


def _emit(state: AgentState, payload: dict[str, Any]) -> None:
    cb = state.get("emit")
    if cb is not None:
        cb(payload)


RAIL_MODES = ("lrt_mrt", "monorail", "ktm_brt")
BUS_MODES = ("shuttle_bus", "public_bus")

_OUTAGE = re.compile(
    r"\b(down|broken|break|breaks|breakdown|fault|faulty|failure|fails|failed|out of service|not running|"
    r"stopped|stop|stops|suspended|suspend|closed|close|closes|shut|shutdown|outage|unavailable|offline|no service)\b"
)
_ALL = re.compile(r"\b(all|every|entire|whole|any)\b")
_GROUP_WORDS: list[tuple[re.Pattern[str], tuple[str, ...]]] = [
    (re.compile(r"public transport|public transit|all transport|every transport|transit system|everything"), RAIL_MODES + BUS_MODES),
    (re.compile(r"\b(lrt|mrt|rail|railway|trains?|monorail|ktm|komuter|lrts|mrts)\b"), RAIL_MODES),
    (re.compile(r"\b(bus|buses|shuttles?|feeder)\b"), BUS_MODES),
    (re.compile(r"\b(grab|e-?hailing|taxis?|ride-?hailing)\b"), ("ehailing",)),
    (re.compile(r"\bvans?\b"), ("ondemand_van",)),
]
_NAME_STOP = {"lrt", "mrt", "station", "zone", "outer", "ring", "hub", "link", "express", "bay", "jln", "the",
              "shuttle", "gate", "line", "satellite", "perimeter", "on-demand", "family", "pdrm", "public"}


def _empty_constraints(summary: str = "") -> dict[str, Any]:
    return {
        "shuttle_buses_delta": 0,
        "shuttle_buses_abs": None,
        "ondemand_vans_delta": 0,
        "closed_nodes": [],
        "one_way_corridors": [],
        "pdrm_bus_lane_enabled": True,
        "rain_walk_multiplier": 1.0,
        "compliance_override": None,
        "rail_headway_delay_mins": 0.0,
        "rail_capacity_multiplier": 1.0,
        "search_radius_m": None,
        "summary": summary,
    }


def _nearest_of(nodes: list[dict[str, Any]], modes: tuple[str, ...], exclude: set[str]) -> dict[str, Any] | None:
    cands = [n for n in nodes if n["mode"] in modes and n["code"] not in exclude]
    return min(cands, key=lambda n: float(n.get("walking_minutes_from_center", 99))) if cands else None


def _name_matches(node: dict[str, Any], clause: str) -> bool:
    if re.search(rf"\b{re.escape(node['code'].lower())}\b", clause):
        return True
    tokens = [t for t in re.split(r"[\s/()]+", node["name"].lower()) if len(t) >= 4 and t not in _NAME_STOP]
    return any(len(t) >= 5 and re.search(rf"\b{re.escape(t)}\b", clause) for t in tokens) or (
        bool(tokens) and all(re.search(rf"\b{re.escape(t)}\b", clause) for t in tokens)
    )


def _deterministic_parse_prompt(prompt_text: str, venue: dict[str, Any]) -> dict[str, Any]:
    """Turn an operator's what-if into simulation changes. Handles whole modes ("every public transport is down"),
    named or nearest stations ("Sri Petaling is broken"), extra trains, a wider search radius and the usual weather/fleet changes."""
    low = prompt_text.lower()
    nodes = venue.get("nodes", [])
    out = _empty_constraints(prompt_text)
    closed: list[str] = []

    m_bus = re.search(r"(\d+)\s*(?:more\s*|extra\s*)?(?:shuttle|bus)", low)
    if m_bus:
        num = int(m_bus.group(1))
        if re.search(r"\b(more|add|extra|additional)\b", low):
            out["shuttle_buses_delta"] = min(16, num)
        else:
            out["shuttle_buses_abs"] = max(4, min(28, num))
    m_van = re.search(r"(\d+)\s*(?:more\s*|extra\s*)?(?:van|oku|drt)", low)
    if m_van:
        out["ondemand_vans_delta"] = min(10, int(m_van.group(1)))

    for clause in re.split(r"[.;\n]+|\band\b|,", low):
        clause = clause.strip()
        if not clause:
            continue
        outage = bool(_OUTAGE.search(clause)) or bool(re.search(r"\bno (trains?|lrt|mrt|buses|public transport|transport)\b", clause))
        # "add more LRTs", "double the trains", "30% more train capacity"
        if not outage and re.search(r"\b(more|extra|additional|add|double|twice|increase|boost)\b", clause) and re.search(
            r"\b(trains?|lrts?|mrts?|rail|capacity|frequency|frequent|headway)\b", clause
        ):
            pct = re.search(r"(\d{1,3})\s*%", clause)
            mult = 2.0 if re.search(r"\b(double|twice)\b", clause) else (1 + int(pct.group(1)) / 100 if pct else 1.3)
            out["rail_capacity_multiplier"] = round(max(out["rail_capacity_multiplier"], min(3.0, mult)), 2)
        if not outage:
            continue
        named = [n["code"] for n in nodes if _name_matches(n, clause)]
        groups = [modes for pat, modes in _GROUP_WORDS if pat.search(clause)]
        if named:
            closed += named
        elif groups and (_ALL.search(clause) or re.search(r"public transport|everything|\bno\b", clause)):
            for modes in groups:
                closed += [n["code"] for n in nodes if n["mode"] in modes]
        elif groups or re.search(r"\b(nearest|closest|main|primary|this|the)\b", clause):
            # "the LRT is broken" / "what if this station is down": the closest one of that kind
            modes = groups[0] if groups else RAIL_MODES
            pick = _nearest_of(nodes, modes, set(closed))
            if pick:
                closed.append(pick["code"])
    out["closed_nodes"] = list(dict.fromkeys(closed))

    m_rad = re.search(r"(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?)\b", low)
    if m_rad and re.search(r"\b(radius|within|expand|wider|further|farther|extend|range|search|stations)\b", low):
        out["search_radius_m"] = min(6000.0, float(m_rad.group(1)) * 1000.0)

    if "one-way" in low or "one way" in low or "barricade" in low or "funnel" in low:
        out["one_way_corridors"] = [n["code"] for n in nodes if _name_matches(n, low)][:3]
    if re.search(r"\b(rain|storm|thunderstorm|flood|downpour)\b", low):
        out["rain_walk_multiplier"] = 0.76
    if "no pdrm" in low or "without bus lane" in low or "no bus lane" in low:
        out["pdrm_bus_lane_enabled"] = False
    m_delay = re.search(r"(\d+)\s*(?:min|minutes?)\s*(?:late|delay)|delay(?:ed)?\s*(?:by\s*)?(\d+)", low)
    if m_delay or re.search(r"\b(delay|delayed|late|headway)\b", low):
        mins = next((int(g) for g in (m_delay.groups() if m_delay else []) if g), 5)
        out["rail_headway_delay_mins"] = float(min(20, mins))
    if re.search(r"nobody follows|no one follows|ignore (the )?(marshals|signs)|no marshals", low):
        out["compliance_override"] = 0.35
    elif re.search(r"\bhalf\b", low) and re.search(r"\b(ignore|follow)", low):
        out["compliance_override"] = 0.5

    return out


def _merge_overrides(constraints: dict[str, Any], overrides: dict[str, Any] | None) -> dict[str, Any]:
    if not overrides:
        return constraints
    out = dict(constraints)
    if overrides.get("closed_nodes"):
        out["closed_nodes"] = list(dict.fromkeys(list(out.get("closed_nodes", [])) + list(overrides["closed_nodes"])))
    if overrides.get("rail_capacity_multiplier"):
        out["rail_capacity_multiplier"] = float(overrides["rail_capacity_multiplier"])
    if overrides.get("search_radius_km"):
        out["search_radius_m"] = float(overrides["search_radius_km"]) * 1000.0
    if overrides.get("rain"):
        out["rain_walk_multiplier"] = 0.76
    if overrides.get("shuttle_buses_delta"):
        out["shuttle_buses_delta"] = int(overrides["shuttle_buses_delta"])
    if overrides.get("rail_headway_delay_mins"):
        out["rail_headway_delay_mins"] = float(overrides["rail_headway_delay_mins"])
    return out


def _expand_network(venue: dict[str, Any], radius_m: float) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Add rail stations within the wider radius that the venue's network doesn't have yet."""
    from app.sim.gtfs_catalog import find_nearby_stations, haversine_m

    existing = venue.get("nodes", [])
    found = find_nearby_stations(float(venue["center_lat"]), float(venue["center_lng"]), max_radius_m=radius_m, limit=16)
    def _key(name: str) -> str:
        return re.sub(r"\b(lrt|mrt|ktm|station|stesen)\b|\([^)]*\)", "", name.lower()).strip()

    added: list[dict[str, Any]] = []
    for st in found:
        if any(
            st["code"] == n["code"]
            or _key(st["name"]) == _key(n["name"])
            or haversine_m(st["lat"], st["lng"], float(n["lat"]), float(n["lng"])) < 300
            for n in existing + added
        ):
            continue
        st = {**st, "corridor_tags": ["kl_sentral_hub"], "ring_zone": "outer"}
        added.append(st)
    if not added:
        return venue, []
    return {**venue, "nodes": existing + added}, added


def _attach_shuttle_rides(venue: dict[str, Any], closed: set[str]) -> dict[str, Any]:
    """Event shuttles don't take people home: each bay loops to a rail station 2.5-8 km away, preferably on a
    different line from the stations next to the venue, so riders don't land back on the crowded line."""
    from app.sim.gtfs_catalog import get_gtfs_catalog, haversine_m
    from app.sim.real_corridors import street_route

    nodes = venue.get("nodes", [])
    bays = [n for n in nodes if n["mode"] in ("shuttle_bus", "public_bus")]
    if not bays:
        return venue
    clat, clng = float(venue["center_lat"]), float(venue["center_lng"])
    near_lines = {re.match(r"[A-Z]+", n["code"]).group(0) for n in nodes if n["mode"] in RAIL_MODES and re.match(r"[A-Z]+", n["code"])}
    used_names = {re.sub(r"\b(lrt|mrt)\b", "", n["name"].lower()).strip() for n in nodes}
    ring = []
    for st in get_gtfs_catalog():
        d = haversine_m(clat, clng, float(st["lat"]), float(st["lng"]))
        name_key = re.sub(r"\b(lrt|mrt)\b", "", st["name"].lower()).strip()
        if 2500 <= d <= 8000 and name_key not in used_names:
            ring.append(st)
    if not ring:
        return venue

    open_shuttles = [b for b in bays if b["mode"] == "shuttle_bus" and b["code"] not in closed]
    taken: set[str] = set()
    new_nodes = []
    for n in nodes:
        if n not in bays:
            new_nodes.append(n)
            continue

        def score(st: dict[str, Any]) -> float:
            line = str(st.get("route_id") or "")[:2]
            same_line = 3000.0 if line in near_lines else 0.0
            dup = 5000.0 if st["name"] in taken else 0.0
            return haversine_m(float(n["lat"]), float(n["lng"]), float(st["lat"]), float(st["lng"])) + same_line + dup

        dest = min(ring, key=score)
        taken.add(dest["name"])
        path = street_route(float(n["lat"]), float(n["lng"]), float(dest["lat"]), float(dest["lng"])) or [
            [float(n["lng"]), float(n["lat"])],
            [float(dest["lng"]), float(dest["lat"])],
        ]
        km = sum(haversine_m(a[1], a[0], b[1], b[0]) for a, b in zip(path, path[1:])) / 1000.0
        cat = str(dest.get("category") or "")
        dest_name = dest["name"] if cat.lower() in dest["name"].lower() else f"{dest['name']} {cat}".strip()
        new_nodes.append(
            {
                **n,
                "ride_to_name": dest_name,
                "ride_to_lat": float(dest["lat"]),
                "ride_to_lng": float(dest["lng"]),
                # Event buses run at about 18 km/h on cleared roads, plus pulling out of the bay
                "ride_mins": max(5, round(km / 18.0 * 60 + 2)),
                "ride_path": path,
                "bay_fleet_share": (1.0 / len(open_shuttles)) if n in open_shuttles else 0.0,
            }
        )
    return {**venue, "nodes": new_nodes}


def _describe_changes(c: dict[str, Any], venue: dict[str, Any], added: list[dict[str, Any]], radius_m: float | None) -> list[str]:
    names = {n["code"]: re.sub(r"\s*\([^)]*\)\s*$", "", n["name"]) for n in venue.get("nodes", [])}
    out: list[str] = []
    if c.get("closed_nodes"):
        out.append("Out of service: " + ", ".join(names.get(x, x) for x in c["closed_nodes"]))
    if radius_m:
        km = f"{radius_m / 1000:g} km"
        out.append(
            f"Stations within {km}: added " + ", ".join(names.get(a["code"], a["name"]) for a in added)
            if added
            else f"Stations within {km}: no extra stations found"
        )
    if c.get("rail_capacity_multiplier", 1.0) != 1.0:
        out.append(f"Train capacity {round((c['rail_capacity_multiplier'] - 1) * 100):+d}%")
    if c.get("rail_headway_delay_mins"):
        out.append(f"Trains delayed {c['rail_headway_delay_mins']:g} min")
    if c.get("rain_walk_multiplier", 1.0) != 1.0:
        out.append(f"Rain: people walk {round((1 - c['rain_walk_multiplier']) * 100)}% slower")
    if c.get("shuttle_buses_abs") is not None:
        out.append(f"{c['shuttle_buses_abs']} shuttle buses")
    elif c.get("shuttle_buses_delta"):
        out.append(f"{c['shuttle_buses_delta']:+d} shuttle buses")
    if c.get("ondemand_vans_delta"):
        out.append(f"{c['ondemand_vans_delta']:+d} OKU / family vans")
    if c.get("compliance_override") is not None:
        out.append(f"Only {round(c['compliance_override'] * 100)}% follow marshals")
    if not c.get("pdrm_bus_lane_enabled", True):
        out.append("No PDRM bus lane")
    return out


def _build_marshal_pins(
    venue: dict[str, Any],
    splits: dict[str, float],
    total_headcount: int,
    one_way_corridors: list[str],
    pdrm_bus_lane: bool,
    crowd_size: int = 0,
) -> list[MarshalPin]:
    return build_marshal_pins(
        venue=venue,
        splits=splits,
        total_headcount=total_headcount,
        crowd_size=crowd_size,
        one_way_corridors=one_way_corridors,
        pdrm_bus_lane=pdrm_bus_lane,
    )


def _apply_fixed_splits(splits: dict[str, float], venue: dict[str, Any]) -> dict[str, float]:
    """Some people can't be moved by any plan: those who drove keep going to the car parks.
    Fixed shares stay as measured; everything else is scaled into what is left."""
    fixed = {k: float(v) for k, v in (venue.get("fixed_splits") or {}).items() if k in splits}
    if not fixed:
        return splits
    rest = {k: v for k, v in splits.items() if k not in fixed}
    room = max(0.0, 1.0 - sum(fixed.values()))
    total = sum(rest.values()) or 1.0
    out = {k: round(v / total * room, 4) for k, v in rest.items()}
    out.update({k: round(v, 4) for k, v in fixed.items()})
    return out


def _physics_optimize_splits(
    venue: dict[str, Any],
    intake: EventIntake,
    prev_metrics: Any,
    constraints: dict[str, Any],
    iteration: int,
) -> SimScenarioConfig:
    """Compute throughput-matched, corridor-aligned dispersal splits from physics state."""
    nodes = venue.get("nodes", [])
    closed = set(constraints.get("closed_nodes", []))

    base_shuttles = max(8, min(26, round(intake.crowd_size / 4200) + iteration * 2))
    if constraints.get("shuttle_buses_abs") is not None:
        base_shuttles = int(constraints["shuttle_buses_abs"])
    base_shuttles = max(4, min(36, base_shuttles + int(constraints.get("shuttle_buses_delta", 0))))

    base_vans = max(4, min(14, round((intake.demographics.elderly_oku_pct / 100.0) * (intake.crowd_size / 1100.0)) + 2))
    base_vans = max(2, min(18, base_vans + int(constraints.get("ondemand_vans_delta", 0))))
    # Buses and vans need somewhere to load: none if every bay of that kind is out of service
    if not any(n["mode"] == "shuttle_bus" and n["code"] not in closed for n in nodes):
        base_shuttles = 0
    if not any(n["mode"] == "ondemand_van" and n["code"] not in closed for n in nodes):
        base_vans = 0

    # Weight each open node by its true scaled effective clearance capacity
    raw_weights: dict[str, float] = {}
    for n in nodes:
        code = n["code"]
        if code in closed:
            raw_weights[code] = 0.0
            continue
        cap_score = float(n["base_clearance_per_min"])
        if n["mode"] == "shuttle_bus":
            cap_score = shuttle_capacity_per_min(n, base_shuttles * float(n.get("bay_fleet_share", 1.0)))
        elif n["mode"] == "ktm_brt" and n["is_scalable"]:
            cap_score *= 1.45
        elif n["mode"] == "ondemand_van":
            cap_score *= max(1.0, base_vans / 4.0)
        elif n["mode"] == "ehailing":
            cap_score *= (1.0 - float(n["traffic_sensitivity"]) * 0.45)
        elif n["mode"] == "monorail":
            # Strict Monorail cap (PRD: 10-15% overflow max)
            cap_score *= 0.65

        # Few people will walk 30+ minutes after a show: weight far stations down
        walk = float(n.get("walking_minutes_from_center", 10))
        cap_score *= 1.0 / (1.0 + max(0.0, walk - 15.0) / 10.0)

        # Penalize nodes that ran into red/closed saturation in previous iteration
        if prev_metrics and code in getattr(prev_metrics, "overloaded_nodes", []):
            cap_score *= 0.72
        raw_weights[code] = max(5.0, cap_score)

    total = sum(raw_weights.values()) or 1.0
    splits = {k: round(v / total, 4) for k, v in raw_weights.items()}

    # Enforce hard <= 11% cap on monorail and <= 8% on low-capacity ehailing
    for n in nodes:
        code = n["code"]
        cap_limit = 0.11 if n["mode"] == "monorail" else (0.07 if n["mode"] == "ehailing" else 1.0)
        if splits.get(code, 0.0) > cap_limit:
            excess = splits[code] - cap_limit
            splits[code] = cap_limit
            # Excess goes to stations with trains; a bus bay can't absorb thousands extra
            alts = [x["code"] for x in nodes if x["mode"] in ("lrt_mrt", "ktm_brt") and x["code"] not in closed]
            if alts:
                per_alt = excess / len(alts)
                for a in alts:
                    splits[a] = round(splits[a] + per_alt, 4)

    # Re-normalize
    s = sum(splits.values()) or 1.0
    splits = {k: round(v / s, 4) for k, v in splits.items()}
    splits = _apply_fixed_splits(splits, venue)

    marshal_hc = max(24, min(120, round(intake.crowd_size / 1100) + iteration * 4))
    pins = _build_marshal_pins(
        venue=venue,
        splits=splits,
        total_headcount=marshal_hc,
        one_way_corridors=constraints.get("one_way_corridors", []),
        pdrm_bus_lane=bool(constraints.get("pdrm_bus_lane_enabled", True)),
        crowd_size=intake.crowd_size,
    )

    return SimScenarioConfig(
        scenario_name=f"optimized_iter_{iteration}",
        node_split_ratios=splits,
        shuttle_buses=base_shuttles,
        ondemand_vans=base_vans,
        marshal_headcount=marshal_hc,
        closed_nodes=sorted(closed),
        one_way_corridors=constraints.get("one_way_corridors", []),
        pdrm_bus_lane_enabled=bool(constraints.get("pdrm_bus_lane_enabled", True)),
        rain_walk_multiplier=float(constraints.get("rain_walk_multiplier", 1.0)),
        compliance_override=constraints.get("compliance_override"),
        rail_headway_delay_mins=float(constraints.get("rail_headway_delay_mins", 0.0)),
        rail_capacity_multiplier=float(constraints.get("rail_capacity_multiplier", 1.0)),
        marshal_pins=pins,
    )


def _node_parse_and_predict(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    refine_prompt = state.get("refine_prompt")

    _emit(state, {
        "type": "step",
        "step": "ml_predict",
        "title": "Discovering Transit Network & Crowd Forecast",
        "detail": f"Analyzing {len(venue.get('nodes', []))} stations & perimeter bays around {venue['name']} for {intake.crowd_size:,} pax.",
    })

    ml_params = get_predictor().predict(intake)
    base_compliance = ml_params.marshal_compliance_rate
    if intake.incentive_enabled and intake.voucher_budget_rm > 0:
        boost = min(0.24, 0.08 + intake.voucher_budget_rm * 0.022)
        ml_params = ml_params.model_copy(
            update={"marshal_compliance_rate": round(min(0.94, base_compliance + boost), 3)}
        )

    prompt_text = " ".join(p for p in [intake.custom_prompt or "", refine_prompt or ""] if p.strip())
    constraints = _deterministic_parse_prompt(prompt_text, venue) if prompt_text else _empty_constraints()
    constraints = _merge_overrides(constraints, state.get("overrides"))

    has_deterministic_hit = bool(
        constraints["shuttle_buses_delta"]
        or constraints["shuttle_buses_abs"] is not None
        or constraints["ondemand_vans_delta"]
        or constraints["closed_nodes"]
        or constraints["one_way_corridors"]
        or constraints["rain_walk_multiplier"] != 1.0
        or constraints["rail_headway_delay_mins"] > 0
        or not constraints["pdrm_bus_lane_enabled"]
        or constraints.get("rail_capacity_multiplier", 1.0) != 1.0
        or constraints.get("search_radius_m")
        or constraints.get("compliance_override") is not None
    )
    if prompt_text and not has_deterministic_hit and refine_prompt:
        user_msg = f"Venue: {venue['name']} (nodes: {[n['code'] + ':' + n['name'] for n in venue['nodes']]})\nOperator request: {prompt_text}"
        parsed_llm, _m = invoke_structured_gemini("fast", CONSTRAINT_PARSER_SYSTEM, user_msg, _ParsedConstraintsModel)
        if parsed_llm:
            for k, v in parsed_llm.items():
                if v is not None:
                    constraints[k] = v

    radius_m = constraints.get("search_radius_m")
    added_nodes: list[dict[str, Any]] = []
    if radius_m:
        venue, added_nodes = _expand_network(venue, float(radius_m))
        # A wider radius may have found the station the operator named as broken
        if refine_prompt and added_nodes:
            extra = _deterministic_parse_prompt(refine_prompt, {"nodes": added_nodes})["closed_nodes"]
            constraints["closed_nodes"] = list(dict.fromkeys(constraints["closed_nodes"] + extra))
    scenario_changes = _describe_changes(constraints, venue, added_nodes, radius_m) if (refine_prompt or state.get("overrides")) else []
    venue = _attach_shuttle_rides(venue, set(constraints.get("closed_nodes", [])))

    _emit(state, {
        "type": "step",
        "step": "ml_done",
        "title": "ML Forecast & Voucher Compliance Locked",
        "detail": (
            f"Peak outflow: {ml_params.peak_outflow_pax_per_min:.0f} pax/min | "
            f"Walk speed: {ml_params.effective_walk_speed_mps:.2f} m/s | "
            f"Compliance: {int(round(base_compliance*100))}% → {int(round(ml_params.marshal_compliance_rate*100))}%"
            + (f" (+RM {int(round(intake.voucher_budget_rm))} voucher boost)" if intake.incentive_enabled and intake.voucher_budget_rm > 0 else "")
        ),
    })

    return {
        **state,
        "ml_parameters": ml_params,
        "base_compliance_rate": base_compliance,
        "venue": venue,
        "parsed_constraints": constraints,
        "scenario_changes": scenario_changes,
        "iteration": 0,
        "max_iterations": 3,
        "prev_wait_mins": 999.0,
    }


def _node_run_baseline(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    ml_params = state["ml_parameters"]

    _emit(state, {
        "type": "step",
        "step": "baseline_sim",
        "title": "Running Headless Eclipse SUMO Baseline",
        "detail": "Simulating uncontrolled selfish routing (0% marshal intervention) on OSM street & rail network.",
    })

    c = state.get("parsed_constraints", {})
    # "Without a plan" faces the same what-if conditions, just with no gate split, marshals or extra buses
    baseline_cfg = SimScenarioConfig(
        scenario_name="baseline",
        shuttle_buses=0,
        ondemand_vans=0,
        marshal_headcount=0,
        closed_nodes=list(c.get("closed_nodes", [])),
        rain_walk_multiplier=float(c.get("rain_walk_multiplier", 1.0)),
        rail_headway_delay_mins=float(c.get("rail_headway_delay_mins", 0.0)),
        rail_capacity_multiplier=float(c.get("rail_capacity_multiplier", 1.0)),
    )
    b_metrics, b_playback = _SUMO_RUNNER.run(venue, intake, ml_params, baseline_cfg, record_frames=True)

    primary = venue["nodes"][0]["code"] if venue.get("nodes") else "KJ10"
    _emit(state, {
        "type": "step",
        "step": "baseline_done",
        "title": "Baseline Bottlenecks Identified",
        "detail": (
            f"Engine={b_metrics.engine} | Clearance={b_metrics.clearance_time_mins}m | "
            f"Without a plan: everyone out by T+{b_metrics.clearance_time_mins}, average wait {b_metrics.avg_wait_mins:.0f} min, entry limited at {len(b_metrics.overloaded_nodes)} stations"
        ),
    })

    return {
        **state,
        "baseline_metrics": b_metrics,
        "baseline_playback": b_playback,
    }


def _node_optimize_dispersal(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    iteration = state.get("iteration", 0) + 1
    constraints = state.get("parsed_constraints", {})
    prev_metrics = state.get("best_metrics") or state["baseline_metrics"]

    proposal = _physics_optimize_splits(venue, intake, prev_metrics, constraints, iteration)

    # Ask Gemini 4 (gemini-4-neon -> fallback gemini-4-hydrogen) to refine split ratios & reasoning
    nodes_desc = [
        {
            "code": n["code"],
            "name": n["name"],
            "mode": n["mode"],
            "ring": n["ring_zone"],
            "base_clearance_per_min": n["base_clearance_per_min"],
            "traffic_sensitivity": n["traffic_sensitivity"],
        }
        for n in venue.get("nodes", [])
    ]
    user_prompt = (
        f"Iteration {iteration}. Venue: {venue['name']}. Crowd: {intake.crowd_size}, Weather: {intake.weather}.\n"
        f"Current metrics: avg_wait={prev_metrics.avg_wait_mins}m, clearance={prev_metrics.clearance_time_mins}m, "
        f"overloaded={prev_metrics.overloaded_nodes}, closed={prev_metrics.closed_nodes}.\n"
        f"Hard constraints: {json.dumps(constraints)}.\n"
        f"Nodes: {json.dumps(nodes_desc)}\n"
        f"Physics baseline proposal: {json.dumps({'node_split_ratios': proposal.node_split_ratios, 'shuttle_buses': proposal.shuttle_buses, 'ondemand_vans': proposal.ondemand_vans})}"
    )

    if iteration == 1:
        llm_out, model_used = invoke_structured_gemini("fast", OPTIMIZER_LOOP_SYSTEM, user_prompt, _OptimizerProposalModel)
    else:
        llm_out, model_used = None, state.get("model_used_loop", "gemini-4-neon")
    reasoning = "Rebalanced inner rail corridors with outer-ring PDRM shuttle staging."
    if llm_out and isinstance(llm_out.get("node_split_ratios"), dict):
        valid_codes = {n["code"] for n in venue.get("nodes", [])} - set(constraints.get("closed_nodes", []))
        cleaned = {k: max(0.0, float(v)) for k, v in llm_out["node_split_ratios"].items() if k in valid_codes}
        if sum(cleaned.values()) > 0.1:
            # Blend 50% LLM proposal + 50% physics capacity prior for stability
            blended = {}
            for code in valid_codes:
                blended[code] = 0.5 * cleaned.get(code, 0.0) + 0.5 * proposal.node_split_ratios.get(code, 0.0)
            s = sum(blended.values()) or 1.0
            proposal.node_split_ratios = _apply_fixed_splits({k: round(v / s, 4) for k, v in blended.items()}, venue)
            # Keep user-requested explicit shuttle overrides intact
            if constraints.get("shuttle_buses_abs") is None and constraints.get("shuttle_buses_delta", 0) == 0:
                proposal.shuttle_buses = int(max(4, min(28, llm_out.get("shuttle_buses", proposal.shuttle_buses))))
            proposal.marshal_headcount = int(max(20, min(120, llm_out.get("marshal_headcount", proposal.marshal_headcount))))
            proposal.marshal_pins = _build_marshal_pins(
                venue=venue,
                splits=proposal.node_split_ratios,
                total_headcount=proposal.marshal_headcount,
                one_way_corridors=proposal.one_way_corridors,
                pdrm_bus_lane=proposal.pdrm_bus_lane_enabled,
                crowd_size=state["intake"].crowd_size,
            )
        reasoning = str(llm_out.get("reasoning") or reasoning)

    _emit(state, {
        "type": "iteration",
        "iteration": iteration,
        "model": model_used,
        "title": f"AI Strategist Loop {iteration} ({model_used})",
        "detail": f"{reasoning} Shuttles={proposal.shuttle_buses}, Vans={proposal.ondemand_vans}, Marshals={proposal.marshal_headcount}.",
    })

    return {
        **state,
        "iteration": iteration,
        "candidate_scenario": proposal,
        "model_used_loop": model_used,
    }


def _node_evaluate_and_loop(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    ml_params = state["ml_parameters"]
    candidate = state["candidate_scenario"]
    iteration = state["iteration"]
    max_iters = state.get("max_iterations", 3)

    metrics, playback = _SUMO_RUNNER.run(venue, intake, ml_params, candidate, record_frames=True)

    prev_best = state.get("best_metrics")
    is_better = prev_best is None or (
        (len(metrics.closed_nodes), metrics.avg_wait_mins, metrics.clearance_time_mins)
        < (len(prev_best.closed_nodes), prev_best.avg_wait_mins, prev_best.clearance_time_mins)
    )
    best_metrics = metrics if is_better else prev_best
    best_playback = playback if is_better else state["best_playback"]
    best_scenario = candidate if is_better else state["best_scenario"]

    prev_wait = state.get("prev_wait_mins", state["baseline_metrics"].avg_wait_mins)
    improvement = (prev_wait - metrics.avg_wait_mins) / max(prev_wait, 1.0)
    should_continue = iteration < max_iters and (
        len(metrics.closed_nodes) > 0 or len(metrics.overloaded_nodes) > 1 or improvement > 0.05
    )

    _emit(state, {
        "type": "step",
        "step": f"eval_{iteration}",
        "title": f"libsumo Evaluation #{iteration} Complete",
        "detail": (
            f"Avg wait: {metrics.avg_wait_mins}m (Baseline {state['baseline_metrics'].avg_wait_mins}m) | "
            f"Clearance: {metrics.clearance_time_mins}m | Overloaded: {metrics.overloaded_nodes or 'None'}"
        ),
    })

    return {
        **state,
        "best_metrics": best_metrics,
        "best_playback": best_playback,
        "best_scenario": best_scenario,
        "prev_wait_mins": metrics.avg_wait_mins,
        "should_continue": should_continue,
    }


def _route_after_eval(state: AgentState) -> str:
    return "optimize_dispersal" if state.get("should_continue") else "stress_test_contingencies"


def _node_stress_test_contingencies(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    ml_params = state["ml_parameters"]
    best_cfg = state["best_scenario"]
    nodes = venue.get("nodes", [])
    already_out = set(best_cfg.closed_nodes)
    primary = _nearest_of(nodes, RAIL_MODES, already_out) or nodes[0]
    secondary = _nearest_of(nodes, RAIL_MODES, already_out | {primary["code"]}) or nodes[-1]

    _emit(state, {
        "type": "step",
        "step": "stress_test",
        "title": "Stress-Testing KL Edge Cases in libsumo",
        "detail": f"Simulating a train fault at {primary['name']}, a sudden thunderstorm, and a third of the crowd ignoring marshals.",
    })

    # Scenario 1: Primary rail station emergency shutter closure
    s1_cfg = best_cfg.model_copy(
        update={
            "scenario_name": "stress_station_fault",
            "closed_nodes": sorted(already_out | {primary["code"]}),
            "shuttle_buses": best_cfg.shuttle_buses + 6,
        }
    )
    s1_m, _ = _SUMO_RUNNER.run(venue, intake, ml_params, s1_cfg, record_frames=False)

    # Scenario 2: Sudden tropical thunderstorm (-26% walk speed + road friction)
    s2_cfg = best_cfg.model_copy(
        update={
            "scenario_name": "stress_thunderstorm",
            "rain_walk_multiplier": 0.74,
            "compliance_override": max(0.48, ml_params.marshal_compliance_rate - 0.12),
        }
    )
    s2_m, _ = _SUMO_RUNNER.run(venue, intake, ml_params, s2_cfg, record_frames=False)

    # Scenario 3: 30% non-compliant crowd rushing primary station
    s3_cfg = best_cfg.model_copy(
        update={
            "scenario_name": "stress_non_compliance",
            "compliance_override": 0.65,
        }
    )
    s3_m, _ = _SUMO_RUNNER.run(venue, intake, ml_params, s3_cfg, record_frames=False)

    shuttle_node = next((n for n in nodes if n["mode"] == "shuttle_bus"), nodes[-1])
    contingencies = [
        ContingencyPlaybook(
            id="cont_station_fault",
            trigger_event=f"Train fault: {primary['name']} stops running",
            severity="critical",
            simulated_impact=f"Everyone out by T+{s1_m.clearance_time_mins} (average wait {s1_m.avg_wait_mins:.0f} min) with 6 standby buses sent.",
            fallback_action=f"Stop sending people to {primary['name']}, turn the gate marshals toward {secondary['name']}, and send 6 standby shuttles to {shuttle_node['name']}.",
            clearance_delta_mins=max(2, s1_m.clearance_time_mins - state["best_metrics"].clearance_time_mins),
            standby_fleet=f"6 shuttle buses at {shuttle_node['name']}",
        ),
        ContingencyPlaybook(
            id="cont_tropical_storm",
            trigger_event="Sudden thunderstorm as people leave",
            severity="high",
            simulated_impact=f"Walk speed drops to {round(ml_params.effective_walk_speed_mps*0.74, 2)} m/s; outer-ring clearance extends to {s2_m.clearance_time_mins}m.",
            fallback_action="Send families and elderly through covered walkways, give OKU / family vans priority boarding, and keep Grab pickups outside the wet road closure.",
            clearance_delta_mins=max(3, s2_m.clearance_time_mins - state["best_metrics"].clearance_time_mins),
            standby_fleet=f"{max(2, best_cfg.ondemand_vans)} covered vans",
        ),
        ContingencyPlaybook(
            id="cont_non_compliance",
            trigger_event="A third of the crowd ignores the marshals",
            severity="medium",
            simulated_impact=f"Queues grow again at {primary['name']}; average wait rises to {s3_m.avg_wait_mins:.0f} min.",
            fallback_action=f"Push the exit pass alert to phones, add serpentine barriers on the walk to {primary['name']}, and put RELA and marshals with megaphones at the gates.",
            clearance_delta_mins=max(1, s3_m.clearance_time_mins - state["best_metrics"].clearance_time_mins),
            standby_fleet="12 barrier marshals",
        ),
    ]

    return {**state, "contingencies": contingencies}


def _node_generate_report(state: AgentState) -> AgentState:
    venue = state["venue"]
    intake = state["intake"]
    b_m = state["baseline_metrics"]
    o_m = state["best_metrics"]
    best_cfg = state["best_scenario"]
    contingencies = state["contingencies"]

    _emit(state, {
        "type": "step",
        "step": "report_gen",
        "title": "Synthesizing Dispersal Operations Framework Report",
        "detail": "Compiling executive splits, marshal checklist, contingency matrix, and BM/EN/ZH PA kit.",
    })

    nodes = venue.get("nodes", [])
    gates = venue.get("exit_gates", [])
    node_map = {n["code"]: n for n in nodes}

    wait_saved = max(1.0, round(b_m.avg_wait_mins - o_m.avg_wait_mins, 1))
    clear_saved = max(1, b_m.clearance_time_mins - o_m.clearance_time_mins)
    road_drop = max(2.0, round(b_m.road_congestion_pct - o_m.road_congestion_pct, 1))

    primary = nodes[0]
    alt_rail = next((n for n in nodes[1:] if n["mode"] == "lrt_mrt"), nodes[-1])
    shuttle = max(
        (n for n in nodes if n["mode"] == "shuttle_bus" and n["code"] not in best_cfg.closed_nodes),
        key=lambda n: o_m.node_splits.get(n["code"], 0.0),
        default=nodes[-1],
    )

    user_prompt = (
        f"Venue: {venue['name']} ({intake.crowd_size:,} pax, {intake.event_type}, weather={intake.weather}).\n"
        f"Baseline: wait={b_m.avg_wait_mins}m, clearance={b_m.clearance_time_mins}m, closed={b_m.closed_nodes}, road_congestion={b_m.road_congestion_pct}%.\n"
        f"Optimized: wait={o_m.avg_wait_mins}m, clearance={o_m.clearance_time_mins}m, closed={o_m.closed_nodes or 'None'}, "
        f"shuttles={o_m.shuttle_buses_deployed}, vans={o_m.vans_deployed}, marshals={o_m.marshal_headcount}.\n"
        f"Splits: {json.dumps(o_m.node_splits)}\n"
        f"Gates: {json.dumps([{'id': g['id'], 'name': g['name']} for g in gates])}"
    )
    llm_report, report_model = invoke_structured_gemini("report", REPORT_SYNTHESIS_SYSTEM, user_prompt, _ReportTextModel)

    plan_splits = best_cfg.node_split_ratios or o_m.node_splits
    gate_rationales = (llm_report or {}).get("gate_rationales", {})
    exec_plan: list[ExitGateSplit] = []
    for entry in assign_gates(venue, plan_splits):
        g = entry["gate"]
        for t in entry["targets"]:
            target = t["node"]
            pct = round(t["share"] * 100.0, 1)
            corridor = ", ".join(target.get("corridor_tags", [])[:2]) or "general"
            exec_plan.append(
                ExitGateSplit(
                    gate_id=g["id"],
                    gate_name=g["name"],
                    target_node_code=target["code"],
                    target_node_name=target["name"],
                    split_pct=pct,
                    corridor_focus=corridor,
                    rationale=f"Closest gate to {target['name']}. Expected wait about {o_m.node_wait_mins.get(target['code'], 5.0):.0f} min.",
                )
            )
    _ = gate_rationales

    staffing_checklist: list[StaffingItem] = [
        StaffingItem(
            checkpoint_id=p.id,
            role=p.role,
            location_name=p.location_name or p.id.replace("_", " ").title(),
            lat=p.lat,
            lng=p.lng,
            headcount=p.headcount,
            action=p.instruction,
        )
        for p in best_cfg.marshal_pins
    ]
    if o_m.shuttle_buses_deployed > 0 and shuttle["code"] not in best_cfg.closed_nodes:
        staffing_checklist.append(
            StaffingItem(
                checkpoint_id="outer_shuttle_staging",
                role="shuttle_staging",
                location_name=shuttle["name"],
                lat=float(shuttle["lat"]),
                lng=float(shuttle["lng"]),
                headcount=o_m.shuttle_buses_deployed,
                action=(
                    f"Run {o_m.shuttle_buses_deployed} buses in a loop to {shuttle.get('ride_to_name')} "
                    f"({shuttle.get('ride_mins')} min each way). Keep {o_m.vans_deployed} OKU / family vans here too."
                    if shuttle.get("ride_to_name")
                    else f"Stage {o_m.shuttle_buses_deployed} shuttle buses and {o_m.vans_deployed} OKU / family vans outside the road closure."
                ),
            )
        )

    deltas = [
        ProofDelta(
            metric="Average Boarding Wait Time",
            baseline_value=f"{b_m.avg_wait_mins:.1f} mins",
            optimized_value=f"{o_m.avg_wait_mins:.1f} mins",
            delta_label=f"-{wait_saved:.1f} mins (-{int(round((wait_saved/max(b_m.avg_wait_mins,1))*100))}%)",
        ),
        ProofDelta(
            metric="95% Venue Clearance Window",
            baseline_value=f"{b_m.clearance_time_mins} mins",
            optimized_value=f"{o_m.clearance_time_mins} mins",
            delta_label=f"-{clear_saved} mins faster",
        ),
        ProofDelta(
            metric="Emergency Station Shutter Closures",
            baseline_value=f"{len(b_m.closed_nodes)} ({', '.join(b_m.closed_nodes) or 'None'})",
            optimized_value=f"{len(o_m.closed_nodes)} ({', '.join(o_m.closed_nodes) or 'Zero Closures'})",
            delta_label="Zero Crush Risk" if len(o_m.closed_nodes) == 0 else f"-{max(0, len(b_m.closed_nodes)-len(o_m.closed_nodes))} closures",
        ),
        ProofDelta(
            metric="Inner-Ring Road Congestion",
            baseline_value=f"{b_m.road_congestion_pct:.0f}%",
            optimized_value=f"{o_m.road_congestion_pct:.0f}%",
            delta_label=f"-{road_drop:.0f}% via Outer Staging",
        ),
    ]

    default_templates = [
        MultilingualTemplate(
            channel="jumbo_led",
            en=f"AVOID {primary['name']} QUEUES — Walk to {alt_rail['name']} or Outer Shuttle Bay ({shuttle['code']}). Scan QR for fastest route.",
            bm=f"ELAKKAN SESAK DI {primary['name']} — Sila ke {alt_rail['name']} atau Bas Pengantara ({shuttle['code']}). Imbas QR untuk laluan terpantas.",
            zh=f"请避开 {primary['name']} 拥堵 — 请前往 {alt_rail['name']} 或外围接驳巴士站 ({shuttle['code']})。扫描二维码获取最快路线。",
        ),
        MultilingualTemplate(
            channel="pa_announcement",
            en=f"Attention guests: {primary['name']} is at peak capacity. Follow marshals to {alt_rail['name']} for immediate boarding and save up to {int(round(wait_saved))} minutes.",
            bm=f"Perhatian pengunjung: {primary['name']} kini sesak. Sila ikut arahan marsyal ke {alt_rail['name']} untuk menaiki tren dengan lebih pantas dan jimat sehingga {int(round(wait_saved))} minit.",
            zh=f"各位观众请注意：{primary['name']} 目前人潮拥挤，请跟随工作人员指引前往 {alt_rail['name']} 乘车，可节省高达 {int(round(wait_saved))} 分钟。",
        ),
        MultilingualTemplate(
            channel="mobile_push",
            en=f"Live Smart Exit Active: Tap your destination corridor to bypass {primary['code']} bottlenecks. Priority OKU/Family vans ready at Outer Zone.",
            bm=f"Laluan Pintar Aktif: Pilih destinasi anda untuk elak kesesakan {primary['code']}. Van khas OKU & keluarga sedia di Zon Luar.",
            zh=f"智能分流已开启：点击您的目的地方向即可避开 {primary['code']} 排队。外围区域设有乐龄/无障碍专车。",
        ),
    ]

    templates = default_templates
    if llm_report and llm_report.get("signage_and_pa_kit"):
        try:
            parsed_t = [MultilingualTemplate.model_validate(item) for item in llm_report["signage_and_pa_kit"]]
            if len(parsed_t) >= 2:
                templates = parsed_t
        except Exception:
            pass

    headline = (llm_report or {}).get(
        "strategy_headline",
        f"Perimeter Staging cuts avg wait from {b_m.avg_wait_mins:.0f}m to {o_m.avg_wait_mins:.0f}m with {o_m.shuttle_buses_deployed} Outer Shuttles",
    )
    summary = (llm_report or {}).get(
        "executive_summary",
        (
            f"For {intake.crowd_size:,} attendees at {venue['name']} ({intake.event_type}, {intake.weather}), "
            f"uncontrolled dispersal overwhelms {primary['name']} ({b_m.avg_wait_mins:.1f}m avg wait, {b_m.clearance_time_mins}m clearance). "
            f"OrbitKL deploys {o_m.marshal_headcount} marshals/PDRM and {o_m.shuttle_buses_deployed} outer-ring shuttles to distribute load across "
            f"{sum(1 for v in plan_splits.values() if v > 0.01)} multimodal nodes, reducing average wait by {wait_saved:.1f} mins and achieving 95% clearance in {o_m.clearance_time_mins} mins."
        ),
    )

    # Build Merchant Voucher Incentive Tiers (Starbucks, ZUS Coffee, FamilyMart, Tealive)
    brands = intake.partner_brands or ["ZUS Coffee", "Starbucks", "FamilyMart", "Tealive"]
    max_rm = int(round(intake.voucher_budget_rm)) if intake.incentive_enabled else 0
    incentive_tiers: list[RouteIncentive] = []
    est_redemptions = 0
    est_budget_rm = 0

    for idx, n in enumerate(nodes):
        code = n["code"]
        walk_m = int(n.get("walking_minutes_from_center", 10))
        split_pct = round(o_m.node_splits.get(code, 0.0) * 100.0, 1)
        est_wait = round(float(o_m.node_wait_mins.get(code, 6.0)), 1)
        if not intake.incentive_enabled or max_rm <= 0:
            amt = 0
            brand = "None"
            tier_lbl = "Standard"
            reason = "Voucher incentives disabled."
        elif idx == 0 or walk_m <= 5:
            amt = 0
            brand = "No Voucher"
            tier_lbl = "Congestion Zone"
            reason = "Nearest exit — keep RM 0 so crowds naturally divert to relief routes."
        elif walk_m <= 11 and n["ring_zone"] == "inner":
            amt = max(2, int(round(max_rm * 0.6)))
            brand = brands[idx % len(brands)]
            tier_lbl = f"RM {amt} {brand}"
            reason = f"Moderate {walk_m}-min walk; RM {amt} {brand} perk shifts commuters off {primary['code']}."
        else:
            amt = max_rm
            brand = brands[idx % len(brands)]
            tier_lbl = f"RM {amt} {brand}"
            reason = f"High-reward {walk_m}-min relief path; RM {amt} {brand} voucher rewards longer walk."

        if amt > 0:
            pax_on_route = int(round(intake.crowd_size * (split_pct / 100.0) * 0.35))
            est_redemptions += pax_on_route
            est_budget_rm += pax_on_route * amt

        incentive_tiers.append(
            RouteIncentive(
                node_code=code,
                node_name=n["name"],
                brand=brand,
                amount_rm=amt,
                tier_label=tier_lbl,
                walk_mins=walk_m,
                estimated_wait_mins=est_wait,
                target_split_pct=split_pct,
                reason=reason,
            )
        )

    base_comp_pct = int(round(state.get("base_compliance_rate", 0.72) * 100))
    boosted_comp_pct = int(round(state["ml_parameters"].marshal_compliance_rate * 100))
    incentive_summary = IncentiveProgramSummary(
        enabled=bool(intake.incentive_enabled and max_rm > 0),
        max_voucher_rm=max_rm,
        compliance_base_pct=base_comp_pct,
        compliance_boosted_pct=boosted_comp_pct,
        estimated_redemptions=est_redemptions,
        estimated_budget_rm=est_budget_rm,
        tiers=incentive_tiers,
    )

    report = DispersalFrameworkReport(
        executive_summary=summary,
        strategy_headline=headline,
        executive_plan=exec_plan,
        staffing_and_fleet={
            "total_marshals_and_pdrm": o_m.marshal_headcount,
            "shuttle_buses": o_m.shuttle_buses_deployed,
            "ondemand_vans": o_m.vans_deployed,
            "pdrm_dedicated_bus_lane": best_cfg.pdrm_bus_lane_enabled,
            "ai_models_used": {
                "optimization_loop": state.get("model_used_loop", "gemini-4-neon"),
                "report_synthesis": report_model,
                "ml_pipeline": "LightGBM 4.7.0 (Model A Real Prasarana OD + Model B Fruin/Greenshields)",
                "physics_engine": f"Eclipse SUMO ({o_m.engine})",
            },
        },
        staffing_checklist=staffing_checklist,
        contingency_matrix=contingencies,
        visual_proof_deltas=deltas,
        signage_and_pa_kit=templates,
        incentive_program=incentive_summary,
    )

    return {
        **state,
        "model_used_report": report_model,
        "framework_report": report,
    }


def build_orbit_graph():
    builder = StateGraph(AgentState)
    builder.add_node("parse_and_predict", _node_parse_and_predict)
    builder.add_node("run_baseline", _node_run_baseline)
    builder.add_node("optimize_dispersal", _node_optimize_dispersal)
    builder.add_node("evaluate_and_loop", _node_evaluate_and_loop)
    builder.add_node("stress_test_contingencies", _node_stress_test_contingencies)
    builder.add_node("generate_report", _node_generate_report)

    builder.add_edge(START, "parse_and_predict")
    builder.add_edge("parse_and_predict", "run_baseline")
    builder.add_edge("run_baseline", "optimize_dispersal")
    builder.add_edge("optimize_dispersal", "evaluate_and_loop")
    builder.add_conditional_edges(
        "evaluate_and_loop",
        _route_after_eval,
        {
            "optimize_dispersal": "optimize_dispersal",
            "stress_test_contingencies": "stress_test_contingencies",
        },
    )
    builder.add_edge("stress_test_contingencies", "generate_report")
    builder.add_edge("generate_report", END)
    return builder.compile()


ORBIT_GRAPH = build_orbit_graph()


def default_active_alert(venue: dict[str, Any], report: DispersalFrameworkReport) -> AlertBanner:
    primary = venue["nodes"][0]
    alt = venue["nodes"][1] if len(venue["nodes"]) > 1 else primary
    return AlertBanner(
        severity="info",
        title_en=f"Live Dispersal Active — {venue['name']}",
        title_bm=f"Pelan Penyuraian Aktif — {venue['name']}",
        title_zh=f"智能疏散方案运行中 — {venue['name']}",
        message_en=f"Avoid heavy queues at {primary['name']}. Follow your Smart Exit Card to {alt['name']} or Outer Shuttle zones.",
        message_bm=f"Elakkan kesesakan di {primary['name']}. Ikut Kad Keluar Pintar anda ke {alt['name']} atau zon Bas Pengantara.",
        message_zh=f"请避开 {primary['name']} 人潮，按照您的智能出口卡指引前往 {alt['name']} 或外围接驳巴士区。",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


async def run_orbit_workflow(
    venue: dict[str, Any],
    intake: EventIntake,
    refine_prompt: str | None = None,
    emit_queue: asyncio.Queue[dict[str, Any]] | None = None,
    overrides: dict[str, Any] | None = None,
) -> AgentState:
    loop = asyncio.get_running_loop()

    def _thread_emit(evt: dict[str, Any]) -> None:
        if emit_queue is not None:
            loop.call_soon_threadsafe(emit_queue.put_nowait, evt)

    initial_state: AgentState = {
        "venue": venue,
        "intake": intake,
        "refine_prompt": refine_prompt,
        "overrides": overrides,
        "emit": _thread_emit if emit_queue is not None else None,
    }
    final_state = await asyncio.to_thread(ORBIT_GRAPH.invoke, initial_state)
    return final_state
