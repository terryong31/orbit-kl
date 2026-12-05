from __future__ import annotations

import uuid
from fastapi import APIRouter, HTTPException

from app.agent.graph import default_active_alert
from app.db.repository import get_repository
from app.schemas.intake import AttendeeAssignRequest
from app.schemas.report import SmartExitCard, SmartExitComparisonItem

router = APIRouter(prefix="/api/attendee", tags=["attendee"])

CORRIDOR_LABELS = {
    "pj_subang_kj": {"en": "PJ / Subang / Kelana Jaya Line", "bm": "PJ / Subang / Laluan Kelana Jaya", "zh": "八打灵 / 梳邦 / 格拉那再也线"},
    "kepong_putrajaya_py": {"en": "Kepong / Putrajaya MRT Line", "bm": "Kepong / MRT Laluan Putrajaya", "zh": "甲洞 / 布城捷运线"},
    "kl_sentral_hub": {"en": "KL Sentral / City Hub", "bm": "KL Sentral / Pusat Bandar", "zh": "吉隆坡中央车站 / 市区枢纽"},
    "putrajaya_south_ktm": {"en": "Serdang / Putrajaya / South KTM", "bm": "Serdang / Putrajaya / KTM Selatan", "zh": "沙登 / 布城 / 南线电动火车"},
    "ehailing_local": {"en": "E-Hailing (Grab) / Local", "bm": "E-Panggilan (Grab) / Sekitar", "zh": "电召车 (Grab) / 周边地区"},
}


@router.get("/{run_id}")
def get_attendee_context(run_id: str):
    repo = get_repository()
    run = repo.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"Event run '{run_id}' not found")
    venue = repo.get_venue(run.venue_slug) or repo.get_venue(run.venue_id)
    if not venue:
        raise HTTPException(status_code=404, detail="Venue not found")

    corridors = [
        {"id": k, "weight": v, "labels": CORRIDOR_LABELS.get(k, {"en": k, "bm": k, "zh": k})}
        for k, v in run.event_intake.origin_corridors.items()
    ]
    alert = run.active_alert or default_active_alert(venue, run.framework_report)
    return {
        "run_id": run.id,
        "venue_slug": run.venue_slug,
        "venue_name": run.venue_name,
        "is_published": run.is_published,
        "corridors": corridors,
        "active_alert": alert,
    }


