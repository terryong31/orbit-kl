from typing import Any
from typing import Literal
from pydantic import BaseModel, Field
from app.schemas.intake import AlertBanner, EventIntake, MLParameters
from app.schemas.simulation import PlaybackPayload, SimMetrics


class ExitGateSplit(BaseModel):
    gate_id: str
    gate_name: str
    target_node_code: str
    target_node_name: str
    split_pct: float
    corridor_focus: str
    rationale: str


class StaffingItem(BaseModel):
    checkpoint_id: str
    role: Literal["marshal", "pdrm", "barricade", "shuttle_staging"]
    location_name: str
    lat: float
    lng: float
    headcount: int
    action: str


class ContingencyPlaybook(BaseModel):
    id: str
    trigger_event: str
    severity: Literal["high", "critical", "medium"]
    simulated_impact: str
    fallback_action: str
    clearance_delta_mins: int
    standby_fleet: str


class ProofDelta(BaseModel):
    metric: str
    baseline_value: str
    optimized_value: str
    delta_label: str


class MultilingualTemplate(BaseModel):
    channel: Literal["jumbo_led", "pa_announcement", "mobile_push"]
    en: str
    bm: str
    zh: str


class RouteIncentive(BaseModel):
    node_code: str
    node_name: str
    brand: str
    amount_rm: int
    tier_label: str
    walk_mins: int
    estimated_wait_mins: float
    target_split_pct: float
    reason: str


class IncentiveProgramSummary(BaseModel):
    enabled: bool
    max_voucher_rm: int
    compliance_base_pct: int
    compliance_boosted_pct: int
    estimated_redemptions: int
    estimated_budget_rm: int
    tiers: list[RouteIncentive]


class DispersalFrameworkReport(BaseModel):
    executive_summary: str
    strategy_headline: str
    executive_plan: list[ExitGateSplit]
    staffing_and_fleet: dict[str, object]
    staffing_checklist: list[StaffingItem]
    contingency_matrix: list[ContingencyPlaybook]
    visual_proof_deltas: list[ProofDelta]
    signage_and_pa_kit: list[MultilingualTemplate]
    incentive_program: IncentiveProgramSummary | None = None
    # What a what-if changed, in plain words; empty for the original plan
    scenario_changes: list[str] = []
    # The stations this run used (a what-if can add stations from a wider radius)
    network_nodes: list[dict[str, Any]] = []
    # Real past event: what data.gov.my ridership shows for that night, and where the facts come from
    real_check: dict[str, Any] | None = None


class SimulationRunRecord(BaseModel):
    id: str
    venue_id: str
    venue_slug: str
    venue_name: str
    event_intake: EventIntake
    ml_parameters: MLParameters
    baseline_metrics: SimMetrics
    optimized_metrics: SimMetrics
    framework_report: DispersalFrameworkReport
    baseline_playback: PlaybackPayload
    optimized_playback: PlaybackPayload
    is_published: bool = False
    active_alert: AlertBanner | None = None
    is_golden_demo: bool = False
    created_at: str


class SmartExitComparisonItem(BaseModel):
    node_code: str
    node_name: str
    mode: str
    walk_mins: int
    wait_mins: float
    total_mins: float
    status: Literal["green", "yellow", "red", "controlled", "closed"]
    note: str


class SmartExitCard(BaseModel):
    run_id: str
    venue_name: str
    destination_corridor: str
    needs_accessibility: bool
    recommended_gate: str
    recommended_node_code: str
    recommended_node_name: str
    recommended_mode: str
    # Shuttle and feeder bays: where the bus goes and how long the ride takes
    ride_to_name: str | None = None
    ride_mins: int | None = None
    ring_zone: str
    walk_mins: int
    wait_mins: float
    total_mins: float
    time_saved_mins: int
    walking_path: list[list[float]]  # [[lng, lat], ...]
    walking_instructions: dict[str, str]  # en, bm, zh
    default_comparison: SmartExitComparisonItem
    recommended_comparison: SmartExitComparisonItem
    voucher_reward: dict[str, object] | None = None
    active_alert: AlertBanner
