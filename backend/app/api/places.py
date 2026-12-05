from __future__ import annotations

import httpx
from fastapi import APIRouter, Query

from app.sim.dynamic_venue import build_or_resolve_venue

router = APIRouter(prefix="/api/places", tags=["places"])

FEATURED_PLACES = [
    {"name": "The Exchange TRX, Kuala Lumpur", "lat": 3.1425, "lng": 101.7181, "category": "Commercial & Event Plaza"},
    {"name": "Merdeka 118 Precinct, Kuala Lumpur", "lat": 3.1416, "lng": 101.7007, "category": "Stadium & National Landmark"},
    {"name": "KLCC Park & Esplanade, Kuala Lumpur", "lat": 3.1557, "lng": 101.7147, "category": "Mega-Event & Countdown Hub"},
    {"name": "Stadium Nasional Bukit Jalil", "lat": 3.0546, "lng": 101.6914, "category": "National Stadium (85k+)"},
    {"name": "Sunway Pyramid, Bandar Sunway", "lat": 3.0725, "lng": 101.6065, "category": "Entertainment & BRT Hub"},
    {"name": "Pavilion Bukit Bintang, Kuala Lumpur", "lat": 3.1489, "lng": 101.7133, "category": "City Center Retail Strip"},
    {"name": "Dataran Merdeka, Kuala Lumpur", "lat": 3.1486, "lng": 101.6937, "category": "National Rally & Parade Square"},
    {"name": "MITEC Kuala Lumpur, Dutamas", "lat": 3.1782, "lng": 101.6669, "category": "Convention & Exhibition Centre"},
]


@router.get("/search")
def search_places(q: str = Query(default="", max_length=120)):
    query = q.strip()
    if not query:
        return FEATURED_PLACES[:6]

    low = query.lower()
    matched = [p for p in FEATURED_PLACES if low in p["name"].lower() or low in p["category"].lower()]

    # Query OpenStreetMap Nominatim for any arbitrary Malaysian venue/address
    live_results: list[dict] = []
    try:
        with httpx.Client(timeout=5.0) as client:
            resp = client.get(
                "https://nominatim.openstreetmap.org/search",
                params={"q": query, "format": "jsonv2", "limit": 6, "countrycodes": "my"},
                headers={"User-Agent": "OrbitKL-TransitTwin/1.0"},
            )
            if resp.status_code == 200:
                for item in resp.json():
                    display = str(item.get("display_name") or "").strip()
                    if not display:
                        continue
                    short = ", ".join(display.split(",")[:2]).strip()
                    lat = float(item["lat"])
                    lng = float(item["lon"])
                    # Deduplicate near-identical coordinates
                    if any(abs(m["lat"] - lat) < 0.001 and abs(m["lng"] - lng) < 0.001 for m in matched + live_results):
                        continue
                    live_results.append(
                        {
                            "name": short,
                            "lat": round(lat, 6),
                            "lng": round(lng, 6),
                            "category": str(item.get("type") or item.get("category") or "Location").replace("_", " ").title(),
                        }
                    )
    except Exception:
        pass

    return (matched + live_results)[:8]


@router.get("/preview")
def preview_place(
    lat: float = Query(..., ge=-1.0, le=8.5),
    lng: float = Query(..., ge=98.0, le=121.0),
    name: str = Query(default="Custom Event Venue", max_length=200),
):
    venue = build_or_resolve_venue(name=name, lat=lat, lng=lng, fetch_osrm=False)
    return {
        "venue": venue,
        "rail_count": sum(1 for n in venue["nodes"] if n["mode"] in ("lrt_mrt", "monorail", "ktm_brt")),
        "total_nodes": len(venue["nodes"]),
    }
