from __future__ import annotations

import io
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pypdf import PdfReader

from app.agent.llm import invoke_structured_gemini
from app.security import client_key, extract_limiter
from app.api.places import FEATURED_PLACES, search_places
from app.schemas.intake import (
    DraftExtractionResponse,
    EventIntake,
    ExtractedFieldHighlight,
)
from app.sim.dynamic_venue import build_or_resolve_venue

router = APIRouter(prefix="/api/intake", tags=["intake"])

SAMPLE_BRIEF_FILENAME = "merdeka-118-night-concert-brief.txt"
SAMPLE_BRIEF_TEXT = """Event Operations Brief — Merdeka 118 New Year Prelude Concert
Venue: Merdeka 118 Precinct, Kuala Lumpur
Date & Dispersal Time: Saturday, 23:45 (doors open 18:00, encore ends 23:45)
Expected Crowd Size: 55,000 attendees (65% youth, 25% families, 10% elderly/OKU)
Weather Forecast: Light rain expected around 23:00–00:30

Transit & Dispersal Requirements:
- Primary gates discharge toward Plaza Rakyat LRT and Merdeka MRT, which typically bottlenecks.
- Road closure notice: Jalan Hang Jebat northbound closed for VIP & emergency staging.
- Offer RM 5 e-voucher rewards with ZUS Coffee, FamilyMart, and Touch 'n Go to encourage a 10–14 minute walk toward Pasar Seni MRT/LRT and Hang Tuah Monorail relief corridors.
"""

VENUE_KEYWORDS: list[tuple[list[str], dict[str, Any]]] = [
    (["trx", "exchange trx"], FEATURED_PLACES[0]),
    (["merdeka 118", "stadium merdeka", "warisan merdeka"], FEATURED_PLACES[1]),
    (["klcc", "petronas", "twin towers", "suria"], FEATURED_PLACES[2]),
    (["bukit jalil", "axiata", "stadium nasional"], FEATURED_PLACES[3]),
    (["sunway pyramid", "bandar sunway", "sunway lagoon"], FEATURED_PLACES[4]),
    (["pavilion", "bukit bintang"], FEATURED_PLACES[5]),
    (["dataran merdeka", "independence square"], FEATURED_PLACES[6]),
    (["mitec", "dutamas"], FEATURED_PLACES[7]),
]

PARTNER_CANDIDATES = ["ZUS Coffee", "Starbucks", "FamilyMart", "Tealive", "Touch 'n Go"]


def _extract_text_from_upload(filename: str, raw_bytes: bytes) -> tuple[str, str]:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages[:40]]
        return "\n".join(pages).strip(), "pdf"
    if lower.endswith(".docx"):
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            # Guard against zip bombs: refuse an oversized uncompressed document part
            if zf.getinfo("word/document.xml").file_size > 20 * 1024 * 1024:
                raise ValueError("document too large")
            xml_bytes = zf.read("word/document.xml")
        if b"<!DOCTYPE" in xml_bytes[:4096] or b"<!ENTITY" in xml_bytes:
            raise ValueError("unsupported document structure")
        root = ET.fromstring(xml_bytes)
        text = " ".join(elem.text for elem in root.iter() if elem.text and elem.text.strip())
        return text.strip(), "docx"
    if lower.endswith((".png", ".jpg", ".jpeg", ".webp")):
        return "", "image"
    return raw_bytes.decode("utf-8", errors="replace").strip(), "text"


def _parse_time_to_24h(text: str) -> tuple[str, bool]:
    # Check patterns like "23:45", "exit 11:30 pm", "ends 00:15", "midnight"
    m_24 = re.search(
        r"(?:end(?:s|ing)?|exit|dispersal|egress|curfew|close(?:s)?|until|at)?[^\n]{0,24}\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?:\s*(am|pm))?",
        text,
        flags=re.IGNORECASE,
    )
    if m_24:
        hour = int(m_24.group(1))
        minute = int(m_24.group(2))
        ampm = (m_24.group(3) or "").lower()
        if ampm == "pm" and hour < 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0
        return f"{hour:02d}:{minute:02d}", True
    if "midnight" in text.lower():
        return "00:00", True
    return "23:30", False