@router.post("/{run_id}/assign", response_model=SmartExitCard)
def assign_attendee(run_id: str, req: AttendeeAssignRequest):
    repo = get_repository()
    run = repo.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"Event run '{run_id}' not found")
    venue = repo.get_venue(run.venue_slug) or repo.get_venue(run.venue_id)
    if not venue:
        raise HTTPException(status_code=404, detail="Venue not found")

    nodes = venue.get("nodes", [])
    gates = venue.get("exit_gates", [])
    node_map = {n["code"]: n for n in nodes}
    primary = nodes[0]

    # Candidate selection
    if req.needs_accessibility:
        # Prioritize On-Demand OKU/Family van or outer/accessible rail
        candidates = [n for n in nodes if n["mode"] == "ondemand_van"]
        if not candidates:
            candidates = [n for n in nodes if n["mode"] in ("lrt_mrt", "shuttle_bus") and n["code"] != primary["code"]]
    else:
        # Match corridor tags first, excluding closed/saturated nodes when healthy alternatives exist
        closed = set(run.optimized_metrics.closed_nodes)
        candidates = [
            n
            for n in nodes
            if req.destination_corridor in n.get("corridor_tags", [])
            and n["code"] not in closed
            and run.optimized_metrics.node_splits.get(n["code"], 0.0) > 0.01
        ]
        if not candidates:
            candidates = [n for n in nodes if n["code"] not in closed and n["code"] != primary["code"]]
        if not candidates:
            candidates = list(nodes)

    # Proportional load-balancing: pick candidate furthest below its target AI split ratio
    counts = repo.get_assignment_counts(run_id)
    total_assigned = max(sum(counts.values()), 1)
    target_splits = run.optimized_metrics.node_splits

    def _deficit_score(node: dict) -> float:
        c = node["code"]
        target = max(0.05, float(target_splits.get(c, 0.12)))
        # Keep primary station below baseline surge unless others are full
        if c == primary["code"] and len(candidates) > 1 and not req.needs_accessibility:
            target *= 0.72
        actual = counts.get(c, 0) / total_assigned
        # Higher score = more capacity headroom relative to AI target split
        return (target - actual) + (0.04 if node["ring_zone"] == "outer" and req.needs_accessibility else 0.0)

    chosen = max(candidates, key=_deficit_score)
    chosen_code = chosen["code"]
    repo.record_assignment(
        run_id=run_id,
        destination_corridor=req.destination_corridor,
        needs_accessibility=req.needs_accessibility,
        assigned_node_code=chosen_code,
    )

    # Find matching gate & walking path from playback edge geometry or gate->node coordinates
    gate = gates[0] if gates else {"name": "Main Exit", "lat": venue["center_lat"], "lng": venue["center_lng"]}
    for g in gates:
        # Pick gate geographically closest to chosen node
        if ((g["lat"] - chosen["lat"]) ** 2 + (g["lng"] - chosen["lng"]) ** 2) < (
            (gate["lat"] - chosen["lat"]) ** 2 + (gate["lng"] - chosen["lng"]) ** 2
        ):
            gate = g

    walking_path = [[float(gate["lng"]), float(gate["lat"])], [float(chosen["lng"]), float(chosen["lat"])]]
    node_idx = next((i for i, n in enumerate(nodes) if n["code"] == chosen_code), 0)
    if run.optimized_playback.frames:
        edges = run.optimized_playback.frames[0].edges
        if node_idx < len(edges) and len(edges[node_idx].path) >= 2:
            walking_path = edges[node_idx].path

    walk_mins = int(chosen.get("walking_minutes_from_center", 10))
    if req.needs_accessibility:
        walk_mins = max(5, walk_mins - 2)
    rec_wait = round(float(run.optimized_metrics.node_wait_mins.get(chosen_code, 8.5)), 1)
    rec_total = round(walk_mins + rec_wait, 1)

    # Baseline comparison against primary nearest station (e.g. KJ10 / SP31)
    def_walk = int(primary.get("walking_minutes_from_center", 5))
    def_wait = round(float(run.baseline_metrics.node_wait_mins.get(primary["code"], rec_wait)), 1)
    def_total = round(def_walk + def_wait, 1)
    def_status = (
        "closed"
        if primary["code"] in run.baseline_metrics.closed_nodes
        else "controlled"
        if primary["code"] in run.baseline_metrics.overloaded_nodes
        else "yellow"
    )

    time_saved = max(0, int(round(def_total - rec_total)))
    alert = run.active_alert or default_active_alert(venue, run.framework_report)

    # Lookup voucher incentive for the assigned recommended station
    voucher_reward = None
    inc_prog = run.framework_report.incentive_program
    tier_match = next((t for t in (inc_prog.tiers if inc_prog else []) if t.node_code == chosen_code), None)
    if tier_match and tier_match.amount_rm > 0:
        code_token = f"ORBIT-{tier_match.brand[:3].upper()}-{str(uuid.uuid4())[:4].upper()}"
        voucher_reward = {
            "brand": tier_match.brand,
            "amount_rm": tier_match.amount_rm,
            "voucher_code": code_token,
            "spot_name": f"{tier_match.brand} @ {chosen['name']}",
            "headline_en": f"Walk to {chosen['name']} to unlock RM {tier_match.amount_rm} {tier_match.brand} voucher",
            "headline_bm": f"Jalan ke {chosen['name']} untuk tebus baucar RM {tier_match.amount_rm} {tier_match.brand}",
            "headline_zh": f"步行前往 {chosen['name']} 即可领取 RM {tier_match.amount_rm} {tier_match.brand} 礼券",
        }
    elif run.event_intake.incentive_enabled and run.event_intake.voucher_budget_rm > 0 and chosen_code != primary["code"]:
        brands = run.event_intake.partner_brands or ["ZUS Coffee", "Starbucks"]
        brand = brands[node_idx % len(brands)]
        amt = max(2, int(round(run.event_intake.voucher_budget_rm)))
        code_token = f"ORBIT-{brand[:3].upper()}-{str(uuid.uuid4())[:4].upper()}"
        voucher_reward = {
            "brand": brand,
            "amount_rm": amt,
            "voucher_code": code_token,
            "spot_name": f"{brand} @ {chosen['name']}",
            "headline_en": f"Walk to {chosen['name']} to unlock RM {amt} {brand} voucher",
            "headline_bm": f"Jalan ke {chosen['name']} untuk tebus baucar RM {amt} {brand}",
            "headline_zh": f"步行前往 {chosen['name']} 即可领取 RM {amt} {brand} 礼券",
        }

    ride = next((n for n in run.framework_report.network_nodes if n.get("code") == chosen_code and n.get("ride_to_name")), None)
    ride_to, ride_mins = (ride["ride_to_name"], int(ride["ride_mins"])) if ride else (None, None)
    then_en = f" Then take the shuttle to {ride_to} ({ride_mins} min ride)." if ride else ""
    then_bm = f" Kemudian naik bas pengantara ke {ride_to} ({ride_mins} min perjalanan)." if ride else ""
    then_zh = f" 然后乘坐接驳巴士前往 {ride_to}（车程约 {ride_mins} 分钟）。" if ride else ""

    return SmartExitCard(
        run_id=run_id,
        ride_to_name=ride_to,
        ride_mins=ride_mins,
        venue_name=run.venue_name,
        destination_corridor=req.destination_corridor,
        needs_accessibility=req.needs_accessibility,
        recommended_gate=gate["name"],
        recommended_node_code=chosen_code,
        recommended_node_name=chosen["name"],
        recommended_mode=chosen["mode"],
        ring_zone=chosen["ring_zone"],
        walk_mins=walk_mins,
        wait_mins=rec_wait,
        total_mins=rec_total,
        time_saved_mins=time_saved,
        walking_path=walking_path,
        walking_instructions={
            "en": f"Exit via {gate['name']} and follow the marshals ({walk_mins} min walk) to {chosen['name']}.{then_en}",
            "bm": f"Keluar melalui {gate['name']} dan ikut arahan marsyal ({walk_mins} min jalan kaki) ke {chosen['name']}.{then_bm}",
            "zh": f"请从 {gate['name']} 离开，跟随工作人员指示步行约 {walk_mins} 分钟前往 {chosen['name']}。{then_zh}",
        },
        default_comparison=SmartExitComparisonItem(
            node_code=primary["code"],
            node_name=primary["name"],
            mode=primary["mode"],
            walk_mins=def_walk,
            wait_mins=def_wait,
            total_mins=def_total,
            status=def_status,  # type: ignore[arg-type]
            note="Out of service" if def_status == "closed" else "Entry limited, long queue outside" if def_status == "controlled" else "Busy",
        ),
        recommended_comparison=SmartExitComparisonItem(
            node_code=chosen_code,
            node_name=chosen["name"],
            mode=chosen["mode"],
            walk_mins=walk_mins,
            wait_mins=rec_wait,
            total_mins=rec_total,
            status="green",
            note=f"Recommended — Get home ~{time_saved} mins faster",
        ),
        voucher_reward=voucher_reward,
        active_alert=alert,
    )
