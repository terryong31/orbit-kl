"""
Persistence layer for OrbitKL using Supabase PostgreSQL (local self-hosted or cloud)
with an automatic local JSON fallback store in backend/data/store/ for zero-downtime resilience.
"""

from __future__ import annotations

import json
import re
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx
from supabase import Client, ClientOptions, create_client

from app.config import settings
from app.schemas.intake import AlertBanner
from app.schemas.report import SimulationRunRecord
from app.security import is_valid_run_id


class OrbitRepository:
    def __init__(self) -> None:
        self._raw_client: Client | None = None
        self._sb_checked_at: float = 0.0
        self._sb_reachable: bool = False
        if settings.supabase_url and settings.supabase_service_role_key:
            try:
                self._raw_client = create_client(
                    settings.supabase_url,
                    settings.supabase_service_role_key,
                    options=ClientOptions(
                        postgrest_client_timeout=3.0,
                        postgrest_client_retry=False,
                    ),
                )
            except Exception:
                self._raw_client = None

        self.seed_path = settings.data_dir / "seed_venues_nodes.json"
        self.store_dir = settings.store_dir
        self.venues_dir = self.store_dir / "venues"
        self.runs_dir = self.store_dir / "runs"
        self.assignments_file = self.store_dir / "assignments.json"
        self.venues_dir.mkdir(parents=True, exist_ok=True)
        self.runs_dir.mkdir(parents=True, exist_ok=True)

    @property
    def _client(self) -> Client | None:
        if self._raw_client is None:
            return None
        now = time.monotonic()
        ttl = 15.0 if self._sb_reachable else 5.0
        if now - self._sb_checked_at < ttl:
            return self._raw_client if self._sb_reachable else None
        self._sb_checked_at = now
        try:
            resp = httpx.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/venues?select=id&limit=1",
                headers={
                    "apikey": settings.supabase_service_role_key,
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                },
                timeout=0.6,
            )
            self._sb_reachable = resp.status_code < 500
        except Exception:
            self._sb_reachable = False
        return self._raw_client if self._sb_reachable else None

    @property
    def supabase_available(self) -> bool:
        return self._client is not None

    def _load_seed_venues(self) -> list[dict[str, Any]]:
        venues = json.loads(self.seed_path.read_text()) if self.seed_path.exists() else []
        by_slug = {v["slug"]: v for v in venues}
        for p in self.venues_dir.glob("*.json"):
            try:
                v = json.loads(p.read_text())
                by_slug.setdefault(v["slug"], v)
            except Exception:
                continue
        return list(by_slug.values())

    def upsert_venue(self, venue: dict[str, Any]) -> dict[str, Any]:
        if not re.fullmatch(r"[a-z0-9-]{1,80}", str(venue.get("slug", ""))):
            raise ValueError("Invalid venue slug")
        (self.venues_dir / f"{venue['slug']}.json").write_text(json.dumps(venue, indent=2))
        if self._client is not None:
            try:
                self._client.table("venues").upsert(
                    {
                        "id": venue["id"],
                        "slug": venue["slug"],
                        "name": venue["name"],
                        "center_lat": venue["center_lat"],
                        "center_lng": venue["center_lng"],
                        "default_corridors": venue.get("default_corridors", {}),
                        "exit_gates": venue.get("exit_gates", []),
                        "ring_geometries": venue.get("ring_geometries", {}),
                    },
                    on_conflict="slug",
                ).execute()
                node_rows = [
                    {
                        "venue_id": venue["id"],
                        "code": n["code"],
                        "name": n["name"],
                        "mode": n["mode"],
                        "ring_zone": n["ring_zone"],
                        "lat": n["lat"],
                        "lng": n["lng"],
                        "max_queue_capacity": n["max_queue_capacity"],
                        "base_clearance_per_min": n["base_clearance_per_min"],
                        "traffic_sensitivity": n["traffic_sensitivity"],
                        "is_scalable": bool(n.get("is_scalable", False)),
                        "corridor_tags": n.get("corridor_tags", []),
                        "walking_minutes_from_center": int(n.get("walking_minutes_from_center", 10)),
                    }
                    for n in venue.get("nodes", [])
                ]
                if node_rows:
                    self._client.table("dispersal_nodes").upsert(
                        node_rows, on_conflict="venue_id,code"
                    ).execute()
            except Exception:
                pass
        return venue

    def list_venues(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                res = self._client.table("venues").select("*").order("slug").execute()
                nodes_res = self._client.table("dispersal_nodes").select("*").execute()
                nodes_by_venue: dict[str, list[dict[str, Any]]] = {}
                for n in nodes_res.data or []:
                    nodes_by_venue.setdefault(n["venue_id"], []).append(n)
                venues = []
                for v in res.data or []:
                    v_copy = dict(v)
                    v_copy["nodes"] = nodes_by_venue.get(v["id"], [])
                    venues.append(v_copy)
                if venues:
                    return venues
            except Exception:
                pass
        return self._load_seed_venues()

    def get_venue(self, venue_id_or_slug: str) -> dict[str, Any] | None:
        venues = self.list_venues()
        for v in venues:
            if v.get("slug") == venue_id_or_slug or str(v.get("id")) == venue_id_or_slug:
                return v
        return None

    def save_run(self, run: SimulationRunRecord) -> SimulationRunRecord:
        if not is_valid_run_id(run.id):
            raise ValueError("Invalid run id")
        # Always persist locally as resilience cache
        run_path = self.runs_dir / f"{run.id}.json"
        run_path.write_text(run.model_dump_json(indent=2))

        if self._client is not None:
            try:
                payload = {
                    "id": run.id,
                    "venue_id": run.venue_id,
                    "event_intake": run.event_intake.model_dump(),
                    "ml_parameters": run.ml_parameters.model_dump(),
                    "baseline_metrics": run.baseline_metrics.model_dump(),
                    "optimized_metrics": run.optimized_metrics.model_dump(),
                    "framework_report": run.framework_report.model_dump(),
                    "baseline_playback": run.baseline_playback.model_dump(),
                    "optimized_playback": run.optimized_playback.model_dump(),
                    "is_published": run.is_published,
                    "active_alert": run.active_alert.model_dump() if run.active_alert else None,
                    "is_golden_demo": run.is_golden_demo,
                    "created_at": run.created_at,
                }
                self._client.table("simulation_runs").upsert(payload).execute()
            except Exception:
                pass
        return run

    def get_run(self, run_id: str) -> SimulationRunRecord | None:
        if not is_valid_run_id(run_id):
            return None
        if self._client is not None:
            try:
                res = (
                    self._client.table("simulation_runs")
                    .select("*, venues!inner(slug, name)")
                    .eq("id", run_id)
                    .limit(1)
                    .execute()
                )
                if res.data:
                    row = res.data[0]
                    venue_info = row.pop("venues", {}) or {}
                    row["venue_slug"] = venue_info.get("slug", row.get("event_intake", {}).get("venue_id", "klcc-park"))
                    row["venue_name"] = venue_info.get("name", "KLCC Park & Esplanade")
                    return SimulationRunRecord.model_validate(row)
            except Exception:
                pass

        run_path = self.runs_dir / f"{run_id}.json"
        if run_path.exists():
            return SimulationRunRecord.model_validate_json(run_path.read_text())
        return None

    def list_runs(self, golden_only: bool = False, limit: int = 20) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                q = (
                    self._client.table("simulation_runs")
                    .select(
                        "id, venue_id, event_intake, baseline_metrics, optimized_metrics, is_published, is_golden_demo, created_at, venues!inner(slug, name)"
                    )
                    .order("created_at", desc=True)
                    .limit(limit)
                )
                if golden_only:
                    q = q.eq("is_golden_demo", True)
                res = q.execute()
                items = []
                for row in res.data or []:
                    v_info = row.pop("venues", {}) or {}
                    items.append(
                        {
                            "id": row["id"],
                            "venue_id": row["venue_id"],
                            "venue_slug": v_info.get("slug", "klcc-park"),
                            "venue_name": v_info.get("name", "KLCC Park"),
                            "event_intake": row["event_intake"],
                            "baseline_metrics": row["baseline_metrics"],
                            "optimized_metrics": row["optimized_metrics"],
                            "is_published": row["is_published"],
                            "is_golden_demo": row["is_golden_demo"],
                            "created_at": row["created_at"],
                        }
                    )
                if items:
                    return items
            except Exception:
                pass

        items = []
        for p in sorted(self.runs_dir.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            try:
                r = SimulationRunRecord.model_validate_json(p.read_text())
                if golden_only and not r.is_golden_demo:
                    continue
                items.append(
                    {
                        "id": r.id,
                        "venue_id": r.venue_id,
                        "venue_slug": r.venue_slug,
                        "venue_name": r.venue_name,
                        "event_intake": r.event_intake.model_dump(),
                        "baseline_metrics": r.baseline_metrics.model_dump(),
                        "optimized_metrics": r.optimized_metrics.model_dump(),
                        "is_published": r.is_published,
                        "is_golden_demo": r.is_golden_demo,
                        "created_at": r.created_at,
                    }
                )
            except Exception:
                continue
        return items[:limit]

    def publish_run(self, run_id: str, active_alert: AlertBanner | None = None) -> SimulationRunRecord | None:
        run = self.get_run(run_id)
        if not run:
            return None
        run.is_published = True
        if active_alert is not None:
            if not active_alert.updated_at:
                active_alert.updated_at = datetime.now(timezone.utc).isoformat()
            run.active_alert = active_alert
        return self.save_run(run)

    def get_assignment_counts(self, run_id: str) -> dict[str, int]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("attendee_assignments")
                    .select("assigned_node_code")
                    .eq("run_id", run_id)
                    .execute()
                )
                counts: dict[str, int] = {}
                for row in res.data or []:
                    code = row["assigned_node_code"]
                    counts[code] = counts.get(code, 0) + 1
                return counts
            except Exception:
                pass

        if self.assignments_file.exists():
            all_data = json.loads(self.assignments_file.read_text())
            counts = {}
            for item in all_data.get(run_id, []):
                code = item["assigned_node_code"]
                counts[code] = counts.get(code, 0) + 1
            return counts
        return {}

    def record_assignment(
        self,
        run_id: str,
        destination_corridor: str,
        needs_accessibility: bool,
        assigned_node_code: str,
    ) -> None:
        record = {
            "id": str(uuid.uuid4()),
            "run_id": run_id,
            "destination_corridor": destination_corridor,
            "needs_accessibility": needs_accessibility,
            "assigned_node_code": assigned_node_code,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

        if self._client is not None:
            try:
                self._client.table("attendee_assignments").insert(record).execute()
            except Exception:
                pass

        all_data: dict[str, list[dict[str, Any]]] = {}
        if self.assignments_file.exists():
            try:
                all_data = json.loads(self.assignments_file.read_text())
            except Exception:
                all_data = {}
        all_data.setdefault(run_id, []).append(record)
        self.assignments_file.write_text(json.dumps(all_data, indent=2))


@lru_cache(maxsize=1)
def get_repository() -> OrbitRepository:
    return OrbitRepository()
