"""
Real past events at Stadium Nasional Bukit Jalil, checked against data.gov.my Rapid Rail ridership.

For each night we measure how many extra trips left each nearby station compared with a normal day,
and use that as the "without a plan" behaviour. Attendance, timings and weather come from news
reports and the Open-Meteo archive (sources listed per event).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

from app.config import settings
from app.sim.fast_fallback import default_selfish_splits

RAPIDRAIL_URL = "https://storage.data.gov.my/transportation/rail/rapidrail_{year}_daily.parquet"

# Rapid Rail stations within reach of the stadium (real GTFS codes) and the venue node each maps to
STATION_TO_NODE = {
    "SP17: Bukit Jalil": "SP31",  # Bukit Jalil LRT in the venue network
    "SP18: Sri Petaling": "SP30",
    "SP16: Sungai Besi": "SP30",  # one stop on from Sri Petaling, folded into it
    "SP19: Awan Besar": "SP29",
    "SP20: Muhibbah": "SP29",
    "SP21: Alam Sutera": "SP29",
    "SP15: Bandar Tasik Selatan": "KB04_SHUTTLE",
}
VENUE_STATION = "SP17: Bukit Jalil"

REAL_EVENTS: list[dict[str, Any]] = [
    {
        "key": "coldplay-kl-2023",
        "run_id": "cccccccc-cccc-4ccc-8ccc-333333333333",
        "title": "Coldplay, Music of the Spheres, 22 Nov 2023",
        "date": "2023-11-22",
        "attendance": 81812,
        "attendance_note": "81,812 tickets sold; news reported over 75,000 in the stadium",
        "start_time": "21:00",
        "end_time": "23:00",
        "end_note": "Show started at 9pm and ran about two hours; Rapid KL ran trains until 1am",
        "weather": "light_rain",
        "weather_note": "Rain through the evening, about 0.8 mm an hour at the exit (Open-Meteo archive)",
        "sources": [
            {"label": "The Star: over 75,000 fans", "url": "https://www.thestar.com.my/lifestyle/entertainment/2023/11/23/coldplay-thrills-over-75000-fans-at-kl-concert-chris-martin-recites-pantun-in-bahasa-malaysia"},
            {"label": "theSun: 81,812 tickets sold", "url": "https://thesun.my/style-life/going-viral/coldplay-s-concert-at-bukit-jalil-stadium-grossed-rm519-million-from-81812-tickets-sold-in-one-night-their-most-attended-concert-ever-PE12077822"},
            {"label": "Live Nation event guide: 9pm start", "url": "https://www.livenation.my/coldplay-kl-eventguide"},
        ],
    },
    {
        "key": "blackpink-kl-2023",
        "run_id": "dddddddd-dddd-4ddd-8ddd-444444444444",
        "title": "Blackpink, Born Pink, 4 Mar 2023",
        "date": "2023-03-04",
        "attendance": 60000,
        "attendance_note": "About 60,000 according to news reports; no official count was published",
        "start_time": "20:25",
        "end_time": "22:15",
        "end_note": "Show ran from about 8.25pm to 10.15pm",
        "weather": "clear",
        "weather_note": "Dry evening, about 25°C (Open-Meteo archive)",
        "sources": [
            {"label": "The Star: an estimated 60,000 people", "url": "https://www.thestar.com.my/lifestyle/entertainment/2023/03/06/hannah-yeoh-attends-blackpink039s-bukit-jalil-concert-praises-fans-for-orderly-behaviour"},
            {"label": "Malay Mail: fans arrive at Bukit Jalil", "url": "https://www.malaymail.com/news/showbiz/2023/03/04/blinks-are-all-systems-go-for-a-fabulous-blackpink-concert-some-arriving-as-early-as-7am-at-bukit-jalil/57946"},
        ],
    },
]

# How the people who did not take the train left. Not in any open dataset, so this is an assumption,
# stated on the page: mostly their own cars and drop-offs, then Grab, OKU vans and the feeder bus.
ROAD_SPLIT_ASSUMPTION = {"CAR_PARKS": 0.78, "BJ_GRAB_TPM": 0.14, "BJ_BUS_PUBLIC": 0.05, "BJ_VAN_OKU": 0.03}

CAR_PARKS_NODE = {
    "code": "CAR_PARKS",
    "name": "Stadium car parks and drop-off",
    "mode": "private_car",
    "ring_zone": "inner",
    # South-west parking area of the sports complex
    "lat": 3.0521,
    "lng": 101.6887,
    "max_queue_capacity": 20000,
    # About 8 exit lanes x 700 cars an hour x 2.5 people a car
    "base_clearance_per_min": 230,
    "traffic_sensitivity": 0.5,
    "is_scalable": False,
    "walking_minutes_from_center": 6,
    "corridor_tags": ["ehailing_local"],
}


def _ridership(year: int) -> pd.DataFrame:
    path: Path = settings.data_dir / "raw" / f"rapidrail_{year}_daily.parquet"
    if not path.exists():
        import httpx

        path.parent.mkdir(parents=True, exist_ok=True)
        with httpx.Client(timeout=120.0, follow_redirects=True) as client:
            resp = client.get(RAPIDRAIL_URL.format(year=year))
            resp.raise_for_status()
            path.write_bytes(resp.content)
    return pd.read_parquet(path)


def measure_night(date: str) -> dict[str, Any]:
    """Extra trips leaving each nearby station on the night, against the median of the surrounding four weeks.
    Trips ending at Bukit Jalil itself are people arriving for the show, so they are left out."""
    day = pd.Timestamp(date)
    d = _ridership(day.year)
    stations = list(STATION_TO_NODE)
    exits = d[
        d.origin.isin(stations)
        & ~d.destination.str.startswith("A0")
        & (d.destination != VENUE_STATION)
    ]
    per_day = exits.groupby(["date", "origin"]).ridership.sum().unstack().fillna(0)
    normal = per_day.rolling(28, center=True, min_periods=7).median()
    on_night = per_day.loc[day]
    usual = normal.loc[day]
    extra = (on_night - usual).clip(lower=0).round()
    rows = [
        {
            "station": s.split(": ")[1],
            "code": s.split(": ")[0],
            "node": STATION_TO_NODE[s],
            "trips_on_night": int(on_night.get(s, 0)),
            "trips_normal_day": int(usual.get(s, 0)),
            "extra_trips": int(extra.get(s, 0)),
        }
        for s in stations
    ]
    rows.sort(key=lambda r: -r["extra_trips"])
    return {
        "date": date,
        "weekday": day.day_name(),
        "rail_exits": int(sum(r["extra_trips"] for r in rows)),
        "stations": rows,
        "dataset": RAPIDRAIL_URL.format(year=day.year),
    }


def build_real_event(event: dict[str, Any], base_venue: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The venue for this night (with a car park node) and the real-night check stored with the run."""
    night = measure_night(event["date"])
    rail_share = min(0.95, night["rail_exits"] / max(1, event["attendance"]))
    rail_by_node: dict[str, float] = {}
    for r in night["stations"]:
        rail_by_node[r["node"]] = rail_by_node.get(r["node"], 0.0) + r["extra_trips"]
    rail_total = sum(rail_by_node.values()) or 1.0

    observed = {k: rail_share * v / rail_total for k, v in rail_by_node.items() if v > 0}
    road_share = 1.0 - rail_share
    for code, frac in ROAD_SPLIT_ASSUMPTION.items():
        observed[code] = observed.get(code, 0.0) + road_share * frac

    venue = {
        **base_venue,
        "nodes": [*base_venue.get("nodes", []), CAR_PARKS_NODE],
        "observed_baseline_splits": {k: round(v, 4) for k, v in observed.items()},
        # A plan can move train users between stations, but it can't make drivers take the train
        "fixed_splits": {"CAR_PARKS": round(road_share * ROAD_SPLIT_ASSUMPTION["CAR_PARKS"], 4)},
    }
    check = {
        **night,
        "event": event["title"],
        "attendance": event["attendance"],
        "attendance_note": event["attendance_note"],
        "end_note": event["end_note"],
        "weather_note": event["weather_note"],
        "rail_share": round(rail_share, 3),
        # What the model assumed before it was checked against this night
        "model_rail_share_uncalibrated": round(
            sum(v for k, v in default_selfish_splits(base_venue).items()
                if any(n["code"] == k and n["mode"] in ("lrt_mrt", "monorail", "ktm_brt") for n in base_venue.get("nodes", []))),
            3,
        ),
        "road_split_assumption": ROAD_SPLIT_ASSUMPTION,
        "sources": event["sources"],
    }
    return venue, check