def _deterministic_extract(combined_text: str, filename: str) -> tuple[EventIntake, list[ExtractedFieldHighlight], list[str]]:
    lower = f"{filename}\n{combined_text}".lower()
    highlights: list[ExtractedFieldHighlight] = []
    assumptions: list[str] = []

    # 1. Venue lookup
    chosen_place = FEATURED_PLACES[0]
    venue_source: str = "default"
    for keywords, place in VENUE_KEYWORDS:
        if any(k in lower for k in keywords):
            chosen_place = place
            venue_source = "extracted"
            break

    if venue_source == "default":
        loc_match = re.search(
            r"(?:venue|location|place|site|stadium|arena|at)\s*[:\-]\s*([^\n,;]{3,65})",
            combined_text,
            flags=re.IGNORECASE,
        )
        if loc_match:
            candidate_q = loc_match.group(1).strip()
            found = search_places(candidate_q)
            if found:
                chosen_place = found[0]
                venue_source = "extracted"

    if venue_source == "default":
        assumptions.append("No Malaysian venue name matched cleanly — defaulted to The Exchange TRX (editable below).")

    highlights.append(ExtractedFieldHighlight(field="Event Location", value=chosen_place["name"], source=venue_source))

    # 2. Crowd size
    crowd_size = 45000
    crowd_source = "default"
    m_pax = re.search(
        r"(?:crowd|attendance|attendees|capacity|pax|guests|audience)?[^\n]{0,18}\b(\d{1,3}(?:[,\s]\d{3})+|\d{2,3}\s?k)\b",
        lower,
    )
    if m_pax:
        raw_num = m_pax.group(1).replace(",", "").replace(" ", "").lower()
        parsed = int(raw_num[:-1]) * 1000 if raw_num.endswith("k") else int(raw_num)
        if 1000 <= parsed <= 150000:
            crowd_size = parsed
            crowd_source = "extracted"
    if crowd_source == "default":
        assumptions.append("Attendance figure not specified — assumed 45,000 attendees.")
    highlights.append(ExtractedFieldHighlight(field="Expected Crowd", value=f"{crowd_size:,} pax", source=crowd_source))

    # 3. Event type
    event_type = "concert"
    type_source = "inferred"
    if any(k in lower for k in ["countdown", "new year", "nye", "merdeka eve", "fireworks"]):
        event_type = "countdown"
        type_source = "extracted"
    elif any(k in lower for k in ["rally", "parade", "ceremony", "perhimpunan", "stadium match", "football"]):
        event_type = "rally"
        type_source = "extracted"
    elif any(k in lower for k in ["festival", "carnival", "bazaar", "expo", "marathon"]):
        event_type = "festival"
        type_source = "extracted"
    elif any(k in lower for k in ["concert", "tour", "live show", "music"]):
        event_type = "concert"
        type_source = "extracted"
    highlights.append(ExtractedFieldHighlight(field="Event Type", value=event_type.title(), source=type_source))

    # 4. Exit time
    exit_time, found_time = _parse_time_to_24h(combined_text)
    if not found_time:
        assumptions.append("No dispersal time detected — defaulted to 23:30 exit wave.")
    highlights.append(
        ExtractedFieldHighlight(field="Exit Wave Time", value=exit_time, source="extracted" if found_time else "default")
    )

    # 5. Weather
    weather = "clear"
    weather_source = "default"
    if any(k in lower for k in ["thunderstorm", "heavy rain", "storm", "ribat", "hujan lebat"]):
        weather = "heavy_rain"
        weather_source = "extracted"
    elif any(k in lower for k in ["light rain", "drizzle", "rainy", "rain expected", "showers", "hujan"]):
        weather = "light_rain"
        weather_source = "extracted"
    elif any(k in lower for k in ["heatwave", "extreme heat", "hot weather", "humid"]):
        weather = "extreme_heat"
        weather_source = "extracted"
    elif "clear" in lower or "dry" in lower:
        weather = "clear"
        weather_source = "extracted"
    if weather_source == "default":
        assumptions.append("Weather forecast omitted — defaulted to Clear conditions.")
    highlights.append(
        ExtractedFieldHighlight(field="Weather", value=weather.replace("_", " ").title(), source=weather_source)
    )

    # 6. Voucher / Merchant Incentives
    incentive_enabled = not any(k in lower for k in ["no voucher", "without voucher", "disable voucher"])
    voucher_budget_rm = 5.0
    m_rm = re.search(r"rm\s*(\d{1,2})", lower)
    if m_rm:
        val = int(m_rm.group(1))
        if 1 <= val <= 50:
            voucher_budget_rm = float(val)
    matched_brands = [b for b in PARTNER_CANDIDATES if b.lower().replace("'n ", "") in lower or b.lower() in lower]
    brands = matched_brands if matched_brands else ["ZUS Coffee", "Starbucks", "FamilyMart", "Tealive"]
    highlights.append(
        ExtractedFieldHighlight(
            field="Voucher Perks",
            value=f"Up to RM {int(voucher_budget_rm)} ({', '.join(brands[:3])})" if incentive_enabled else "Disabled",
            source="extracted" if (m_rm or matched_brands) else "default",
        )
    )

    # 7. Operational constraints / notes
    constraint_lines = [
        line.strip(" -*\t")
        for line in combined_text.splitlines()
        if any(k in line.lower() for k in ["closure", "close", "shuttle", "bus", "one-way", "bottleneck", "gate", "oku"])
    ]
    custom_prompt = "; ".join(constraint_lines[:3])[:450] if constraint_lines else None

    intake = EventIntake(
        venue_id=chosen_place["name"].lower().replace(",", "").replace(" ", "-")[:40],
        venue_name=chosen_place["name"],
        venue_lat=float(chosen_place["lat"]),
        venue_lng=float(chosen_place["lng"]),
        crowd_size=crowd_size,
        event_type=event_type,  # type: ignore[arg-type]
        event_end_time=exit_time,
        weather=weather,  # type: ignore[arg-type]
        origin_corridors={
            "pj_subang_kj": 0.40,
            "kepong_putrajaya_py": 0.30,
            "kl_sentral_hub": 0.20,
            "ehailing_local": 0.10,
        },
        incentive_enabled=incentive_enabled,
        voucher_budget_rm=voucher_budget_rm,
        partner_brands=brands,
        custom_prompt=custom_prompt,
    )
    return intake, highlights, assumptions


