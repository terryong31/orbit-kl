"""
Exit plan PDF for venue command, PDRM, RapidKL and DBKL.

Mirrors the strategy page: outcome, run sheet, gate orders, staff posts, stations,
contingencies and announcements. Every number comes from the run record, so the
PDF and the page always agree.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fpdf import FPDF
from fpdf.fonts import FontFace

from app.schemas.report import SimulationRunRecord

SANS = ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf")
UNICODE_FALLBACK = ["/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf"]

INK = (24, 24, 27)
TEXT_2 = (82, 82, 91)
MUTED = (113, 113, 122)
HAIRLINE = (228, 228, 231)
SURFACE = (244, 244, 245)
RED = (185, 28, 28)

MODE_LABEL = {
    "lrt_mrt": "LRT / MRT",
    "monorail": "Monorail",
    "ktm_brt": "KTM / BRT",
    "shuttle_bus": "Shuttle bus",
    "public_bus": "Feeder bus",
    "ondemand_van": "OKU / family van",
    "ehailing": "Grab pickup",
}


# ---------- small helpers shared with the page logic ----------

def _short(name: str) -> str:
    return re.sub(r"\s*\([^)]*\)\s*$", "", name or "").strip()


def _short_gate(name: str) -> str:
    return (name or "").split("—")[0].split(" - ")[0].strip() or name


def _clock(end_time: str, offset: float) -> str:
    m = re.match(r"^(\d{1,2}):(\d{2})", end_time or "")
    if not m:
        return ""
    total = (int(m.group(1)) * 60 + int(m.group(2)) + round(offset)) % 1440
    return f"{total // 60:02d}:{total % 60:02d}"


def _offset(offset: float) -> str:
    o = round(offset)
    return "T+0" if o == 0 else (f"T+{o}" if o > 0 else f"T-{abs(o)}")


def _wait(mins: float) -> str:
    if mins >= 180:
        return "3 h+"
    if mins >= 60:
        h, m = int(mins // 60), round(mins % 60)
        return f"{h} h {m} min" if m else f"{h} h"
    return f"{max(1, round(mins))} min"


def _humanize(text: str, names: dict[str, str]) -> str:
    out = text or ""
    for code in sorted(names, key=len, reverse=True):
        esc = re.escape(code)
        out = re.sub(rf"\s*\({esc}\)", "", out)
        out = re.sub(rf"(?<![A-Za-z0-9_]){esc}(?![A-Za-z0-9_])", names[code], out)
    return out


def _peak(playback: Any, code: str) -> dict[str, Any]:
    p = {"queue": 0, "queue_at": 0, "wait": 0.0, "limited_at": None, "closed": False}
    for f in playback.frames:
        n = next((x for x in f.nodes if x.code == code), None)
        if not n:
            continue
        if n.queue_count > p["queue"]:
            p["queue"], p["queue_at"] = n.queue_count, f.minute
        p["wait"] = max(p["wait"], n.wait_mins)
        if n.status == "closed":
            p["closed"] = True
        if n.status == "controlled" and p["limited_at"] is None:
            p["limited_at"] = f.minute
    return p


def _stations(run: SimulationRunRecord, venue: dict[str, Any]) -> list[dict[str, Any]]:
    run_nodes = run.framework_report.network_nodes or venue.get("nodes", [])
    vnodes = {n["code"]: n for n in run_nodes}
    frame0 = run.optimized_playback.frames[0] if run.optimized_playback.frames else None
    codes = [n.code for n in frame0.nodes] if frame0 else list(vnodes)
    plan: dict[str, dict[str, Any]] = {}
    for row in run.framework_report.executive_plan:
        e = plan.setdefault(row.target_node_code, {"pct": 0.0, "gate": _short_gate(row.gate_name)})
        e["pct"] += row.split_pct
    crowd = run.event_intake.crowd_size
    out = []
    for code in codes:
        vn = vnodes.get(code, {})
        pct = plan.get(code, {}).get("pct", round(run.optimized_metrics.node_splits.get(code, 0) * 100, 1))
        out.append(
            {
                "code": code,
                "name": _short(vn.get("name", code)),
                "mode": MODE_LABEL.get(vn.get("mode", ""), "Transit"),
                "walk": vn.get("walking_minutes_from_center", 10),
                "ride": (f", then {vn['ride_mins']} min ride to {_short(vn['ride_to_name'])}" if vn.get("ride_to_name") else ""),
                "capacity": vn.get("max_queue_capacity", 1000),
                "gate": plan.get(code, {}).get("gate", ""),
                "pct": pct,
                "people": round(crowd * pct / 100),
                "default_pct": round(run.baseline_metrics.node_splits.get(code, 0) * 100),
                "plan": _peak(run.optimized_playback, code),
                "none": _peak(run.baseline_playback, code),
            }
        )
    out.sort(key=lambda s: (s["walk"], s["code"]))
    for i, s in enumerate(out):
        s["num"] = i + 1
    return out


def _posts(run: SimulationRunRecord) -> list[dict[str, Any]]:
    posts = []
    for p in run.optimized_playback.marshals:
        kind = "pdrm" if p.role == "pdrm" else "barricade" if p.role == "barricade" else (
            "station" if p.id.startswith("marshal_station_") else "gate"
        )
        posts.append(
            {
                "kind": kind,
                "label": p.location_name or p.id.replace("_", " ").title(),
                "headcount": p.headcount,
                "unit": "officers" if p.role == "pdrm" else "crew" if p.role == "barricade" else "marshals",
                "instruction": p.instruction,
                "start": p.start_offset_mins,
            }
        )
    staging = next((s for s in run.framework_report.staffing_checklist if s.role == "shuttle_staging"), None)
    if staging:
        o = run.optimized_metrics
        posts.append(
            {
                "kind": "staging",
                "label": _short(staging.location_name),
                "headcount": o.shuttle_buses_deployed,
                "unit": "buses",
                "instruction": f"Park {o.shuttle_buses_deployed} shuttle buses and {o.vans_deployed} OKU / family vans at {_short(staging.location_name)}, outside the road closure.",
                "start": -45,
            }
        )
    return posts


def _run_sheet(run: SimulationRunRecord, stations: list[dict[str, Any]], posts: list[dict[str, Any]]) -> list[tuple[float, str, str]]:
    items: list[tuple[float, str, str]] = []
    for p in posts:
        if p["kind"] == "staging":
            items.append((p["start"], "Transport", p["instruction"]))
        elif p["kind"] == "pdrm":
            items.append((p["start"], f"PDRM, {p['headcount']} officers", p["instruction"]))
        elif p["kind"] == "barricade":
            items.append((p["start"], f"Barricade crew, {p['headcount']}", p["instruction"]))
    gates = [p for p in posts if p["kind"] == "gate"]
    if gates:
        items.append((-15, f"Gate marshals, {sum(p['headcount'] for p in gates)}", f"Take positions at {', '.join(p['label'] for p in gates)} with direction signs up."))
    if run.framework_report.signage_and_pa_kit:
        items.append((-5, "Venue screens", "Show the exit directions on the big screens before the event ends."))
    for p in gates:
        items.append((0, p["label"], p["instruction"]))
    st_posts = [p for p in posts if p["kind"] == "station"]
    if st_posts:
        names = ", ".join(p["label"].removesuffix(" entrance") for p in st_posts)
        items.append((0, f"Station marshals, {sum(p['headcount'] for p in st_posts)}", f"Start queue control at {names}."))
    inc = run.framework_report.incentive_program
    if inc and inc.enabled:
        paid = [t.node_name for t in inc.tiers if t.amount_rm > 0]
        if paid:
            items.append((2, "Attendee app", f"Push the RM {inc.max_voucher_rm} voucher for walking to {', '.join(_short(n) for n in paid)}."))
    frames = run.optimized_playback.frames
    if frames:
        peak = max(frames, key=lambda f: f.queued_total)
        worst = max(
            stations,
            key=lambda s: next((n.queue_count for n in peak.nodes if n.code == s["code"]), 0) / max(s["capacity"], 1),
        )
        items.append((peak.minute, "Control room", f"Peak: about {peak.queued_total:,} people queuing across all stations. Watch {worst['name']} most closely."))
    items.append((run.optimized_metrics.clearance_time_mins, "All teams", "95% of the crowd has left. Stand down gate marshals and keep station teams until queues are empty."))
    items.sort(key=lambda x: x[0])
    return items


# ---------- PDF ----------

class _PlanPDF(FPDF):
    def __init__(self, title: str) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self.doc_title = title
        self.ff = "Helvetica"
        if all(Path(p).exists() for p in SANS):
            self.add_font("Sans", "", SANS[0])
            self.add_font("Sans", "B", SANS[1])
            self.ff = "Sans"
            fb = next((p for p in UNICODE_FALLBACK if Path(p).exists()), None)
            if fb:
                self.add_font("Uni", "", fb)
                self.set_fallback_fonts(["Uni"], exact_match=False)
        self.set_margins(16, 16, 16)
        self.set_auto_page_break(auto=True, margin=18)

    def safe(self, text: Any) -> str:
        raw = str(text if text is not None else "")
        if self.ff == "Sans":
            return raw
        return raw.replace("—", "-").replace("−", "-").encode("latin-1", errors="replace").decode("latin-1")

    def header(self) -> None:
        if self.page_no() == 1:
            return
        self.set_font(self.ff, "", 8)
        self.set_text_color(*MUTED)
        self.cell(0, 5, self.safe(f"Exit plan  ·  {self.doc_title}"), new_x="LMARGIN", new_y="NEXT")
        self.ln(3)

    def footer(self) -> None:
        self.set_y(-12)
        self.set_font(self.ff, "", 8)
        self.set_text_color(*MUTED)
        self.cell(0, 5, self.safe(f"OrbitKL  ·  page {self.page_no()}"), align="R")

    def text_block(self, text: str, size: float = 9.5, color=TEXT_2, h: float = 4.8, bold: bool = False) -> None:
        self.set_font(self.ff, "B" if bold else "", size)
        self.set_text_color(*color)
        self.multi_cell(self.epw, h, self.safe(text), new_x="LMARGIN", new_y="NEXT")

    def section(self, title: str, note: str = "") -> None:
        if self.get_y() > self.h - 50:
            self.add_page()
        self.ln(6)
        self.text_block(title, size=12.5, color=INK, h=6, bold=True)
        if note:
            self.text_block(note, size=9, color=MUTED, h=4.6)
        self.ln(2)

    def table_style(self) -> dict[str, Any]:
        return {
            "borders_layout": "HORIZONTAL_LINES",
            "headings_style": FontFace(emphasis="", color=MUTED, size_pt=8.5),
            "line_height": 5,
            "padding": (1.6, 1.5, 1.6, 0),
            "v_align": "TOP",
        }


def generate_government_guideline_pdf(run: SimulationRunRecord, venue: dict[str, Any]) -> bytes:
    intake = run.event_intake
    report = run.framework_report
    o, b = run.optimized_metrics, run.baseline_metrics
    end = intake.event_end_time
    stations = _stations(run, venue)
    posts = _posts(run)
    names = {s["code"]: s["name"] for s in stations}
    h = lambda t: _humanize(t, names)  # noqa: E731

    pdf = _PlanPDF(run.venue_name)
    pdf.add_page()
    pdf.set_draw_color(*HAIRLINE)
    pdf.set_line_width(0.2)

    # ---- Title ----
    pdf.text_block("Exit plan", size=9, color=MUTED, h=5)
    pdf.text_block(run.venue_name, size=20, color=INK, h=9, bold=True)
    weather = intake.weather.replace("_", " ")
    pdf.text_block(
        f"{intake.crowd_size:,} people  ·  {intake.event_type}  ·  ends {end}  ·  {weather}",
        size=10, color=TEXT_2, h=5.5,
    )
    pdf.text_block(
        f"For venue command, PDRM, RapidKL and DBKL. Generated {datetime.now(timezone.utc).strftime('%d %b %Y, %H:%M UTC')}. "
        "Times are on the event clock: T+0 is when the event ends.",
        size=8.5, color=MUTED, h=4.4,
    )

    # ---- Outcome ----
    worst_plan = max(stations, key=lambda s: s["plan"]["wait"]) if stations else None
    worst_none = max(stations, key=lambda s: s["none"]["wait"]) if stations else None
    limited_plan = [s["name"] for s in stations if s["plan"]["limited_at"] is not None]
    limited_none = [s["name"] for s in stations if s["none"]["limited_at"] is not None]
    out_of_service = [s["name"] for s in stations if s["plan"]["closed"]]
    staff_people = sum(p["headcount"] for p in posts if p["kind"] != "staging")
    pf, bf = run.optimized_playback.frames, run.baseline_playback.frames
    step = (pf[1].minute - pf[0].minute) if len(pf) > 1 else 2
    q_plan = sum(f.queued_total for f in pf) * step / 60
    seated = sum(f.held_in_venue for f in pf) * step / 60
    q_none = sum(f.queued_total for f in bf) * step / 60
    hours_plan = f"{round(q_plan + seated, -2):,.0f}" + (f" ({round(seated, -2):,.0f} of them seated inside)" if seated > 50 else "")
    hours_none = f"{round(q_none, -2):,.0f}, all standing in queues"

    if report.scenario_changes:
        pdf.section("What-if", "This plan was simulated with these changes")
        for change in report.scenario_changes:
            pdf.text_block(f"·  {change}", size=9.5, color=INK)

    pdf.section(
        "Outcome",
        "Simulated for this crowd, venue and weather. Stations never close for crowds: when one is full, "
        "staff hold people outside while trains keep running.",
    )
    with pdf.table(col_widths=(52, 65, 61), text_align=("LEFT", "LEFT", "LEFT"), **pdf.table_style()) as t:
        r = t.row()
        for c in ("", "With this plan", "Without a plan"):
            r.cell(pdf.safe(c))
        rows = [
            ("Everyone out by", f"{_clock(end, o.clearance_time_mins)}  ({_offset(o.clearance_time_mins)})", f"{_clock(end, b.clearance_time_mins)}  ({_offset(b.clearance_time_mins)})"),
            (
                "Longest queue wait",
                f"{_wait(worst_plan['plan']['wait'])} at {worst_plan['name']}" if worst_plan else "-",
                f"{_wait(worst_none['none']['wait'])} at {worst_none['name']}" if worst_none else "-",
            ),
            ("Hours spent waiting", hours_plan, hours_none),
            ("Average wait at a station", _wait(o.avg_wait_mins), _wait(b.avg_wait_mins)),
            ("Stations that limit entry", ", ".join(limited_plan) or "None", ", ".join(limited_none) or "None"),
            (
                "Staff and vehicles",
                f"{staff_people} staff, {o.shuttle_buses_deployed} buses, {o.vans_deployed} vans",
                "None deployed",
            ),
        ]
        for label, a, c in rows:
            r = t.row()
            r.cell(pdf.safe(label), style=FontFace(color=TEXT_2))
            r.cell(pdf.safe(a), style=FontFace(color=INK))
            r.cell(pdf.safe(c), style=FontFace(color=TEXT_2))

    # ---- Run sheet ----
    pdf.section("Run sheet", "What happens when, in order")
    sheet = _run_sheet(run, stations, posts)
    if out_of_service:
        sheet.insert(0, (-30, "Control room", f"Out of service: {', '.join(out_of_service)}. Put signs at every gate and send nobody there."))
        sheet.sort(key=lambda x: x[0])
    with pdf.table(col_widths=(14, 14, 40, 110), text_align=("LEFT", "LEFT", "LEFT", "LEFT"), **pdf.table_style()) as t:
        r = t.row()
        for c in ("Time", "", "Who", "What"):
            r.cell(c)
        for off, who, what in sheet:
            r = t.row()
            r.cell(pdf.safe(_clock(end, off)), style=FontFace(color=INK))
            r.cell(pdf.safe(_offset(off)), style=FontFace(color=MUTED))
            r.cell(pdf.safe(who), style=FontFace(color=INK))
            r.cell(pdf.safe(h(what)), style=FontFace(color=TEXT_2))

    # ---- Gate orders ----
    pdf.section("Gate orders", "Each station is served by the exit gate closest to it")
    gates: dict[str, list[Any]] = {}
    for row in report.executive_plan:
        gates.setdefault(row.gate_name, []).append(row)
    with pdf.table(col_widths=(46, 70, 26, 36), text_align=("LEFT", "LEFT", "RIGHT", "RIGHT"), **pdf.table_style()) as t:
        r = t.row()
        for c in ("Gate", "Send people to", "Share", "People"):
            r.cell(c)
        for gate_name, rows in gates.items():
            for i, row in enumerate(sorted(rows, key=lambda x: -x.split_pct)):
                r = t.row()
                r.cell(pdf.safe(_short_gate(gate_name) if i == 0 else ""), style=FontFace(color=INK))
                r.cell(pdf.safe(_short(row.target_node_name)), style=FontFace(color=TEXT_2))
                r.cell(f"{row.split_pct:.0f}%", style=FontFace(color=INK))
                r.cell(f"{round(intake.crowd_size * row.split_pct / 100):,}", style=FontFace(color=TEXT_2))

    # ---- Staff posts ----
    pdf.section("Where to put staff", f"{staff_people} people across {sum(1 for p in posts if p['kind'] != 'staging')} posts")
    groups = [
        ("At the exit gates", ["gate"]),
        ("At station entrances", ["station"]),
        ("Roads and barriers", ["pdrm", "barricade"]),
        ("Buses and vans", ["staging"]),
    ]
    with pdf.table(col_widths=(48, 22, 16, 92), text_align=("LEFT", "RIGHT", "LEFT", "LEFT"), **pdf.table_style()) as t:
        r = t.row()
        for c in ("Post", "Number", "From", "Instruction"):
            r.cell(c)
        for title, kinds in groups:
            group = [p for p in posts if p["kind"] in kinds]
            if not group:
                continue
            r = t.row()
            r.cell(pdf.safe(title), colspan=4, style=FontFace(emphasis="BOLD", color=INK, fill_color=SURFACE))
            for p in group:
                r = t.row()
                r.cell(pdf.safe(p["label"]), style=FontFace(color=INK))
                r.cell(pdf.safe(f"{p['headcount']} {p['unit']}"), style=FontFace(color=INK))
                r.cell(pdf.safe(_clock(end, p["start"])), style=FontFace(color=MUTED))
                r.cell(pdf.safe(h(p["instruction"])), style=FontFace(color=TEXT_2))

    # ---- Stations ----
    pdf.section("Where people go", "Numbers match the map in OrbitKL. Busiest and longest wait are with the plan.")
    with pdf.table(col_widths=(7, 50, 22, 24, 26, 49), text_align=("LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT", "LEFT"), **pdf.table_style()) as t:
        r = t.row()
        for c in ("#", "Station", "Planned", "Busiest", "Longest wait", "Without a plan"):
            r.cell(c)
        for s in stations:
            r = t.row()
            r.cell(str(s["num"]), style=FontFace(color=MUTED))
            r.cell(pdf.safe(f"{s['name']}\n{s['mode']}, {s['walk']} min walk{s['ride']}" + (f", from {s['gate']}" if s["gate"] else "")), style=FontFace(color=INK))
            r.cell(pdf.safe(f"{s['pct']:.0f}%\n{s['people']:,}"), style=FontFace(color=INK))
            r.cell(pdf.safe(f"{s['plan']['queue']:,}\nat {_clock(end, s['plan']['queue_at'])}"), style=FontFace(color=INK))
            r.cell(pdf.safe("-" if s["plan"]["closed"] else _wait(s["plan"]["wait"])), style=FontFace(color=INK))
            if s["none"]["closed"]:
                none = "Out of service"
            else:
                none = f"{_wait(s['none']['wait'])} wait, {s['default_pct']}% go here"
                if s["none"]["limited_at"] is not None:
                    none += f"\nEntry limited from {_clock(end, s['none']['limited_at'])}"
            r.cell(pdf.safe(none), style=FontFace(color=RED if s["none"]["limited_at"] is not None else TEXT_2))

    # ---- Vouchers ----
    inc = report.incentive_program
    if inc and inc.enabled:
        pdf.section("Walk-further vouchers", "Paid to people who use a quieter station")
        pdf.text_block(
            f"Up to RM {inc.max_voucher_rm} per person. {inc.compliance_boosted_pct}% expected to follow directions "
            f"({inc.compliance_base_pct}% without vouchers). About {inc.estimated_redemptions:,} claims, "
            f"estimated budget RM {inc.estimated_budget_rm:,.0f}.",
        )
        paid = [tier for tier in inc.tiers if tier.amount_rm > 0]
        if paid:
            pdf.ln(1)
            pdf.text_block(
                "Voucher stations: " + ", ".join(f"{_short(x.node_name)} (RM {x.amount_rm} {x.brand})" for x in paid),
                size=9, color=TEXT_2,
            )

    # ---- Contingencies ----
    pdf.section("If something goes wrong", "Each case was simulated against this plan")
    for c in report.contingency_matrix:
        if pdf.get_y() > pdf.h - 40:
            pdf.add_page()
        pdf.text_block(h(c.trigger_event), size=10, color=RED if c.severity == "critical" else INK, h=5.2, bold=True)
        pdf.text_block(h(c.fallback_action), size=9.5, color=TEXT_2)
        pdf.text_block(
            f"Standby: {h(c.standby_fleet)}  ·  adds about {c.clearance_delta_mins} min to clearing the venue",
            size=8.5, color=MUTED, h=4.4,
        )
        pdf.ln(3)

    # ---- Announcements ----
    channel = {"jumbo_led": "Venue screens", "pa_announcement": "PA announcement", "mobile_push": "Phone notification"}
    pdf.section("Announcements", "Ready to read out or put on screen")
    for tpl in report.signage_and_pa_kit:
        if pdf.get_y() > pdf.h - 45:
            pdf.add_page()
        pdf.text_block(channel.get(tpl.channel, tpl.channel), size=10, color=INK, h=5.2, bold=True)
        for label, text in (("BM", tpl.bm), ("EN", tpl.en), ("中文", tpl.zh)):
            pdf.text_block(f"{label}   {h(text)}", size=9, color=TEXT_2, h=4.8)
        pdf.ln(3)

    return bytes(pdf.output())
