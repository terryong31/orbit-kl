"""
Dynamic Venue & Multimodal Perimeter Builder for arbitrary Malaysian coordinates.
Combines official GTFS rail stops + Outer-Ring Shuttle/Van/Grab staging + OSRM walking paths.
"""

from __future__ import annotations

import concurrent.futures
import json
import math
import re
import uuid
from typing import Any

import httpx

from app.config import settings
from app.sim.gtfs_catalog import find_nearby_stations
from app.sim.real_corridors import _downsample, _fallback_curved_route, _nearest_gate, load_real_corridors

OSRM_BASE = "https://router.project-osrm.org/route/v1/foot"


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:48] or "custom-venue"


def circle_ring(lat: float, lng: float, radius_m: float, steps: int = 44) -> dict[str, Any]:
    coords = []
    lat_deg_per_m = 1.0 / 110574.0
    lng_deg_per_m = 1.0 / (111320.0 * math.cos(math.radians(lat)))
    for i in range(steps + 1):
        theta = 2.0 * math.pi * (i % steps) / steps
        dlat = radius_m * math.sin(theta) * lat_deg_per_m
        dlng = radius_m * math.cos(theta) * lng_deg_per_m
        coords.append([round(lng + dlng, 6), round(lat + dlat, 6)])
    return {
        "type": "Feature",
        "properties": {"radius_m": radius_m},
        "geometry": {"type": "Polygon", "coordinates": [coords]},
    }


def _offset_latlng(lat: float, lng: float, north_m: float, east_m: float) -> tuple[float, float]:
    dlat = north_m / 110574.0
    dlng = east_m / (111320.0 * math.cos(math.radians(lat)))
    return round(lat + dlat, 6), round(lng + dlng, 6)


def _fetch_corridors_for_venue(slug: str, gates: list[dict[str, Any]], nodes: list[dict[str, Any]]) -> None:
    out_path = settings.data_dir / "real_corridors.json"
    existing = load_real_corridors()
    if slug in existing and all(n["code"] in existing[slug] for n in nodes):
        return

    venue_routes: dict[str, list[list[float]]] = dict(existing.get(slug, {}))
    missing = [n for n in nodes if n["code"] not in venue_routes or len(venue_routes[n["code"]]) < 2]

    def _fetch_one(n: dict[str, Any]) -> tuple[str, list[list[float]]]:
        code = n["code"]
        gate = _nearest_gate(n, gates)
        url = (
            f"{OSRM_BASE}/{gate['lng']},{gate['lat']};{n['lng']},{n['lat']}"
            "?overview=full&geometries=geojson"
        )
        coords = None
        try:
            with httpx.Client(timeout=2.5) as client:
                resp = client.get(url)
                if resp.status_code == 200:
                    routes = resp.json().get("routes") or []
                    if routes and routes[0].get("geometry", {}).get("coordinates"):
                        coords = _downsample(routes[0]["geometry"]["coordinates"], max_pts=32)
        except Exception:
            coords = None

        if not coords or len(coords) < 2:
            coords = _fallback_curved_route(gate, n)

        coords[0] = [round(float(gate["lng"]), 6), round(float(gate["lat"]), 6)]
        coords[-1] = [round(float(n["lng"]), 6), round(float(n["lat"]), 6)]
        return code, coords

    if missing:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(missing))) as pool:
            for code, coords in pool.map(_fetch_one, missing):
                venue_routes[code] = coords

    existing[slug] = venue_routes
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(existing, indent=2))


