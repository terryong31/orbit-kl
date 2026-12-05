"""
Deterministic mesoscopic queue-and-corridor simulator.
Produces the exact same (SimMetrics, PlaybackPayload) contract as SumoRunner
and serves as an automatic zero-downtime fallback if SUMO/libsumo encounters an error.
"""

from __future__ import annotations

import math
from typing import Any

from app.schemas.intake import EventIntake, MLParameters
from app.schemas.simulation import (
    EdgeDensity,
    MarshalPin,
    NodeTickState,
    PlaybackPayload,
    SimMetrics,
    SimScenarioConfig,
    TickFrame,
)
from app.sim.base import BaseSimulator

MODE_TO_ID = {
    "lrt_mrt": 0,
    "monorail": 1,
    "shuttle_bus": 2,
    "public_bus": 3,
    "ondemand_van": 4,
    "ehailing": 5,
    "ktm_brt": 6,
    "private_car": 7,
}


BUS_LOAD = 80  # people per bus, seated and standing
BUS_DWELL_MINS = 4  # loading and turning at each end


def shuttle_capacity_per_min(node: dict[str, Any], buses: float) -> float:
    """A shuttle loop moves buses x 80 people every round trip to the station it serves."""
    ride = float(node.get("ride_mins") or 10.0)
    return max(0.0, buses) * BUS_LOAD / (2 * ride + BUS_DWELL_MINS)


def compute_node_effective_clearance(
    node: dict[str, Any],
    ml_params: MLParameters,
    scenario: SimScenarioConfig,
    road_congestion: float,
) -> float:
    code = node["code"]
    if code in scenario.closed_nodes:
        return 0.0

    base = float(node["base_clearance_per_min"])
    # Background load eats into available train/bay capacity
    bg_load = ml_params.background_load_by_node.get(code, 0.15)
    avail_factor = max(0.45, 1.0 - bg_load * 0.65)

    # Rail headway delay reduces rail throughput; coordinated mega-event turnaround boosts rail +35%
    if node["mode"] in ("lrt_mrt", "monorail", "ktm_brt"):
        avail_factor *= max(0.2, scenario.rail_capacity_multiplier)
        if scenario.rail_headway_delay_mins > 0:
            avail_factor *= max(0.55, 1.0 - scenario.rail_headway_delay_mins * 0.05)
        elif scenario.scenario_name != "baseline" and scenario.shuttle_buses >= 10:
            avail_factor *= 1.38

    # Scalable outer-ring fleets scale directly with LangGraph shuttle/van counts
    if node["mode"] == "shuttle_bus":
        # Buses are shared between the open shuttle bays; no buses, no service
        base = shuttle_capacity_per_min(node, scenario.shuttle_buses * float(node.get("bay_fleet_share", 1.0)))
        avail_factor = 1.0
        # PDRM dedicated bus lane cuts road sensitivity by 70%
        eff_sens = float(node["traffic_sensitivity"]) * (0.30 if scenario.pdrm_bus_lane_enabled else 1.0)
    elif node["mode"] == "ktm_brt" and node.get("is_scalable"):
        fleet_mult = max(1.0, scenario.shuttle_buses / 10.0)
        base *= fleet_mult
        eff_sens = float(node["traffic_sensitivity"]) * 0.4
    elif node["mode"] == "ondemand_van":
        fleet_mult = max(0.3, scenario.ondemand_vans / 3.0)
        base *= fleet_mult
        eff_sens = float(node["traffic_sensitivity"]) * (0.45 if scenario.pdrm_bus_lane_enabled else 0.9)
    else:
        eff_sens = float(node["traffic_sensitivity"])

    road_penalty = max(0.35, 1.0 - eff_sens * road_congestion * 0.55)
    return base * avail_factor * road_penalty * ml_params.clearance_multiplier


