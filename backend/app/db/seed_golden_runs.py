"""
Seeds the sample events: two real past concerts at Stadium Nasional Bukit Jalil, with "without a plan"
calibrated to what data.gov.my Rapid Rail ridership shows for each night (see app/db/real_events.py).
"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone

from app.db.real_events import REAL_EVENTS, build_real_event
from app.db.repository import get_repository
from app.schemas.intake import DemographicMix, EventIntake
from app.schemas.report import SimulationRunRecord

# Earlier fictional demos (KLCC countdown 2027, BTS 2026) stay in the store but are no longer samples
RETIRED_GOLDEN_IDS = ["aaaaaaaa-aaaa-4aaa-8aaa-111111111111", "bbbbbbbb-bbbb-4bbb-8bbb-222222222222"]

NODE_KEYS = (
    "code", "name", "mode", "lat", "lng", "walking_minutes_from_center", "max_queue_capacity",
    "base_clearance_per_min", "ride_to_name", "ride_to_lat", "ride_to_lng", "ride_mins", "ride_path",
)


async def seed_golden() -> None:
    repo = get_repository()
    base_venue = repo.get_venue("bukit-jalil")
    if not base_venue:
        raise RuntimeError("Missing seed venue bukit-jalil")

    # Read the data.gov.my ridership before the simulator loads: libsumo and pyarrow clash if imported the other way round
    measured = {ev["key"]: build_real_event(ev, base_venue) for ev in REAL_EVENTS}
    from app.agent.graph import default_active_alert, run_orbit_workflow

    for ev in REAL_EVENTS:
        t0 = time.perf_counter()
        venue, real_check = measured[ev["key"]]
        intake = EventIntake(
            venue_id="bukit-jalil",
            crowd_size=ev["attendance"],
            event_type="concert",
            event_end_time=ev["end_time"],
            weather=ev["weather"],
            demographics=DemographicMix(youth_pct=72.0, families_pct=20.0, elderly_oku_pct=8.0),
            origin_corridors={
                "kl_sentral_hub": 0.35,
                "pj_subang_kj": 0.25,
                "putrajaya_south_ktm": 0.25,
                "ehailing_local": 0.15,
            },
            incentive_enabled=False,
            custom_prompt=None,
        )
        final_state = await run_orbit_workflow(venue=venue, intake=intake)
        report = final_state["framework_report"].model_copy(
            update={
                "network_nodes": [{k: n.get(k) for k in NODE_KEYS} for n in final_state["venue"]["nodes"]],
                "real_check": real_check,
            }
        )
        record = SimulationRunRecord(
            id=ev["run_id"],
            venue_id=str(base_venue["id"]),
            venue_slug=base_venue["slug"],
            venue_name=base_venue["name"],
            event_intake=intake,
            ml_parameters=final_state["ml_parameters"],
            baseline_metrics=final_state["baseline_metrics"],
            optimized_metrics=final_state["best_metrics"],
            framework_report=report,
            baseline_playback=final_state["baseline_playback"],
            optimized_playback=final_state["best_playback"],
            is_published=True,
            active_alert=default_active_alert(venue, report),
            is_golden_demo=True,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        repo.save_run(record)
        print(
            f"Seeded {ev['key']} ({record.id}) in {time.perf_counter() - t0:.1f}s | "
            f"real rail exits {real_check['rail_exits']:,} ({real_check['rail_share']:.0%}) | "
            f"wait {record.baseline_metrics.avg_wait_mins}m -> {record.optimized_metrics.avg_wait_mins}m | "
            f"out by T+{record.baseline_metrics.clearance_time_mins} -> T+{record.optimized_metrics.clearance_time_mins}"
        )

    for rid in RETIRED_GOLDEN_IDS:
        old = repo.get_run(rid)
        if old and old.is_golden_demo:
            repo.save_run(old.model_copy(update={"is_golden_demo": False}))


if __name__ == "__main__":
    asyncio.run(seed_golden())
