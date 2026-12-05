"""
Downloads real OpenStreetMap extracts for KLCC Park and Stadium Nasional Bukit Jalil
and builds Eclipse SUMO pedestrian+road networks (.net.xml), transit additional files,
and .sumocfg files using eclipse-sumo's bundled netconvert.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import httpx
import sumolib

from app.config import settings

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

VENUES_BBOX = {
    "klcc": {
        "slug": "klcc-park",
        "bbox": (3.1475, 101.7065, 3.1655, 101.7245),  # south, west, north, east
        "osm_name": "klcc.osm.xml",
        "net_name": "klcc.net.xml",
        "add_name": "klcc_transit.add.xml",
        "cfg_name": "klcc.sumocfg",
    },
    "bukit_jalil": {
        "slug": "bukit-jalil",
        "bbox": (3.0435, 101.6775, 3.0645, 101.7025),
        "osm_name": "bukit_jalil.osm.xml",
        "net_name": "bukit_jalil.net.xml",
        "add_name": "bukit_jalil_transit.add.xml",
        "cfg_name": "bukit_jalil.sumocfg",
    },
}


def find_netconvert() -> str:
    # Check bundled eclipse-sumo binary inside venv first
    venv_bin = Path(sys.executable).parent / "netconvert"
    if venv_bin.exists():
        return str(venv_bin)
    try:
        import sumo  # type: ignore

        sumo_home = Path(sumo.SUMO_HOME)
        os.environ.setdefault("SUMO_HOME", str(sumo_home))
        candidate = sumo_home / "bin" / "netconvert"
        if candidate.exists():
            return str(candidate)
    except Exception:
        pass
    return sumolib.checkBinary("netconvert")


def _fetch_overpass_osm(bbox: tuple[float, float, float, float], dest: Path) -> bool:
    s, w, n, e = bbox
    query = f"""
    [out:xml][timeout:25];
    (
      way["highway"~"^(primary|secondary|tertiary|residential|unclassified|service|pedestrian|footway|path|steps|cycleway)$"]({s},{w},{n},{e});
      >;
    );
    out body;
    """
    headers = {"User-Agent": "OrbitKL/0.1 (post-event transit research)", "Accept": "application/xml,text/xml,*/*"}
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            with httpx.Client(timeout=30.0, headers=headers) as client:
                resp = client.post(endpoint, data={"data": query})
                if resp.status_code == 200 and "<way " in resp.text:
                    dest.write_text(resp.text, encoding="utf-8")
                    return True
        except Exception:
            continue
    return False


def _build_synthetic_osm(slug: str, bbox: tuple[float, float, float, float], dest: Path) -> None:
    """Fallback OSM XML generator anchored to real venue coordinates if Overpass is unreachable."""
    s, w, n, e = bbox
    rows, cols = 8, 8
    nodes_xml = []
    ways_xml = []
    nid = 1000
    grid: list[list[int]] = []
    for r in range(rows):
        row_ids = []
        lat = s + (n - s) * (r / (rows - 1))
        for c in range(cols):
            lng = w + (e - w) * (c / (cols - 1))
            nodes_xml.append(f'  <node id="{nid}" lat="{lat:.6f}" lon="{lng:.6f}" version="1"/>')
            row_ids.append(nid)
            nid += 1
        grid.append(row_ids)

    wid = 5000
    for r in range(rows):
        nds = "".join(f'<nd ref="{grid[r][c]}"/>' for c in range(cols))
        hw = "secondary" if r in (1, 3, 5) else "footway"
        ways_xml.append(
            f'  <way id="{wid}" version="1">{nds}<tag k="highway" v="{hw}"/><tag k="name" v="{slug}-ew-{r}"/></way>'
        )
        wid += 1
    for c in range(cols):
        nds = "".join(f'<nd ref="{grid[r][c]}"/>' for r in range(rows))
        hw = "secondary" if c in (1, 3, 5) else "pedestrian"
        ways_xml.append(
            f'  <way id="{wid}" version="1">{nds}<tag k="highway" v="{hw}"/><tag k="name" v="{slug}-ns-{c}"/></way>'
        )
        wid += 1

    osm = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<osm version="0.6" generator="orbitkl-fallback">\n'
        + "\n".join(nodes_xml)
        + "\n"
        + "\n".join(ways_xml)
        + "\n</osm>\n"
    )
    dest.write_text(osm, encoding="utf-8")


def _write_transit_and_cfg(venue_cfg: dict, sumo_dir: Path, net_path: Path) -> None:
    net = sumolib.net.readNet(str(net_path))
    seed_file = settings.data_dir / "seed_venues_nodes.json"
    venues = json.loads(seed_file.read_text()) if seed_file.exists() else []
    venue = next((v for v in venues if v["slug"] == venue_cfg["slug"]), None)

    add_lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<additional>"]
    add_lines.append('  <vType id="ped_crowd" vClass="pedestrian" maxSpeed="1.30" speedDev="0.15" width="0.6" length="0.4"/>')
    add_lines.append('  <vType id="shuttle_bus" vClass="bus" accel="1.8" decel="3.5" length="12.0" maxSpeed="13.89" personCapacity="80"/>')
    add_lines.append('  <vType id="ondemand_van" vClass="taxi" accel="2.2" decel="4.0" length="5.2" maxSpeed="15.0" personCapacity="10"/>')

    if venue:
        for node in venue.get("nodes", []):
            x, y = net.convertLonLat2XY(node["lng"], node["lat"])
            edges = net.getNeighboringEdges(x, y, r=450.0)
            if not edges:
                edges = net.getNeighboringEdges(x, y, r=1500.0)
            if edges:
                best_edge, _ = min(edges, key=lambda item: item[1])
                lane = best_edge.getLanes()[0]
                lane_len = max(lane.getLength(), 12.0)
                start_pos = max(0.0, min(lane_len - 10.0, lane_len * 0.25))
                end_pos = min(lane_len, start_pos + 10.0)
                add_lines.append(
                    f'  <busStop id="{node["code"]}" lane="{lane.getID()}" startPos="{start_pos:.1f}" endPos="{end_pos:.1f}" friendlyPos="true"/>'
                )

    add_lines.append("</additional>")
    (sumo_dir / venue_cfg["add_name"]).write_text("\n".join(add_lines), encoding="utf-8")

    sumocfg = f"""<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <input>
    <net-file value="{venue_cfg['net_name']}"/>
    <additional-files value="{venue_cfg['add_name']}"/>
  </input>
  <time>
    <begin value="0"/>
    <end value="7200"/>
    <step-length value="2.0"/>
  </time>
  <processing>
    <pedestrian.model value="striping"/>
    <pedestrian.striping.stripe-width value="0.65"/>
    <ignore-route-errors value="true"/>
  </processing>
  <report>
    <no-warnings value="true"/>
    <no-step-log value="true"/>
  </report>