def default_selfish_splits(venue: dict[str, Any]) -> dict[str, float]:
    # A real past event carries the split measured on the night (data.gov.my ridership); use it as "no plan"
    observed = venue.get("observed_baseline_splits")
    if observed:
        codes = {n["code"] for n in venue.get("nodes", [])}
        kept = {k: float(v) for k, v in observed.items() if k in codes}
        total = sum(kept.values()) or 1.0
        return {k: round(v / total, 4) for k, v in kept.items()}
    nodes = venue.get("nodes", [])
    primary = nodes[0]["code"] if nodes else "KJ10"
    splits: dict[str, float] = {}
    for idx, n in enumerate(nodes):
        if idx == 0:
            splits[n["code"]] = 0.68
        elif idx == 1:
            splits[n["code"]] = 0.12
        elif idx == 2:
            splits[n["code"]] = 0.08
        elif n["mode"] == "ehailing":
            splits[n["code"]] = 0.07
        else:
            splits[n["code"]] = 0.05 / max(1, len(nodes) - 4)
    if primary not in splits and nodes:
        splits[primary] = 1.0
    total = sum(splits.values()) or 1.0
    return {k: round(v / total, 4) for k, v in splits.items()}


class FastFallbackSimulator(BaseSimulator):
    def run(
        self,
        venue: dict[str, Any],
        intake: EventIntake,
        ml_params: MLParameters,
        scenario: SimScenarioConfig,
        record_frames: bool = True,
    ) -> tuple[SimMetrics, PlaybackPayload]:
        return self.simulate_mesoscopic(
            venue=venue,
            intake=intake,
            ml_params=ml_params,
            scenario=scenario,
            record_frames=record_frames,
            engine_label="fast_fallback",
        )

    def simulate_mesoscopic(
        self,
        venue: dict[str, Any],
        intake: EventIntake,
        ml_params: MLParameters,
        scenario: SimScenarioConfig,
        record_frames: bool = True,
        engine_label: str = "fast_fallback",
        corridor_geometries: dict[str, list[list[float]]] | None = None,
        sampled_agents_by_min: dict[int, list[list[float]]] | None = None,
    ) -> tuple[SimMetrics, PlaybackPayload]:
        nodes = venue.get("nodes", [])
        gates = venue.get("exit_gates", [])
        if corridor_geometries is None and record_frames:
            from app.sim.real_corridors import walking_routes_for

            corridor_geometries = walking_routes_for(venue)
        center_lat = float(venue["center_lat"])
        center_lng = float(venue["center_lng"])

        is_baseline = scenario.scenario_name == "baseline"
        compliance = 0.0 if is_baseline else (
            scenario.compliance_override if scenario.compliance_override is not None else ml_params.marshal_compliance_rate
        )

        selfish = default_selfish_splits(venue)
        target_splits = scenario.node_split_ratios or selfish
        # Blend compliant crowd using AI target_splits with non-compliant crowd using selfish routing
        effective_splits: dict[str, float] = {}
        for n in nodes:
            code = n["code"]
            if code in scenario.closed_nodes or (n["mode"] == "shuttle_bus" and scenario.shuttle_buses <= 0):
                # No event shuttles without a plan, so nobody heads for the bus bays
                effective_splits[code] = 0.0
            else:
                effective_splits[code] = compliance * target_splits.get(code, 0.0) + (1.0 - compliance) * selfish.get(code, 0.0)

        split_sum = sum(effective_splits.values())
        if split_sum <= 0:
            effective_splits = {n["code"]: (0.0 if n["code"] in scenario.closed_nodes else 1.0) for n in nodes}
            split_sum = sum(effective_splits.values()) or 1.0
        effective_splits = {k: v / split_sum for k, v in effective_splits.items()}

        duration_mins = 96
        step_mins = 2
        total_crowd = float(intake.crowd_size)
        surge_mins = max(16, ml_params.surge_duration_mins)
        walk_speed = max(0.55, ml_params.effective_walk_speed_mps * scenario.rain_walk_multiplier)

        # Road congestion starts elevated for baseline / heavy rain and eases with outer-ring PDRM staging
        base_road_congestion = 0.88 if is_baseline else (0.56 if scenario.pdrm_bus_lane_enabled else 0.72)
        if intake.weather == "heavy_rain":
            base_road_congestion = min(0.96, base_road_congestion + 0.12)

        queues: dict[str, float] = {n["code"]: 0.0 for n in nodes}
        in_transit: dict[str, list[tuple[int, float]]] = {n["code"]: [] for n in nodes}
        node_cleared: dict[str, float] = {n["code"]: 0.0 for n in nodes}
        node_wait_accum: dict[str, float] = {n["code"]: 0.0 for n in nodes}
        node_wait_samples: dict[str, int] = {n["code"]: 0 for n in nodes}
        # Stations never shut because of crowds: staff limit entry and the queue waits outside.
        # Only a what-if (a fault, a broken line) takes a station out of service.
        limited_prev: dict[str, bool] = {}
        overloaded_set: set[str] = set()
        closed_set: set[str] = set(scenario.closed_nodes)
        open_nodes = [x for x in nodes if x["code"] not in closed_set]
        stranded = 0.0
        # Live control (plan only): when a station is about to fill, gate marshals send newcomers elsewhere
        redirect_to: dict[str, str] = {}
        events: list[dict[str, Any]] = []
        # Staggered exit (plan only): sections are released at the rate transport can board them,
        # so the extra wait happens seated inside the venue instead of in a street queue
        held_in_venue = 0.0
        pacing = False
        last_road_congestion = base_road_congestion

        total_released = 0.0
        cleared_total = 0.0
        max_queue_pax = 0
        clearance_time_mins = duration_mins
        cleared_95_hit = False

        frames: list[TickFrame] = []
        primary_code = nodes[0]["code"] if nodes else "KJ10"

        for minute in range(0, duration_mins + 1, step_mins):
            # Bell-shaped outflow curve during surge window
            if total_released < total_crowd and minute > 0:
                if minute <= surge_mins:
                    phase = minute / surge_mins
                    # Peak outflow near 35% of surge window
                    shape = math.sin(math.pi * min(1.0, phase)) ** 0.85
                    batch = min(
                        total_crowd - total_released,
                        ml_params.peak_outflow_pax_per_min * step_mins * max(0.28, shape) * 1.15,
                    )
                else:
                    # Tail trickle
                    batch = min(total_crowd - total_released, max(120.0, (total_crowd - total_released) * 0.32))
                total_released += batch
            else:
                batch = 0.0

            if not is_baseline and compliance > 0:
                board_rate = sum(
                    compute_node_effective_clearance(x, ml_params, scenario, last_road_congestion) for x in open_nodes
                )
                release_cap = board_rate * step_mins
                held_in_venue += batch
                batch = min(held_in_venue, release_cap) if release_cap > 0 else held_in_venue
                held_in_venue -= batch
                if held_in_venue > 50 and not pacing:
                    pacing = True
                    events.append({"minute": minute, "kind": "pace", "rate": round(board_rate), "held": round(held_in_venue)})
                elif held_in_venue <= 50 and pacing:
                    pacing = False
                    events.append({"minute": minute, "kind": "released", "rate": round(board_rate), "held": 0})

            # Assign outflow to stations. Out-of-service stations send everyone to the nearest open one;
            # at a station with entry limits, about 1 in 5 new arrivals gives up and walks to the next station.
            def _nearest_open(src: dict[str, Any]) -> dict[str, Any] | None:
                # People turned away walk to another station or bus stop: never to a car park, nor a bus bay with no buses
                walkable = [
                    x for x in open_nodes
                    if x["code"] != src["code"]
                    and x["mode"] != "private_car"
                    and not (x["mode"] == "shuttle_bus" and scenario.shuttle_buses <= 0)
                ]
                cands = [x for x in walkable if not limited_prev.get(x["code"])] or walkable
                if not cands:
                    return None
                return min(cands, key=lambda x: (float(x["lat"]) - float(src["lat"])) ** 2 + (float(x["lng"]) - float(src["lng"])) ** 2)

            node_by_code = {x["code"]: x for x in nodes}

            def _projected_load(x: dict[str, Any]) -> float:
                """Queue now plus people already walking there, minus what the trains clear before they arrive."""
                c = x["code"]
                rate = compute_node_effective_clearance(x, ml_params, scenario, last_road_congestion)
                incoming = sum(p for _, p in in_transit[c])
                walk = float(x.get("walking_minutes_from_center", 10))
                return max(0.0, queues[c] + incoming - rate * walk) / max(float(x["max_queue_capacity"]), 1.0)

            redirect_share: dict[str, float] = {}
            if not is_baseline and compliance > 0 and batch > 0:
                loads = {x["code"]: _projected_load(x) for x in open_nodes}
                # Drop a redirect once the source has recovered, or when its target starts filling up itself
                for c, t in list(redirect_to.items()):
                    src_now = queues[c] / max(float(node_by_code[c]["max_queue_capacity"]), 1.0)
                    if (loads[c] < 0.7 and src_now < 0.6) or loads.get(t, 0) >= 0.85:
                        events.append({"minute": minute, "kind": "resume", "from": c, "to": redirect_to.pop(c),
                                       "load_pct": round(src_now * 100), "projected_pct": round(loads[c] * 100)})
                busy_targets = set(redirect_to.values())
                for x in sorted(open_nodes, key=lambda y: -loads[y["code"]]):
                    c = x["code"]
                    now_load = queues[c] / max(float(x["max_queue_capacity"]), 1.0)
                    if c in redirect_to or c in busy_targets or not (loads[c] >= 0.95 or now_load >= 0.8):
                        continue
                    # Drivers are heading for their own car; marshals can't send them to a train instead
                    if x["mode"] == "private_car":
                        continue
                    w0 = float(x.get("walking_minutes_from_center", 10))
                    cands = [
                        y for y in open_nodes
                        if y["code"] != c
                        and y["code"] not in redirect_to
                        and y["code"] not in busy_targets
                        and loads[y["code"]] < 0.6
                        # Bus bays fill in minutes (a bus takes 80): marshals only redirect to stations with trains
                        and y["mode"] in ("lrt_mrt", "monorail", "ktm_brt")
                        and float(y.get("walking_minutes_from_center", 10)) - w0 <= 15
                    ]
                    if not cands:
                        continue
                    tgt = min(cands, key=lambda y: max(0.0, float(y.get("walking_minutes_from_center", 10)) - w0) + 20 * loads[y["code"]])
                    redirect_to[c] = tgt["code"]
                    busy_targets.add(tgt["code"])
                    events.append({
                        "minute": minute, "kind": "redirect", "from": c, "to": tgt["code"],
                        "load_pct": round(now_load * 100), "projected_pct": round(loads[c] * 100),
                    })
                # Move only the overflow: the further past 85% a station is heading, the more people are sent on
                for c in redirect_to:
                    over = max(0.0, loads[c] - 0.85) / max(loads[c], 0.01)
                    redirect_share[c] = min(compliance, max(0.2, over))

            assigned = 0.0
            for n in nodes:
                code = n["code"]
                pax = batch * effective_splits.get(code, 0.0)
                if pax <= 0:
                    continue
                if code in redirect_to and code not in closed_set:
                    # Those who follow marshals (compliance) take the redirect; the rest carry on
                    tgt = node_by_code[redirect_to[code]]
                    share = redirect_share.get(code, 0.3)
                    legs = [(n, pax * (1 - share)), (tgt, pax * share)]
                elif code in closed_set:
                    alt = _nearest_open(n)
                    legs = [(alt, pax)] if alt else []
                elif limited_prev.get(code):
                    alt = _nearest_open(n)
                    legs = [(n, pax * 0.8), (alt, pax * 0.2)] if alt else [(n, pax)]
                else:
                    legs = [(n, pax)]
                for dest_node, leg_pax in legs:
                    base_walk = float(dest_node.get("walking_minutes_from_center", 10))
                    adj_walk = max(3, int(round(base_walk * (1.25 / walk_speed))))
                    in_transit[dest_node["code"]].append((minute + adj_walk, leg_pax))
                    assigned += leg_pax
            # Nobody has anywhere to go (everything out of service): they stay at the venue
            stranded += max(0.0, batch - assigned)

            # Process arrivals & clear queues
            road_congestion = max(0.25, base_road_congestion * (0.95 if minute > 40 else 1.0))
            last_road_congestion = road_congestion
            node_states: list[NodeTickState] = []
            edges: list[EdgeDensity] = []

            for idx, n in enumerate(nodes):
                code = n["code"]
                arrivals = sum(p for (amin, p) in in_transit[code] if amin <= minute)
                in_transit[code] = [(amin, p) for (amin, p) in in_transit[code] if amin > minute]
                queues[code] += arrivals

                is_closed = code in closed_set
                cap = float(n["max_queue_capacity"])

                if is_closed:
                    eff_clear = 0.0
                    status = "closed"
                else:
                    # Trains keep running at full rate; entry control only holds the overflow outside
                    eff_clear = compute_node_effective_clearance(n, ml_params, scenario, road_congestion) * step_mins
                    ratio = queues[code] / max(cap, 1.0)
                    if ratio > 1.0 and n["mode"] != "private_car":
                        overloaded_set.add(code)
                        status = "controlled"
                    elif ratio >= 0.80:
                        # A queue of cars in a car park is traffic, not a crowd held outside a station
                        if n["mode"] != "private_car":
                            overloaded_set.add(code)
                        status = "red"
                    elif ratio >= 0.50:
                        status = "yellow"
                    else:
                        status = "green"
                limited_prev[code] = status == "controlled"

                cleared_now = min(queues[code], eff_clear)
                queues[code] = max(0.0, queues[code] - cleared_now)
                # Steady-state platform queue (passengers waiting between headway arrivals + spillover backlog)
                active_platform_queue = int(round(queues[code] + cleared_now * 0.55))
                node_cleared[code] += cleared_now
                cleared_total += cleared_now

                headway_floor = 3.5 if n["mode"] in ("lrt_mrt", "ktm_brt") else (5.0 if n["mode"] in ("monorail", "shuttle_bus") else 4.0)
                if is_closed:
                    wait_mins = 0.0
                else:
                    clr_rate = max(eff_clear / step_mins, 12.0)
                    wait_mins = round(headway_floor + active_platform_queue / clr_rate, 1)
                # Nobody stands in one queue for more than 3 hours; past that it is a crowd safety incident
                wait_mins = min(wait_mins, 180.0)
                if active_platform_queue > 10:
                    node_wait_accum[code] += wait_mins
                    node_wait_samples[code] += 1
                elif minute >= 12 and minute <= 68 and effective_splits.get(code, 0) > 0.01:
                    node_wait_accum[code] += headway_floor
                    node_wait_samples[code] += 1

                if record_frames:
                    node_states.append(
                        NodeTickState(
                            code=code,
                            lat=float(n["lat"]),
                            lng=float(n["lng"]),
                            queue_count=active_platform_queue,
                            wait_mins=wait_mins,
                            status=status,
                            walking=int(round(sum(p for _, p in in_transit[code]))),
                        )
                    )
                    # Build corridor path density from nearest exit gate to node
                    path = None
                    if corridor_geometries and code in corridor_geometries:
                        path = corridor_geometries[code]
                    else:
                        gate = gates[idx % len(gates)] if gates else {"lat": center_lat, "lng": center_lng}
                        mid_lat = (float(gate["lat"]) + float(n["lat"])) / 2.0
                        mid_lng = (float(gate["lng"]) + float(n["lng"])) / 2.0
                        path = [
                            [float(gate["lng"]), float(gate["lat"])],
                            [round(mid_lng + (0.0005 if idx % 2 == 0 else -0.0005), 6), round(mid_lat, 6)],
                            [float(n["lng"]), float(n["lat"])],
                        ]

                    # Density level reflects both in-transit corridor load and node congestion
                    in_flight = sum(p for _, p in in_transit[code])
                    edge_load = (in_flight + queues[code] * 0.45) / max(cap * 0.7, 250.0)
                    e_level = "red" if edge_load > 0.80 else ("yellow" if edge_load > 0.42 else "green")
                    edges.append(EdgeDensity(path=path, density_level=e_level))

            queued_now = (sum(ns.queue_count for ns in node_states) if node_states else int(round(sum(queues.values())))) + int(round(stranded))
            max_queue_pax = max(max_queue_pax, queued_now)
            if not cleared_95_hit and total_crowd > 0 and cleared_total >= total_crowd * 0.94 and minute > 15:
                clearance_time_mins = minute
                cleared_95_hit = True

            if record_frames:
                if sampled_agents_by_min and minute in sampled_agents_by_min:
                    agents = sampled_agents_by_min[minute]
                else:
                    agents = self._synthesize_corridor_agents(
                        nodes=nodes,
                        gates=gates,
                        in_transit=in_transit,
                        queues=queues,
                        total_crowd=total_crowd,
                        minute=minute,
                        corridor_geometries=corridor_geometries,
                    )
                frames.append(
                    TickFrame(
                        minute=minute,
                        cleared_total=int(round(min(total_crowd, cleared_total))),
                        queued_total=queued_now,
                        nodes=node_states,
                        edges=edges,
                        agents=agents,
                        redirects=[{"from": a, "to": b} for a, b in redirect_to.items()],
                        held_in_venue=int(round(held_in_venue)),
                    )
                )

        if not cleared_95_hit:
            # Estimate remaining clearance beyond 96 min window
            rem = max(0.0, total_crowd - cleared_total)
            avg_clear_rate = max(sum(float(n["base_clearance_per_min"]) for n in nodes) * 0.55, 250.0)
            clearance_time_mins = int(duration_mins + min(65, round(rem / avg_clear_rate)))

        # Compute weighted average wait
        total_node_cleared = sum(node_cleared.values()) or 1.0
        node_wait_map: dict[str, float] = {}
        weighted_wait = 0.0
        for n in nodes:
            c = n["code"]
            avg_w = round(node_wait_accum[c] / max(node_wait_samples[c], 1), 1)
            node_wait_map[c] = avg_w
            weighted_wait += avg_w * (node_cleared[c] / total_node_cleared)

        avg_wait_final = round(weighted_wait, 1)

        metrics = SimMetrics(
            engine=engine_label,  # type: ignore[arg-type]
            scenario_name=scenario.scenario_name,
            total_crowd=intake.crowd_size,
            cleared_within_window=int(round(min(total_crowd, cleared_total))),
            clearance_time_mins=clearance_time_mins,
            avg_wait_mins=avg_wait_final,
            max_queue_pax=max_queue_pax,
            overloaded_nodes=sorted(overloaded_set),
            closed_nodes=sorted(closed_set),
            road_congestion_pct=round(base_road_congestion * 100.0, 1),
            node_splits={k: round(v, 4) for k, v in effective_splits.items()},
            node_wait_mins=node_wait_map,
            shuttle_buses_deployed=0 if is_baseline else scenario.shuttle_buses,
            vans_deployed=0 if is_baseline else scenario.ondemand_vans,
            marshal_headcount=0 if is_baseline else scenario.marshal_headcount,
        )

        payload = PlaybackPayload(
            duration_mins=duration_mins,
            marshals=[] if is_baseline else scenario.marshal_pins,
            frames=frames,
            events=events,
        )
        return metrics, payload

    @staticmethod
    def _synthesize_corridor_agents(
        nodes: list[dict[str, Any]],
        gates: list[dict[str, Any]],
        in_transit: dict[str, list[tuple[int, float]]],
        queues: dict[str, float],
        total_crowd: float,
        minute: int,
        corridor_geometries: dict[str, list[list[float]]] | None = None,
    ) -> list[list[float]]:
        agents: list[list[float]] = []
        for idx, n in enumerate(nodes):
            code = n["code"]
            mode_id = MODE_TO_ID.get(n["mode"], 0)
            active_load = sum(p for _, p in in_transit.get(code, [])) + queues.get(code, 0.0) * 0.6
            count = int(min(36, max(1 if minute < 75 and active_load > 25 else 0, round((active_load / max(total_crowd, 1.0)) * 220))))
            if count == 0:
                continue
            path = corridor_geometries.get(code) if corridor_geometries else None
            if not path or len(path) < 2:
                gate = gates[idx % len(gates)] if gates else {"lat": n["lat"], "lng": n["lng"]}
                path = [[float(gate["lng"]), float(gate["lat"])], [float(n["lng"]), float(n["lat"])]]
            for j in range(count):
                t = ((j + 1) / (count + 1)) * 0.92 + ((minute % 6) * 0.012)
                t = min(0.98, max(0.04, t))
                seg_idx = min(len(path) - 2, int(t * (len(path) - 1)))
                local_t = t * (len(path) - 1) - seg_idx
                p0, p1 = path[seg_idx], path[seg_idx + 1]
                jitter = ((j % 5) - 2) * 0.00011
                lng = p0[0] + (p1[0] - p0[0]) * local_t + jitter
                lat = p0[1] + (p1[1] - p0[1]) * local_t - jitter * 0.8
                agents.append([round(lng, 6), round(lat, 6), mode_id])
        return agents
