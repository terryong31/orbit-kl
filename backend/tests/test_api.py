from __future__ import annotations

import json
import time

from fastapi.testclient import TestClient

from app.main import app
from app.ml.predictor import get_predictor
from app.schemas.intake import EventIntake

client = TestClient(app)


def test_health_and_venues():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    for slug in ("klcc-park", "bukit-jalil"):
        vr = client.get(f"/api/venues/{slug}")
        assert vr.status_code == 200
        data = vr.json()
        assert data["slug"] == slug
        assert len(data["nodes"]) == 8
        assert len(data["exit_gates"]) == 4


def test_ml_predictor_latency():
    pred = get_predictor()
    intake = EventIntake(venue_id="klcc-park", crowd_size=50000)
    # Warm call
    _ = pred.predict(intake)
    t0 = time.perf_counter()
    params = pred.predict(intake)
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert elapsed_ms < 25.0
    assert "KJ10" in params.background_load_by_node
    assert 0.5 < params.effective_walk_speed_mps < 1.5


def test_optimize_refine_publish_and_attendee_flow():
    t0 = time.perf_counter()
    payload = {
        "venue_id": "klcc-park",
        "crowd_size": 45000,
        "event_type": "countdown",
        "event_end_time": "00:00",
        "weather": "clear",
    }
    complete_event = None
    with client.stream("POST", "/api/runs/optimize/stream", json=payload) as resp:
        assert resp.status_code == 200
        for line in resp.iter_lines():
            if line.startswith("data: "):
                data = json.loads(line[6:])
                if data.get("type") == "complete":
                    complete_event = data

    elapsed = time.perf_counter() - t0
    assert elapsed < 25.0, f"Optimization exceeded 25s SLA: {elapsed:.2f}s"
    assert complete_event is not None
    run = complete_event["run"]
    run_id = run["id"]
    assert run["optimized_metrics"]["engine"] == "libsumo"
    assert run["optimized_metrics"]["avg_wait_mins"] < run["baseline_metrics"]["avg_wait_mins"]
    assert len(run["optimized_playback"]["frames"]) > 10
    assert len(run["framework_report"]["contingency_matrix"]) == 3

    # Test Refine SSE stream
    refined_event = None
    with client.stream(
        "POST",
        f"/api/runs/{run_id}/refine/stream",
        json={"prompt": "Add 8 more shuttle buses and make Conlay MRT corridor one-way"},
    ) as r_resp:
        assert r_resp.status_code == 200
        for line in r_resp.iter_lines():
            if line.startswith("data: "):
                d = json.loads(line[6:])
                if d.get("type") == "complete":
                    refined_event = d
    assert refined_event is not None
    assert refined_event["run"]["optimized_metrics"]["shuttle_buses_deployed"] >= 8

    # Test Publish
    pub = client.post(f"/api/runs/{run_id}/publish")
    assert pub.status_code == 200
    assert pub.json()["is_published"] is True
    assert pub.json()["qr_url"] == f"/go/{run_id}"

    # Test Government Guideline PDF export
    pdf_resp = client.get(f"/api/runs/{run_id}/guideline.pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"].startswith("application/pdf")
    assert pdf_resp.content.startswith(b"%PDF")
    assert len(pdf_resp.content) > 5000

    # Test 20 proportional attendee assignments + OKU routing
    assigned_codes = []
    for _ in range(20):
        ar = client.post(
            f"/api/attendee/{run_id}/assign",
            json={"destination_corridor": "pj_subang_kj", "needs_accessibility": False},
        )
        assert ar.status_code == 200
        card = ar.json()
        assert card["time_saved_mins"] > 0
        assigned_codes.append(card["recommended_node_code"])

    # Load-balancing should distribute across at least 2 nodes rather than 100% on one
    assert len(set(assigned_codes)) >= 2

    oku = client.post(
        f"/api/attendee/{run_id}/assign",
        json={"destination_corridor": "kl_sentral_hub", "needs_accessibility": True},
    )
    assert oku.status_code == 200
    assert oku.json()["recommended_node_code"] == "VAN_C"


def test_dynamic_place_search_and_voucher_optimization():
    sr = client.get("/api/places/search", params={"q": "TRX"})
    assert sr.status_code == 200
    places = sr.json()
    assert len(places) >= 1
    trx = places[0]

    pr = client.get(
        "/api/places/preview",
        params={"lat": trx["lat"], "lng": trx["lng"], "name": trx["name"]},
    )
    assert pr.status_code == 200
    prev = pr.json()
    assert prev["rail_count"] >= 2

    dyn_payload = {
        "venue_id": "dynamic-trx",
        "venue_name": trx["name"],
        "venue_lat": trx["lat"],
        "venue_lng": trx["lng"],
        "crowd_size": 40000,
        "event_type": "concert",
        "event_end_time": "23:00",
        "weather": "clear",
        "incentive_enabled": True,
        "voucher_budget_rm": 5,
        "partner_brands": ["ZUS Coffee", "Starbucks"],
    }
    complete_event = None
    with client.stream("POST", "/api/runs/optimize/stream", json=dyn_payload) as resp:
        assert resp.status_code == 200
        for line in resp.iter_lines():
            if line.startswith("data: "):
                d = json.loads(line[6:])
                if d.get("type") == "complete":
                    complete_event = d
    assert complete_event is not None
    run = complete_event["run"]
    assert run["optimized_metrics"]["engine"] == "libsumo"
    inc = run["framework_report"]["incentive_program"]
    assert inc["enabled"] is True
    assert inc["compliance_boosted_pct"] > inc["compliance_base_pct"]
    assert any(t["amount_rm"] > 0 for t in inc["tiers"])

    ar = client.post(
        f"/api/attendee/{run['id']}/assign",
        json={"destination_corridor": "kepong_putrajaya_py", "needs_accessibility": False},
    )
    assert ar.status_code == 200
    card = ar.json()
    assert card["voucher_reward"] is not None
    assert card["voucher_reward"]["amount_rm"] >= 2


def test_intake_document_extract_draft():
    sb = client.get("/api/intake/sample-brief")
    assert sb.status_code == 200
    sample = sb.json()
    assert "Merdeka 118" in sample["text"]

    resp = client.post(
        "/api/intake/extract",
        files={"file": (sample["filename"], sample["text"].encode("utf-8"), "text/plain")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["source_filename"] == sample["filename"]
    assert data["intake"]["crowd_size"] == 55000
    assert data["intake"]["weather"] == "light_rain"
    assert data["intake"]["event_end_time"] == "23:45"
    assert "Merdeka 118" in data["intake"]["venue_name"]
    assert len(data["preview_venue"]["nodes"]) >= 4
    assert len(data["highlights"]) >= 4

    notes_resp = client.post(
        "/api/intake/extract",
        data={"notes": "Sunway Pyramid street festival at 22:30 for 30,000 pax with RM 8 Tealive vouchers"},
    )
    assert notes_resp.status_code == 200
    nd = notes_resp.json()
    assert nd["intake"]["crowd_size"] == 30000
    assert nd["intake"]["event_type"] == "festival"
    assert nd["intake"]["voucher_budget_rm"] == 8.0
