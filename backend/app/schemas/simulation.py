from typing import Any, Literal
from pydantic import BaseModel, Field


class MarshalPin(BaseModel):
    id: str
    role: Literal["marshal", "pdrm", "barricade"]
    lat: float
    lng: float
    headcount: int
    instruction: str
    location_name: str | None = None
    target_codes: list[str] = []
    # Minutes relative to the event end (negative = before the crowd is released)
    start_offset_mins: int = 0


class NodeTickState(BaseModel):
    code: str
    lat: float
    lng: float
    queue_count: int
    wait_mins: float
    # controlled = entry limited, queue held outside; closed = out of service (what-if only)
    status: Literal["green", "yellow", "red", "controlled", "closed"]
    walking: int = 0


class EdgeDensity(BaseModel):
    path: list[list[float]]  # [[lng, lat], ...]
    density_level: Literal["green", "yellow", "red"]


class TickFrame(BaseModel):
    minute: int
    cleared_total: int
    queued_total: int
    nodes: list[NodeTickState]
    edges: list[EdgeDensity]
    agents: list[list[float]]  # [[lng, lat, mode_id], ...]
    # Stations whose newcomers gate marshals are sending elsewhere at this minute
    redirects: list[dict[str, str]] = []
    # Staggered exit: people still seated in the venue, waiting for their section to be released
    held_in_venue: int = 0


class PlaybackPayload(BaseModel):
    duration_mins: int
    marshals: list[MarshalPin]
    frames: list[TickFrame]
    # Live-control decisions: {"minute", "kind": "redirect" | "resume", "from", "to", "load_pct", "projected_pct"}
    events: list[dict[str, Any]] = []


class SimMetrics(BaseModel):
    engine: Literal["libsumo", "fast_fallback"]
    scenario_name: str
    total_crowd: int
    cleared_within_window: int
    clearance_time_mins: int
    avg_wait_mins: float
    max_queue_pax: int
    overloaded_nodes: list[str]
    closed_nodes: list[str]
    road_congestion_pct: float
    node_splits: dict[str, float]
    node_wait_mins: dict[str, float]
    shuttle_buses_deployed: int
    vans_deployed: int
    marshal_headcount: int


class SimScenarioConfig(BaseModel):
    scenario_name: str = "optimized"
    node_split_ratios: dict[str, float] = Field(default_factory=dict)
    shuttle_buses: int = 8
    ondemand_vans: int = 4
    marshal_headcount: int = 42
    closed_nodes: list[str] = Field(default_factory=list)
    one_way_corridors: list[str] = Field(default_factory=list)
    pdrm_bus_lane_enabled: bool = True
    rain_walk_multiplier: float = 1.0
    compliance_override: float | None = None
    rail_headway_delay_mins: float = 0.0
    # 1.0 = normal; 1.3 = 30% more train capacity (extra trains, shorter headways)
    rail_capacity_multiplier: float = 1.0
    marshal_pins: list[MarshalPin] = Field(default_factory=list)