</configuration>
"""
    (sumo_dir / venue_cfg["cfg_name"]).write_text(sumocfg, encoding="utf-8")


def build_all_networks(force_download: bool = False) -> dict[str, str]:
    sumo_dir = settings.sumo_dir
    sumo_dir.mkdir(parents=True, exist_ok=True)
    netconvert = find_netconvert()
    outputs: dict[str, str] = {}

    for key, cfg in VENUES_BBOX.items():
        osm_path = sumo_dir / cfg["osm_name"]
        net_path = sumo_dir / cfg["net_name"]

        if force_download or not osm_path.exists() or osm_path.stat().st_size < 1000:
            ok = _fetch_overpass_osm(cfg["bbox"], osm_path)
            if not ok:
                _build_synthetic_osm(cfg["slug"], cfg["bbox"], osm_path)

        cmd = [
            netconvert,
            "--osm-files",
            str(osm_path),
            "--output-file",
            str(net_path),
            "--sidewalks.guess",
            "true",
            "--crossings.guess",
            "true",
            "--tls.guess",
            "true",
            "--ramps.guess",
            "true",
            "--no-warnings",
            "true",
            "--geometry.remove",
            "true",
        ]
        subprocess.run(cmd, check=True, capture_output=True, text=True)
        _write_transit_and_cfg(cfg, sumo_dir, net_path)
        outputs[key] = str(net_path)

    return outputs


if __name__ == "__main__":
    res = build_all_networks()
    print("Built SUMO networks:", json.dumps(res, indent=2))