@router.get("/sample-brief")
def get_sample_brief():
    return {
        "filename": SAMPLE_BRIEF_FILENAME,
        "text": SAMPLE_BRIEF_TEXT.strip(),
    }


def _infer_mime(filename: str, content_type: str | None) -> str | None:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        return "application/pdf"
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    if lower.endswith(".webp"):
        return "image/webp"
    if content_type and (content_type.startswith("image/") or content_type == "application/pdf"):
        return content_type
    return None


def _resolve_venue_by_name(venue_name: str) -> dict[str, Any] | None:
    low = venue_name.lower()
    for keywords, place in VENUE_KEYWORDS:
        if any(k in low for k in keywords):
            return place
    found = search_places(venue_name)
    return found[0] if found else None


@router.post("/extract", response_model=DraftExtractionResponse)
async def extract_event_draft(
    request: Request,
    file: UploadFile | None = File(default=None),
    notes: str | None = Form(default=None, max_length=20000),
):
    extract_limiter.check(client_key(request))
    filename = ((file.filename or "event-notes.txt") if file is not None else "event-notes.txt")[:200]
    doc_text = ""
    doc_kind = "text"
    raw_bytes = b""
    content_type = file.content_type if file is not None else None

    if file is not None:
        raw_bytes = await file.read()
        if len(raw_bytes) > 10 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="File exceeds 10 MB limit.")
        if raw_bytes:
            try:
                doc_text, doc_kind = _extract_text_from_upload(filename, raw_bytes)
            except Exception as exc:
                raise HTTPException(status_code=400, detail="Could not read the uploaded file. Try a PDF, DOCX, image or plain text file.") from exc

    combined_text = "\n\n".join(p.strip() for p in [doc_text, notes or ""] if p and p.strip())
    if not combined_text and not raw_bytes:
        raise HTTPException(status_code=400, detail="Please upload an event brief or paste event details.")

    intake, highlights, assumptions = _deterministic_extract(combined_text, filename)
    extraction_method = f"{doc_kind}-parser"
    inferred_mime = _infer_mime(filename, content_type)
    use_binary_attachment = bool(
        raw_bytes and inferred_mime and (doc_kind == "image" or (doc_kind == "pdf" and len(doc_text) < 200))
    )

    # Invoke Gemini when document has prose OR binary PDF/image attachment
    ai_summary: str | None = None
    if len(combined_text) >= 20 or use_binary_attachment:
        parsed, model_used = invoke_structured_gemini(
            "fast",
            (
                "Extract structured Malaysian event dispersal parameters as strict JSON with optional keys: "
                "venue_name (string — Malaysian venue/stadium/landmark name), crowd_size (int), "
                "event_type (concert|countdown|rally|festival), event_end_time (HH:MM 24h), "
                "weather (clear|light_rain|heavy_rain|extreme_heat), voucher_budget_rm (float), "
                "partner_brands (array of merchant strings), custom_prompt (string), "
                "summary (short 1-sentence summary)."
            ),
            (
                f"Filename: {filename}\n\nDocument text:\n{combined_text[:3500]}"
                if combined_text
                else f"Filename: {filename}\n\nExtract the Malaysian event details from the attached flyer/document."
            ),
            attachment_bytes=raw_bytes if use_binary_attachment else None,
            attachment_mime=inferred_mime if use_binary_attachment else None,
        )
        if isinstance(parsed, dict):
            extraction_method = f"{doc_kind}+{model_used}"
            resolved_venue_from_ai = False
            if isinstance(parsed.get("venue_name"), str) and parsed["venue_name"].strip():
                matched = _resolve_venue_by_name(parsed["venue_name"].strip())
                if matched:
                    intake.venue_id = matched["name"].lower().replace(",", "").replace(" ", "-")[:40]
                    intake.venue_name = matched["name"]
                    intake.venue_lat = float(matched["lat"])
                    intake.venue_lng = float(matched["lng"])
                    resolved_venue_from_ai = True
            if isinstance(parsed.get("crowd_size"), (int, float)) and 1000 <= int(parsed["crowd_size"]) <= 150000:
                intake.crowd_size = int(parsed["crowd_size"])
            if parsed.get("event_type") in ("concert", "countdown", "rally", "festival"):
                intake.event_type = parsed["event_type"]
            if isinstance(parsed.get("event_end_time"), str) and re.match(r"^\d{2}:\d{2}$", parsed["event_end_time"]):
                intake.event_end_time = parsed["event_end_time"]
            if parsed.get("weather") in ("clear", "light_rain", "heavy_rain", "extreme_heat"):
                intake.weather = parsed["weather"]
            if isinstance(parsed.get("voucher_budget_rm"), (int, float)) and 0 <= float(parsed["voucher_budget_rm"]) <= 50:
                val = float(parsed["voucher_budget_rm"])
                if val > 0:
                    intake.voucher_budget_rm = val
            if isinstance(parsed.get("partner_brands"), list):
                cleaned_brands = [str(b).strip() for b in parsed["partner_brands"] if str(b).strip()]
                if cleaned_brands:
                    intake.partner_brands = cleaned_brands[:5]
            if isinstance(parsed.get("custom_prompt"), str) and parsed["custom_prompt"].strip():
                intake.custom_prompt = parsed["custom_prompt"].strip()[:450]
            if isinstance(parsed.get("summary"), str) and parsed["summary"].strip():
                ai_summary = parsed["summary"].strip()

            # Sync highlights and clean resolved assumptions after AI extraction
            highlights = [
                ExtractedFieldHighlight(field="Event Location", value=intake.venue_name or "Custom Event Venue", source="extracted"),
                ExtractedFieldHighlight(field="Expected Crowd", value=f"{intake.crowd_size:,} pax", source="extracted"),
                ExtractedFieldHighlight(field="Event Type", value=intake.event_type.title(), source="extracted"),
                ExtractedFieldHighlight(field="Exit Wave Time", value=intake.event_end_time, source="extracted"),
                ExtractedFieldHighlight(field="Weather", value=intake.weather.replace("_", " ").title(), source="extracted"),
                ExtractedFieldHighlight(
                    field="Voucher Perks",
                    value=f"Up to RM {int(intake.voucher_budget_rm)} ({', '.join(intake.partner_brands[:3])})"
                    if intake.incentive_enabled
                    else "Disabled",
                    source="extracted",
                ),
            ]
            if resolved_venue_from_ai:
                assumptions = [a for a in assumptions if "defaulted to The Exchange TRX" not in a]
            assumptions = [] if len(assumptions) == 0 or parsed.get("summary") else assumptions

    preview_venue = build_or_resolve_venue(
        name=intake.venue_name or "Custom Event Venue",
        lat=float(intake.venue_lat or 3.1425),
        lng=float(intake.venue_lng or 101.7181),
        fetch_osrm=False,
    )

    rail_count = sum(1 for n in preview_venue["nodes"] if n["mode"] in ("lrt_mrt", "monorail", "ktm_brt"))
    summary = (
        ai_summary
        if ai_summary
        else (
            f"Prepared draft for {intake.venue_name} ({intake.crowd_size:,} pax, {intake.event_type}, "
            f"exit {intake.event_end_time}) with {rail_count} nearby GTFS stations detected."
        )
    )

    if doc_kind == "image" and not ai_summary and not (notes or "").strip():
        assumptions.insert(0, "Image uploaded — venue/parameters inferred from filename; please confirm details below.")

    return DraftExtractionResponse(
        source_filename=filename,
        extraction_method=extraction_method,
        extraction_summary=summary,
        intake=intake,
        highlights=highlights,
        assumptions=assumptions,
        preview_venue=preview_venue,
    )
