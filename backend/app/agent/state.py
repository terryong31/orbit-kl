from __future__ import annotations

from typing import Any, Callable, TypedDict

from app.schemas.intake import EventIntake, MLParameters
from app.schemas.report import ContingencyPlaybook, DispersalFrameworkReport
from app.schemas.simulation import PlaybackPayload, SimMetrics, SimScenarioConfig


class AgentState(TypedDict, total=False):
    venue: dict[str, Any]
    intake: EventIntake
    refine_prompt: str | None
    overrides: dict[str, Any] | None
    scenario_changes: list[str]
    ml_parameters: MLParameters
    base_compliance_rate: float
    parsed_constraints: dict[str, Any]
    baseline_metrics: SimMetrics
    baseline_playback: PlaybackPayload
    candidate_scenario: SimScenarioConfig
    best_scenario: SimScenarioConfig
    best_metrics: SimMetrics
    best_playback: PlaybackPayload
    iteration: int
    max_iterations: int
    prev_wait_mins: float
    should_continue: bool
    model_used_loop: str
    model_used_report: str
    contingencies: list[ContingencyPlaybook]
    framework_report: DispersalFrameworkReport
    emit: Callable[[dict[str, Any]], None] | None
