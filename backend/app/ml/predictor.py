"""
Runtime ML inference (<10ms) loading LightGBM Model A & Model B once at startup.
"""

from __future__ import annotations

from datetime import datetime
from functools import lru_cache

import holidays
import joblib
import pandas as pd

from app.config import settings
from app.ml.train import EVENT_TYPE_MAP, TARGET_STATIONS, WEATHER_MAP, run_training
from app.schemas.intake import EventIntake, MLParameters


class OrbitMLPredictor:
    def __init__(self) -> None:
        model_a_path = settings.ml_dir / "model_a_baseline_load.joblib"
        model_b_path = settings.ml_dir / "model_b_event_behavior.joblib"
        if not model_a_path.exists() or not model_b_path.exists():
            run_training()
        self.artifact_a = joblib.load(model_a_path)
        self.artifact_b = joblib.load(model_b_path)
        self.my_holidays = holidays.MY(years=[2025, 2026, 2027])

    def predict(self, intake: EventIntake) -> MLParameters:
        now = datetime.now()
        today = now.date()
        dow = today.weekday()
        is_weekend = int(dow >= 5)
        is_holiday = int(today in self.my_holidays)
        is_major = int(intake.event_type == "countdown" or (today.month, today.day) in {(12, 31), (1, 1), (8, 31), (9, 16)})

        rainfall_mm = {"clear": 0.0, "light_rain": 6.5, "heavy_rain": 28.0, "extreme_heat": 0.0}[intake.weather]
        temp_max_c = {"clear": 32.0, "light_rain": 29.0, "heavy_rain": 27.0, "extreme_heat": 36.8}[intake.weather]

        station_ref: dict = self.artifact_a["station_ref"]
        rows_a = []
        for code in TARGET_STATIONS:
            lag_val = station_ref.get(code, {}).get("median_daily", 12000.0)
            rows_a.append(
                {
                    "station_code": code,
                    "day_of_week": dow,
                    "is_weekend": is_weekend,
                    "is_public_holiday": is_holiday,
                    "is_major_event_day": is_major,
                    "rainfall_mm": rainfall_mm,
                    "temp_max_c": temp_max_c,
                    "lag_7d_ridership": lag_val,
                }
            )
        df_a = pd.DataFrame(rows_a)[self.artifact_a["feature_cols"]]
        pred_boardings = self.artifact_a["pipeline"].predict(df_a)

        background_load: dict[str, float] = {}
        for code, pred in zip(TARGET_STATIONS, pred_boardings):
            p95 = max(station_ref.get(code, {}).get("p95_daily", 25000.0), 1000.0)
            # Late-night countdowns have slightly lower regular commuter load than 7pm concerts
            time_adj = 0.78 if intake.event_end_time >= "23:00" or intake.event_end_time < "04:00" else 1.0
            factor = float(min(0.65, max(0.08, (float(pred) / p95) * 0.45 * time_adj)))
            background_load[code] = round(factor, 3)

        # Model B inference
        road_congestion = 0.82 if intake.weather in ("light_rain", "heavy_rain") else 0.68
        df_b = pd.DataFrame(
            [
                {
                    "crowd_size": float(intake.crowd_size),
                    "event_type": EVENT_TYPE_MAP[intake.event_type],
                    "youth_pct": intake.demographics.youth_pct,
                    "families_pct": intake.demographics.families_pct,
                    "elderly_oku_pct": intake.demographics.elderly_oku_pct,
                    "weather_code": WEATHER_MAP[intake.weather],
                    "avg_walk_distance_m": 820.0,
                    "road_congestion_index": road_congestion,
                }
            ]
        )[self.artifact_b["feature_cols"]]

        pred_b = self.artifact_b["model"].predict(df_b)[0]
        corridor_map = self.artifact_a.get("corridor_weights", {})
        venue_corridors = intake.origin_corridors or corridor_map.get(
            intake.venue_id,
            {"pj_subang_kj": 0.40, "kepong_putrajaya_py": 0.30, "kl_sentral_hub": 0.20, "ehailing_local": 0.10},
        )

        return MLParameters(
            background_load_by_node=background_load,
            od_corridor_weights=venue_corridors,
            peak_outflow_pax_per_min=round(float(max(150.0, pred_b[0])), 1),
            surge_duration_mins=int(max(15, min(90, round(float(pred_b[1]))))),
            effective_walk_speed_mps=round(float(max(0.60, min(1.45, pred_b[2]))), 2),
            marshal_compliance_rate=round(float(max(0.40, min(0.95, pred_b[3]))), 3),
            clearance_multiplier=round(float(max(0.65, min(1.05, pred_b[4]))), 3),
        )


@lru_cache(maxsize=1)
def get_predictor() -> OrbitMLPredictor:
    return OrbitMLPredictor()
