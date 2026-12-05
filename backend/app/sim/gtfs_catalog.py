"""
Official Malaysian rail station catalog powered by data.gov.my GTFS Static feeds:
  - Prasarana Rapid Rail KL (LRT, MRT, Monorail)
  - KTMB (KTM Komuter)
Caches stops locally in backend/data/gtfs_stops.json for instant <5ms spatial lookup.
"""

from __future__ import annotations

import csv
import io
import json
import math
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx

from app.config import settings

PRASARANA_RAIL_GTFS_URL = "https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl"
KTMB_GTFS_URL = "https://api.data.gov.my/gtfs-static/ktmb"


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _fetch_stops_zip(url: str, source_tag: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with httpx.Client(timeout=20.0, follow_redirects=True) as client:
        resp = client.get(url, headers={"User-Agent": "OrbitKL/1.0"})
        resp.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
            with zf.open("stops.txt") as fp:
                reader = csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig"))
                for r in reader:
                    try:
                        lat = float(r.get("stop_lat", "") or 0.0)
                        lng = float(r.get("stop_lon", "") or 0.0)
                    except ValueError:
                        continue
                    if lat == 0.0 or lng == 0.0:
                        continue
                    code = str(r.get("stop_id") or "").strip().upper()
                    name = str(r.get("stop_name") or "").strip()
                    if not code or not name:
                        continue
                    cat = str(r.get("category") or source_tag).strip().upper()
                    route_id = str(r.get("route_id") or "").strip().upper()
                    rows.append(
                        {
                            "code": code,
                            "name": name.title() if name.isupper() else name,
                            "lat": round(lat, 6),
                            "lng": round(lng, 6),
                            "category": cat,
                            "route_id": route_id,
                            "is_oku": str(r.get("isOKU", "true")).lower() != "false",
                        }
                    )
    return rows


def build_gtfs_catalog(force: bool = False) -> list[dict[str, Any]]:
    cache_path = settings.data_dir / "gtfs_stops.json"
    if cache_path.exists() and not force:
        try:
            data = json.loads(cache_path.read_text())
            if isinstance(data, list) and len(data) > 20:
                return data
        except Exception:
            pass

    stops: list[dict[str, Any]] = []
    try:
        stops.extend(_fetch_stops_zip(PRASARANA_RAIL_GTFS_URL, "RAIL"))
    except Exception:
        pass
    try:
        stops.extend(_fetch_stops_zip(KTMB_GTFS_URL, "KTM"))
    except Exception:
        pass

    if not stops:
        # Fallback from seed_venues_nodes.json if offline
        seed_path = settings.data_dir / "seed_venues_nodes.json"
        if seed_path.exists():
            for v in json.loads(seed_path.read_text()):
                for n in v.get("nodes", []):
                    if n["mode"] in ("lrt_mrt", "monorail", "ktm_brt"):
                        stops.append(
                            {
                                "code": n["code"],
                                "name": n["name"],
                                "lat": n["lat"],
                                "lng": n["lng"],
                                "category": "LRT" if "LRT" in n["name"] else "MRT",
                                "route_id": n["code"][:2],
                                "is_oku": True,
                            }
                        )

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(stops, indent=2))
    return stops


@lru_cache(maxsize=1)
def get_gtfs_catalog() -> list[dict[str, Any]]:
    return build_gtfs_catalog(force=False)


def _classify_station(stop: dict[str, Any]) -> tuple[str, int, int]:
    cat = stop.get("category", "").upper()
    rid = stop.get("route_id", "").upper()
    code = stop.get("code", "").upper()
    name = stop.get("name", "").upper()

    if "MR" in rid or "MONORAIL" in cat or code.startswith("MR"):
        return "monorail", 650, 110
    if "KTM" in cat or code.isdigit() or "KTM" in name:
        return "ktm_brt", 1500, 220
    if "BRT" in cat or code.startswith("SB") or "BRT" in rid:
        return "ktm_brt", 1200, 190
    if "MRT" in cat or code.startswith(("KG", "PY", "PYL")):
        return "lrt_mrt", 2400, 380
    return "lrt_mrt", 2000, 300


def find_nearby_stations(
    lat: float,
    lng: float,
    max_radius_m: float = 2400.0,
    limit: int = 5,
) -> list[dict[str, Any]]:
    stops = get_gtfs_catalog()
    candidates: list[tuple[float, dict[str, Any]]] = []
    for s in stops:
        dist = haversine_m(lat, lng, float(s["lat"]), float(s["lng"]))
        if dist <= max_radius_m:
            candidates.append((dist, s))
    candidates.sort(key=lambda item: item[0])

    selected: list[dict[str, Any]] = []
    seen_coords: list[tuple[float, float]] = []
    seen_names: set[str] = set()

    for dist, s in candidates:
        norm_name = s["name"].lower().replace("lrt", "").replace("mrt", "").strip()
        # Avoid picking duplicate entrance pins at the exact same station complex (<140m & same name)
        if norm_name in seen_names and any(haversine_m(s["lat"], s["lng"], clat, clng) < 220 for clat, clng in seen_coords):
            continue
        mode, max_cap, base_clr = _classify_station(s)
        walk_mins = max(3, int(round(dist / 76.0)))
        ring_zone = "inner" if dist <= 900.0 else "outer"
        cat_label = s.get("category", "Rail")
        display_name = s["name"] if cat_label.lower() in s["name"].lower() else f"{s['name']} {cat_label}"

        selected.append(
            {
                "code": s["code"],
                "name": display_name,
                "mode": mode,
                "ring_zone": ring_zone,
                "lat": float(s["lat"]),
                "lng": float(s["lng"]),
                "distance_m": int(round(dist)),
                "max_queue_capacity": max_cap,
                "base_clearance_per_min": base_clr,
                "traffic_sensitivity": 0.0 if mode != "ktm_brt" else 0.1,
                "is_scalable": mode == "ktm_brt",
                "walking_minutes_from_center": walk_mins,
            }
        )
        seen_names.add(norm_name)
        seen_coords.append((float(s["lat"]), float(s["lng"])))
        if len(selected) >= limit:
            break

    return selected


if __name__ == "__main__":
    all_stops = build_gtfs_catalog(force=True)
    print(f"Cached {len(all_stops)} GTFS stops.")
    for label, (la, ln) in [("TRX", (3.1425, 101.7181)), ("Merdeka 118", (3.1416, 101.7007)), ("Sunway Pyramid", (3.0725, 101.6065))]:
        print(label, "->", [(x["code"], x["name"], f"{x['distance_m']}m", f"{x['walking_minutes_from_center']}m") for x in find_nearby_stations(la, ln)])
