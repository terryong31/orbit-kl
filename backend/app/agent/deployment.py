"""
Deterministic gate -> station assignment and marshal placement.

One source of truth for "which gate sends people where" so the executive plan,
the marshal pins on the map and the staffing checklist always agree.
"""

from __future__ import annotations

import math
from typing import Any

from app.schemas.simulation import MarshalPin


def _dist_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _short_gate_name(name: str) -> str:
    # "Gate A — Suria North / Ampang" -> "Gate A"
    return name.split("—")[0].split(" - ")[0].strip() or name


def assign_gates(venue: dict[str, Any], splits: dict[str, float], min_split: float = 0.01) -> list[dict[str, Any]]:
    """
    Each open station is served by the exit gate closest to it.
    Returns one entry per gate: {gate, share, targets: [{node, share}]} sorted by gate order.
    """
    gates = venue.get("exit_gates", [])
    nodes = venue.get("nodes", [])
    if not gates:
        gates = [{"id": "main", "name": "Main Exit", "lat": venue["center_lat"], "lng": venue["center_lng"]}]

    plan: dict[str, dict[str, Any]] = {g["id"]: {"gate": g, "share": 0.0, "targets": []} for g in gates}
    for n in nodes:
        share = float(splits.get(n["code"], 0.0))
        if share < min_split:
            continue
        nearest = min(gates, key=lambda g: _dist_m(float(g["lat"]), float(g["lng"]), float(n["lat"]), float(n["lng"])))
        entry = plan[nearest["id"]]
        entry["share"] += share
        entry["targets"].append({"node": n, "share": share})

    for entry in plan.values():
        entry["targets"].sort(key=lambda t: t["share"], reverse=True)
    return [plan[g["id"]] for g in gates]


def build_marshal_pins(
    venue: dict[str, Any],
    splits: dict[str, float],
    total_headcount: int,
    crowd_size: int,
    one_way_corridors: list[str],
    pdrm_bus_lane: bool,
) -> list[MarshalPin]:
    """
    Marshal posts, in the order an operator deploys them:
      1. Exit gates — split the crowd (about half the headcount, by gate share)
      2. Station entrances with >= 8% of the crowd — queue metering (about a third)
      3. PDRM at the shuttle junction, barricade funnel at the busiest station (the rest)
    """
    nodes = venue.get("nodes", [])
    gate_plan = assign_gates(venue, splits)
    pins: list[MarshalPin] = []

    gate_pool = round(total_headcount * 0.5)
    station_pool = round(total_headcount * 0.32)
    misc_pool = max(4, total_headcount - gate_pool - station_pool)

    active_gates = [g for g in gate_plan if g["share"] > 0]
    gate_share_total = sum(g["share"] for g in active_gates) or 1.0
    for entry in active_gates:
        g = entry["gate"]
        hc = max(4, round(gate_pool * entry["share"] / gate_share_total))
        people = round(crowd_size * entry["share"])
        legs = ", ".join(
            f"{round(t['share'] * 100)}% to {t['node']['name']}" for t in entry["targets"][:3]
        )
        pins.append(
            MarshalPin(
                id=f"marshal_{g['id']}",
                role="marshal",
                lat=float(g["lat"]),
                lng=float(g["lng"]),
                headcount=hc,
                instruction=f"Split ~{people:,} people at the gate: {legs}.",
                location_name=_short_gate_name(g["name"]),
                target_codes=[t["node"]["code"] for t in entry["targets"]],
                start_offset_mins=-15,
            )
        )

    busy_nodes = sorted(
        [n for n in nodes if splits.get(n["code"], 0.0) >= 0.08 and n["mode"] != "private_car"],
        key=lambda n: splits.get(n["code"], 0.0),
        reverse=True,
    )
    busy_total = sum(splits.get(n["code"], 0.0) for n in busy_nodes) or 1.0
    for n in busy_nodes:
        share = splits.get(n["code"], 0.0)
        hc = max(3, round(station_pool * share / busy_total))
        rate = int(n.get("base_clearance_per_min", 0))
        pins.append(
            MarshalPin(
                id=f"marshal_station_{n['code']}",
                role="marshal",
                lat=float(n["lat"]),
                lng=float(n["lng"]),
                headcount=hc,
                instruction=(
                    f"Queue control at the entrance. Let in about {rate:,} people per minute and send overflow to the next station."
                    if rate
                    else "Queue control at the entrance and send overflow to the next station."
                ),
                location_name=f"{n['name']} entrance",
                target_codes=[n["code"]],
                start_offset_mins=0,
            )
        )

    shuttle_node = max(
        (n for n in nodes if n["mode"] == "shuttle_bus" and splits.get(n["code"], 0.0) > 0.01),
        key=lambda n: splits.get(n["code"], 0.0),
        default=None,
    )
    if shuttle_node:
        pins.append(
            MarshalPin(
                id="pdrm_outer_bus_lane",
                role="pdrm",
                lat=round((float(venue["center_lat"]) + float(shuttle_node["lat"])) / 2.0, 6),
                lng=round((float(venue["center_lng"]) + float(shuttle_node["lng"])) / 2.0, 6),
                headcount=max(6, round(misc_pool * 0.6)),
                instruction=(
                    f"Close the road to private cars and keep a bus-only lane open to {shuttle_node['name']}."
                    if pdrm_bus_lane
                    else f"Direct traffic at the junction toward {shuttle_node['name']}."
                ),
                location_name=f"Junction to {shuttle_node['name']}",
                target_codes=[shuttle_node["code"]],
                start_offset_mins=-30,
            )
        )

    busiest_rail = max(
        (n for n in nodes if n["mode"] in ("lrt_mrt", "monorail") and splits.get(n["code"], 0.0) > 0.01),
        key=lambda n: splits.get(n["code"], 0.0),
        default=None,
    )
    if busiest_rail:
        pct = round(splits.get(busiest_rail["code"], 0.0) * 100)
        names = {n["code"]: n["name"] for n in nodes}
        note = (
            f" Make the walks to {', '.join(names.get(c, c) for c in one_way_corridors)} one-way."
            if one_way_corridors
            else ""
        )
        pins.append(
            MarshalPin(
                id="barricade_primary_funnel",
                role="barricade",
                lat=round((float(venue["center_lat"]) + float(busiest_rail["lat"])) / 2.0, 6),
                lng=round((float(venue["center_lng"]) + float(busiest_rail["lng"])) / 2.0, 6),
                headcount=max(4, misc_pool - max(6, round(misc_pool * 0.6))),
                instruction=(
                    f"Serpentine barriers on the walk to {busiest_rail['name']} so no more than {pct}% of the crowd reaches it.{note}"
                ),
                location_name=f"Walkway to {busiest_rail['name']}",
                target_codes=[busiest_rail["code"]],
                start_offset_mins=-20,
            )
        )

    return pins
