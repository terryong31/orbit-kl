from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timezone
from typing import AsyncGenerator

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from sse_starlette.sse import EventSourceResponse

from app.agent.graph import default_active_alert, run_orbit_workflow
from app.db.repository import get_repository
from app.schemas.intake import EventIntake, PublishRequest, RefineRequest
from app.schemas.report import SimulationRunRecord
from app.config import settings
from app.security import guard_run_start, run_slots
from app.services.pdf_guideline import generate_government_guideline_pdf
from app.sim.dynamic_venue import build_or_resolve_venue

router = APIRouter(prefix="/api/runs", tags=["runs"])


async def _holding_run_slot(gen: AsyncGenerator[dict[str, str], None]) -> AsyncGenerator[dict[str, str], None]:
    async with run_slots:
        async for item in gen:
            yield item


def _public_error(exc: Exception) -> str:
    # Internal error text can reveal paths and library details; keep it for local debugging only
    return "The simulation failed. Please try again." if settings.is_production else str(exc)


def _build_record(
    venue: dict,
    intake: EventIntake,
    final_state: dict,
    run_id: str | None = None,
    is_golden_demo: bool = False,
    is_published: bool = False,
) -> SimulationRunRecord:
    report = final_state["framework_report"].model_copy(
        update={
            "scenario_changes": final_state.get("scenario_changes", []),
            "network_nodes": [
                {k: n.get(k) for k in ("code", "name", "mode", "lat", "lng", "walking_minutes_from_center", "max_queue_capacity", "base_clearance_per_min", "ride_to_name", "ride_to_lat", "ride_to_lng", "ride_mins", "ride_path")}
                for n in final_state.get("venue", venue).get("nodes", [])
            ],
        }
    )
    return SimulationRunRecord(
        id=run_id or str(uuid.uuid4()),
        venue_id=str(venue["id"]),
        venue_slug=venue["slug"],
        venue_name=venue["name"],
        event_intake=intake,
        ml_parameters=final_state["ml_parameters"],
        baseline_metrics=final_state["baseline_metrics"],
        optimized_metrics=final_state["best_metrics"],
        framework_report=report,
        baseline_playback=final_state["baseline_playback"],
        optimized_playback=final_state["best_playback"],
        is_published=is_published,
        active_alert=default_active_alert(venue, report),
        is_golden_demo=is_golden_demo,
        created_at=datetime.now(timezone.utc).isoformat(),
    )


@router.get("")
def list_runs(golden_only: bool = Query(default=False)):
    return get_repository().list_runs(golden_only=golden_only)


@router.get("/{run_id}", response_model=SimulationRunRecord)
def get_run(run_id: str):
    run = get_repository().get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"Simulation run '{run_id}' not found")
    return run


@router.post("/optimize/stream")
async def optimize_stream(intake: EventIntake, request: Request):
    repo = get_repository()
    static_venue = None
    if intake.venue_lat is None or intake.venue_lng is None:
        static_venue = repo.get_venue(intake.venue_id)
        if not static_venue:
            raise HTTPException(status_code=404, detail=f"Venue '{intake.venue_id}' not found")

    async def event_generator() -> AsyncGenerator[dict[str, str], None]:
        queue: asyncio.Queue[dict] = asyncio.Queue()
        resolved_intake = intake
        venue = static_venue
        try:
            if venue is None and resolved_intake.venue_lat is not None and resolved_intake.venue_lng is not None:
                yield {
                    "event": "step",
                    "data": json.dumps({
                        "type": "step",
                        "step": "resolve_corridors",
                        "title": "Fetching Live Walking Street Paths",
                        "detail": f"Resolving OSRM street corridors around {resolved_intake.venue_name or resolved_intake.venue_id}.",
                    }),
                }
                venue = await asyncio.to_thread(
                    build_or_resolve_venue,
                    resolved_intake.venue_name or resolved_intake.venue_id,
                    resolved_intake.venue_lat,
                    resolved_intake.venue_lng,
                    True,
                )
                await asyncio.to_thread(repo.upsert_venue, venue)
                resolved_intake = resolved_intake.model_copy(
                    update={"venue_id": venue["slug"], "venue_name": venue["name"]}
                )

            assert venue is not None
            task = asyncio.create_task(
                run_orbit_workflow(venue=venue, intake=resolved_intake, emit_queue=queue)
            )

            while not task.done() or not queue.empty():
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=0.25)
                    yield {"event": evt.get("type", "step"), "data": json.dumps(evt)}
                except asyncio.TimeoutError:
                    continue

            final_state = await task
            record = _build_record(venue=venue, intake=resolved_intake, final_state=final_state)
            await asyncio.to_thread(repo.save_run, record)
            yield {
                "event": "complete",
                "data": json.dumps({"type": "complete", "run_id": record.id, "run": record.model_dump()}),
            }
        except Exception as exc:
            yield {
                "event": "error",
                "data": json.dumps({"type": "error", "message": _public_error(exc)}),
            }

    guard_run_start(request)
    return EventSourceResponse(_holding_run_slot(event_generator()))


