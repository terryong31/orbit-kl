from typing import Annotated, Any, Literal
from pydantic import BaseModel, Field, StringConstraints

ShortStr = Annotated[str, StringConstraints(max_length=80)]


class DemographicMix(BaseModel):
    youth_pct: float = Field(ge=0, le=100, default=65.0)
    families_pct: float = Field(ge=0, le=100, default=25.0)
    elderly_oku_pct: float = Field(ge=0, le=100, default=10.0)


class EventIntake(BaseModel):
    venue_id: str = Field(default="klcc-park", max_length=120)
    venue_name: str | None = Field(default=None, max_length=200)
    # Malaysia and a margin around it; custom venues are resolved against Malaysian transit data
    venue_lat: float | None = Field(default=None, ge=-1.0, le=8.5)
    venue_lng: float | None = Field(default=None, ge=98.0, le=121.0)
    crowd_size: int = Field(ge=1000, le=150000, default=50000)
    event_type: Literal["concert", "countdown", "rally", "festival"] = "countdown"
    event_end_time: str = Field(default="00:00", max_length=8)
    weather: Literal["clear", "light_rain", "heavy_rain", "extreme_heat"] = "clear"
    demographics: DemographicMix = Field(default_factory=DemographicMix)
    origin_corridors: dict[ShortStr, float] = Field(
        max_length=16,
        default_factory=lambda: {
            "pj_subang_kj": 0.40,
            "kepong_putrajaya_py": 0.30,
            "kl_sentral_hub": 0.20,
            "ehailing_local": 0.10,
        }
    )
    incentive_enabled: bool = True
    voucher_budget_rm: float = Field(ge=0, le=50, default=5.0)
    partner_brands: list[ShortStr] = Field(
        max_length=20,
        default_factory=lambda: ["ZUS Coffee", "Starbucks", "FamilyMart", "Tealive"]
    )
    custom_prompt: str | None = Field(default=None, max_length=8000)


class MLParameters(BaseModel):
    background_load_by_node: dict[str, float]
    od_corridor_weights: dict[str, float]
    peak_outflow_pax_per_min: float
    surge_duration_mins: int
    effective_walk_speed_mps: float
    marshal_compliance_rate: float
    clearance_multiplier: float


class RefineRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=1000)
    # Structured changes from the what-if panel: closed_nodes, rail_capacity_multiplier, search_radius_km, rain
    overrides: dict[str, Any] | None = None


class AlertBanner(BaseModel):
    severity: Literal["info", "warning", "critical"] = "info"
    title_en: str
    title_bm: str
    title_zh: str
    message_en: str
    message_bm: str
    message_zh: str
    updated_at: str | None = None


class PublishRequest(BaseModel):
    active_alert: AlertBanner | None = None


class AttendeeAssignRequest(BaseModel):
    destination_corridor: str = Field(default="pj_subang_kj", max_length=80)
    needs_accessibility: bool = False


class ExtractedFieldHighlight(BaseModel):
    field: str
    value: str
    source: Literal["extracted", "inferred", "default"] = "extracted"


class DraftExtractionResponse(BaseModel):
    source_filename: str
    extraction_method: str
    extraction_summary: str
    intake: EventIntake
    highlights: list[ExtractedFieldHighlight]
    assumptions: list[str]
    preview_venue: dict