def build_or_resolve_venue(
    name: str,
    lat: float,
    lng: float,
    fetch_osrm: bool = True,
) -> dict[str, Any]:
    short_name = name.split(",")[0].strip() or "Event Venue"
    coord_key = f"orbitkl:{round(lat, 4)}:{round(lng, 4)}"
    venue_uuid = str(uuid.uuid5(uuid.NAMESPACE_DNS, coord_key))
    slug = f"{slugify(short_name)}-{venue_uuid[:6]}"

    # 4 Exit gates positioned ~130m N/E/S/W of venue center
    g_n = _offset_latlng(lat, lng, 130, 0)
    g_e = _offset_latlng(lat, lng, 0, 140)
    g_s = _offset_latlng(lat, lng, -130, 0)
    g_w = _offset_latlng(lat, lng, 0, -140)
    exit_gates = [
        {"id": "gate_north", "name": f"North Gate ({short_name})", "lat": g_n[0], "lng": g_n[1], "capacity_per_min": 460},
        {"id": "gate_east", "name": f"East Gate ({short_name})", "lat": g_e[0], "lng": g_e[1], "capacity_per_min": 440},
        {"id": "gate_south", "name": f"South Gate ({short_name})", "lat": g_s[0], "lng": g_s[1], "capacity_per_min": 440},
        {"id": "gate_west", "name": f"West Gate ({short_name})", "lat": g_w[0], "lng": g_w[1], "capacity_per_min": 420},
    ]

    rail_nodes = find_nearby_stations(lat, lng, max_radius_m=2400.0, limit=5)

    corridor_pool = ["pj_subang_kj", "kepong_putrajaya_py", "kl_sentral_hub"]
    for idx, rn in enumerate(rail_nodes):
        if idx == 0:
            rn["corridor_tags"] = ["pj_subang_kj", "kl_sentral_hub"]
        else:
            rn["corridor_tags"] = [corridor_pool[idx % len(corridor_pool)], "kl_sentral_hub"]

    # If location is outside Kuala Lumpur rail coverage (fewer than 2 rail stations), add Rapid Bus feeder hubs
    if len(rail_nodes) < 2:
        b1 = _offset_latlng(lat, lng, 520, -480)
        b2 = _offset_latlng(lat, lng, -480, 560)
        rail_nodes.append({
            "code": "BUS_HUB_N",
            "name": f"{short_name} North Feeder Bus Hub",
            "mode": "public_bus",
            "ring_zone": "inner",
            "lat": b1[0],
            "lng": b1[1],
            "distance_m": 710,
            "max_queue_capacity": 1200,
            "base_clearance_per_min": 190,
            "traffic_sensitivity": 0.65,
            "is_scalable": True,
            "corridor_tags": ["pj_subang_kj", "kl_sentral_hub"],
            "walking_minutes_from_center": 9,
        })
        rail_nodes.append({
            "code": "BUS_HUB_S",
            "name": f"{short_name} South Feeder Bus Hub",
            "mode": "public_bus",
            "ring_zone": "inner",
            "lat": b2[0],
            "lng": b2[1],
            "distance_m": 740,
            "max_queue_capacity": 1200,
            "base_clearance_per_min": 180,
            "traffic_sensitivity": 0.65,
            "is_scalable": True,
            "corridor_tags": ["kepong_putrajaya_py", "kl_sentral_hub"],
            "walking_minutes_from_center": 10,
        })

    # Always add 3 Outer-Ring Perimeter Staging zones (Shuttle, OKU Van, Grab)
    s_pos = _offset_latlng(lat, lng, 860, 780)
    v_pos = _offset_latlng(lat, lng, -620, 520)
    g_pos = _offset_latlng(lat, lng, 760, -820)

    outer_nodes = [
        {
            "code": "SHUTTLE_OUTER",
            "name": f"Outer Express Shuttle Bay ({short_name})",
            "mode": "shuttle_bus",
            "ring_zone": "outer",
            "lat": s_pos[0],
            "lng": s_pos[1],
            "distance_m": 1160,
            "max_queue_capacity": 1400,
            "base_clearance_per_min": 180,
            "traffic_sensitivity": 0.60,
            "is_scalable": True,
            "corridor_tags": ["pj_subang_kj", "kepong_putrajaya_py", "kl_sentral_hub"],
            "walking_minutes_from_center": 15,
        },
        {
            "code": "VAN_OKU",
            "name": "Priority OKU / Family Van Zone",
            "mode": "ondemand_van",
            "ring_zone": "outer",
            "lat": v_pos[0],
            "lng": v_pos[1],
            "distance_m": 810,
            "max_queue_capacity": 360,
            "base_clearance_per_min": 55,
            "traffic_sensitivity": 0.70,
            "is_scalable": True,
            "corridor_tags": ["ehailing_local", "kl_sentral_hub", "pj_subang_kj", "kepong_putrajaya_py"],
            "walking_minutes_from_center": 10,
        },
        {
            "code": "GRAB_ZONE",
            "name": "Satellite Grab Pickup Zone (1.2km Perimeter)",
            "mode": "ehailing",
            "ring_zone": "outer",
            "lat": g_pos[0],
            "lng": g_pos[1],
            "distance_m": 1120,
            "max_queue_capacity": 550,
            "base_clearance_per_min": 65,
            "traffic_sensitivity": 0.88,
            "is_scalable": False,
            "corridor_tags": ["ehailing_local"],
            "walking_minutes_from_center": 15,
        },
    ]

    all_nodes = rail_nodes + outer_nodes
    if fetch_osrm:
        _fetch_corridors_for_venue(slug, exit_gates, all_nodes)

    return {
        "id": venue_uuid,
        "slug": slug,
        "name": short_name,
        "center_lat": round(float(lat), 6),
        "center_lng": round(float(lng), 6),
        "default_corridors": {
            "pj_subang_kj": 0.40,
            "kepong_putrajaya_py": 0.30,
            "kl_sentral_hub": 0.20,
            "ehailing_local": 0.10,
        },
        "exit_gates": exit_gates,
        "ring_geometries": {
            "inner_ring": circle_ring(lat, lng, 800),
            "outer_ring": circle_ring(lat, lng, 1500),
        },
        "nodes": all_nodes,
    }
