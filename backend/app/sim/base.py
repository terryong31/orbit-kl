from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from app.schemas.intake import EventIntake, MLParameters
from app.schemas.simulation import PlaybackPayload, SimMetrics, SimScenarioConfig


class BaseSimulator(ABC):
    @abstractmethod
    def run(
        self,
        venue: dict[str, Any],
        intake: EventIntake,
        ml_params: MLParameters,
        scenario: SimScenarioConfig,
        record_frames: bool = True,
    ) -> tuple[SimMetrics, PlaybackPayload]:
        """Execute a dispersal simulation and return (SimMetrics, PlaybackPayload)."""
        raise NotImplementedError
