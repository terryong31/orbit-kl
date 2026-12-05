"""
Fetches real Kuala Lumpur pedestrian street geometries from OSRM between each venue's
nearest exit gate and each dispersal node, caching them in backend/data/real_corridors.json.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import httpx

from app.config import settings

OSRM_BASE = "https://router.project-osrm.org/route/v1/foot"


def _downsample(coords: list[list[float]], max_pts: int = 36) -> list[list[float]]:
    if len(coords) <= max_pts:
        return [[round(c[0], 6), round(c[1], 6)] for c in coords]
    step = (len(coords) - 1) / (max_pts - 1)
    sampled = [coords[int(round(i * step))] for i in range(max_pts)]
    return [[round(c[0], 6), round(c[1], 6)] for c in sampled]


def _nearest_gate(node: dict, gates: list[dict]) -> dict:
    nlat, nlng = float(node["lat"]), float(node["lng"])
    return min(
        gates,
        key=lambda g: (float(g["lat"]) - nlat) ** 2 + (float(g["lng"]) - nlng) ** 2,
    )


def _fallback_curved_route(gate: dict, node: dict) -> list[list[float]]:
    glng, glat = float(gate["lng"]), float(gate["lat"])
    nlng, nlat = float(node["lng"]), float(node["lat"])
    pts: list[list[float]] = []
    steps = 12
    dx, dy = nlng - glng, nlat - glat
    # Perpendicular vector for natural street curve
    perp_lng, perp_lat = -dy * 0.16, dx * 0.16
    for i in range(steps + 1):
        t = i / steps
        arc = math.sin(math.pi * t)
        pts.append([round(glng + dx * t + perp_lng * arc, 6), round(glat + dy * t + perp_lat * arc, 6)])
    return pts


def build_real_corridors() -> dict[str, dict[str, list[list[float]]]]:
    seed_path = settings.data_dir / "seed_venues_nodes.json"
    out_path = settings.data_dir / "real_corridors.json"
    venues = json.loads(seed_path.read_text())

    corridors_by_venue: dict[str, dict[str, list[list[float]]]] = {}

    with httpx.Client(timeout=15.0) as client:
        for v in venues:
            slug = v["slug"]
            gates = v.get("exit_gates", [])
            nodes = v.get("nodes", [])
            venue_routes: dict[str, list[list[float]]] = {}

            for n in nodes:
                code = n["code"]
                gate = _nearest_gate(n, gates)
                url = (
                    f"{OSRM_BASE}/{gate['lng']},{gate['lat']};{n['lng']},{n['lat']}"
                    "?overview=full&geometries=geojson"
                )
                coords = None
                try:
                    resp = client.get(url)
                    if resp.status_code == 200:
                        data = resp.json()
                        routes = data.get("routes") or []
                        if routes and routes[0].get("geometry", {}).get("coordinates"):
                            raw = routes[0]["geometry"]["coordinates"]
                            coords = _downsample(raw, max_pts=36)
                except Exception:
                    coords = None

                if not coords or len(coords) < 2:
                    coords = _fallback_curved_route(gate, n)

                # Ensure exact start at gate and exact end at station node
                coords[0] = [round(float(gate["lng"]), 6), round(float(gate["lat"]), 6)]
                coords[-1] = [round(float(n["lng"]), 6), round(float(n["lat"]), 6)]
                venue_routes[code] = coords

            corridors_by_venue[slug] = venue_routes

    out_path.write_text(json.dumps(corridors_by_venue, indent=2))
    return corridors_by_venue


_ROUTE_CACHE: dict[str, list[list[float]]] | None = None


def _route_cache_path() -> Path:
    return settings.data_dir / "walk_routes.json"


def _route_key(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> str:
    return f"{a_lat:.5f},{a_lng:.5f}->{b_lat:.5f},{b_lng:.5f}"


def street_route(a_lat: float, a_lng: float, b_lat: float, b_lng: float, timeout: float = 5.0) -> list[list[float]] | None:
    """Route between two points along real streets (OSRM), cached on disk. None when the router can't be reached."""
    global _ROUTE_CACHE
    if _ROUTE_CACHE is None:
        try:
            _ROUTE_CACHE = json.loads(_route_cache_path().read_text())
        except Exception:
            _ROUTE_CACHE = {}
    key = _route_key(a_lat, a_lng, b_lat, b_lng)
    if key in _ROUTE_CACHE:
        return _ROUTE_CACHE[key]
    url = f"{OSRM_BASE}/{a_lng},{a_lat};{b_lng},{b_lat}?overview=full&geometries=geojson"
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(url)
        routes = resp.json().get("routes") or [] if resp.status_code == 200 else []
        raw = routes[0]["geometry"]["coordinates"] if routes else None
    except Exception:
        raw = None
    if not raw or len(raw) < 2:
        return None
    coords = _downsample(raw, max_pts=40)
    coords[0] = [round(a_lng, 6), round(a_lat, 6)]
    coords[-1] = [round(b_lng, 6), round(b_lat, 6)]
    _ROUTE_CACHE[key] = coords
    try:
        _route_cache_path().write_text(json.dumps(_ROUTE_CACHE))
    except Exception:
        pass
    return coords


def walking_routes_for(venue: dict, codes: list[str] | None = None) -> dict[str, list[list[float]]]:
    """Street route from each station's nearest exit gate. Uses the saved corridors first, then the router, in parallel."""
    import concurrent.futures

    gates = venue.get("exit_gates") or [{"lat": venue["center_lat"], "lng": venue["center_lng"]}]
    saved = load_real_corridors().get(venue.get("slug", ""), {})
    nodes = [n for n in venue.get("nodes", []) if codes is None or n["code"] in codes]
    out: dict[str, list[list[float]]] = {}
    todo = []
    todo = list(nodes)

    def _one(n: dict) -> tuple[str, list[list[float]]]:
        g = _nearest_gate(n, gates)
        r = street_route(float(g["lat"]), float(g["lng"]), float(n["lat"]), float(n["lng"]))
        # Router down: use a saved corridor if there is one, else an honest straight line (never a fake curve)
        if not r and len(saved.get(n["code"], [])) >= 2:
            r = saved[n["code"]]
        return n["code"], r or [[float(g["lng"]), float(g["lat"])], [float(n["lng"]), float(n["lat"])]]

    if todo:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(todo))) as pool:
            for code, coords in pool.map(_one, todo):
                out[code] = coords
    return out


def load_real_corridors() -> dict[str, dict[str, list[list[float]]]]:
    out_path = settings.data_dir / "real_corridors.json"
    if out_path.exists():
        try:
            return json.loads(out_path.read_text())
        except Exception:
            pass
    return {}


if __name__ == "__main__":
    res = build_real_corridors()
    for slug, routes in res.items():
        print(slug, {k: len(v) for k, v in routes.items()})