@router.post("/{run_id}/refine/stream")
async def refine_stream(run_id: str, body: RefineRequest, request: Request):
    repo = get_repository()
    existing = repo.get_run(run_id)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Simulation run '{run_id}' not found")
    venue = repo.get_venue(existing.venue_slug) or repo.get_venue(existing.venue_id)
    if not venue:
        raise HTTPException(status_code=404, detail="Associated venue not found")

    merged_intake = existing.event_intake.model_copy(
        update={
            "custom_prompt": (
                f"{existing.event_intake.custom_prompt} | Refine: {body.prompt}"
                if existing.event_intake.custom_prompt
                else body.prompt
            )
        }
    )

    async def event_generator() -> AsyncGenerator[dict[str, str], None]:
        queue: asyncio.Queue[dict] = asyncio.Queue()
        await queue.put({
            "type": "step",
            "step": "refine_init",
            "title": "Parsing Human-in-the-Loop Refinement",
            "detail": f"Applying constraint: \"{body.prompt}\"",
        })
        task = asyncio.create_task(
            run_orbit_workflow(
                venue=venue,
                intake=merged_intake,
                refine_prompt=body.prompt,
                emit_queue=queue,
                overrides=body.overrides,
            )
        )

        try:
            while not task.done() or not queue.empty():
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=0.25)
                    yield {"event": evt.get("type", "step"), "data": json.dumps(evt)}
                except asyncio.TimeoutError:
                    continue

            final_state = await task
            # Update the run in-place or emit delta against previous optimized metrics
            prev_wait = existing.optimized_metrics.avg_wait_mins
            prev_clear = existing.optimized_metrics.clearance_time_mins
            record = _build_record(
                venue=venue,
                intake=merged_intake,
                final_state=final_state,
            )
            # A what-if is a new scenario: never overwrite the run it started from
            repo.save_run(record)
            yield {
                "event": "complete",
                "data": json.dumps(
                    {
                        "type": "complete",
                        "run_id": record.id,
                        "previous_optimized_metrics": {
                            "avg_wait_mins": prev_wait,
                            "clearance_time_mins": prev_clear,
                        },
                        "run": record.model_dump(),
                    }
                ),
            }
        except Exception as exc:
            yield {
                "event": "error",
                "data": json.dumps({"type": "error", "message": _public_error(exc)}),
            }

    guard_run_start(request)
    return EventSourceResponse(_holding_run_slot(event_generator()))


@router.post("/{run_id}/publish")
def publish_run(run_id: str, body: PublishRequest | None = None):
    repo = get_repository()
    updated = repo.publish_run(run_id, active_alert=body.active_alert if body else None)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Simulation run '{run_id}' not found")
    return {
        "run_id": updated.id,
        "is_published": updated.is_published,
        "qr_url": f"/go/{updated.id}",
        "active_alert": updated.active_alert,
    }


@router.get("/{run_id}/guideline.pdf")
def download_government_guideline_pdf(run_id: str):
    repo = get_repository()
    run = repo.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"Simulation run '{run_id}' not found")
    venue = repo.get_venue(run.venue_slug) or repo.get_venue(run.venue_id) or {"name": run.venue_name, "nodes": []}
    pdf_bytes = generate_government_guideline_pdf(run, venue)
    filename = f"OrbitKL-exit-plan-{run.venue_slug}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
