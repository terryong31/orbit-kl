# OrbitKL — Machine Learning Data, Training & Feature Spec

## 1. Architecture Overview: 2-Model Hybrid LightGBM Pipeline
Because Malaysian public transit data is published at the **daily** level (not minute-by-minute turnstile logs for private concerts), OrbitKL splits ML into two focused `LightGBM 4.7.0` tabular models:

* **Model A (100% Real Data):** Trained on official Malaysian government (`data.gov.my`) Prasarana ridership & OD Parquet files + Open-Meteo KL weather + Malaysian public holidays. Predicts **baseline background station load** and **real Origin-Destination (OD) homeward splits**.
* **Model B (Physics-Calibrated Behavior):** Trained on a 5,000-row dataset grounded in pedestrian engineering standards (Fruin's Level of Service, Greenshields speed-density curves, official RapidKL 4-car train capacities). Translates event type, demographics, and weather into **exact `libsumo` physics parameters**.

---

## 2. Exact Data Sources (Free, Direct Download)

| Dataset | Source | Direct URL / Access |
| :--- | :--- | :--- |
| **Rapid Rail Station-to-Station OD Flow** | Prasarana / MOT (`data.gov.my`, CC BY 4.0) | `https://storage.data.gov.my/transportation/rail/rapidrail_2026_daily.parquet` |
| **Headline Daily Ridership (All Modes)** | `data.gov.my` (LRT, MRT, Monorail, Rapid Bus KL, KTM, BRT) | `https://storage.data.gov.my/transportation/ridership_headline.parquet` |
| **GTFS Static Timetables & Coordinates** | `data.gov.my` GTFS API | `https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl` (also `rapid-bus-kl`, `rapid-bus-mrtfeeder`) |
| **GTFS Realtime Bus GPS (Optional)** | `data.gov.my` GTFS-RT API | `https://api.data.gov.my/gtfs-realtime/vehicle-position/rapid-bus-kl` |
| **KL Historical Weather** | Open-Meteo Historical API (Free, no key) | `https://archive-api.open-meteo.com/v1/archive?latitude=3.1579&longitude=101.7116&daily=precipitation_sum,temperature_2m_max` |
| **Malaysian Public Holidays** | Python `holidays` library | `holidays.MY(years=[2025, 2026])` |

---

## 3. Model Specifications

### Model A: Real-Data Baseline Load & OD Forecaster (`LGBMRegressor`)
* **Target Stations:** `KJ10` (KLCC), `KJ09` (Ampang Park LRT), `PY20` (Ampang Park MRT), `PY21` (Persiaran KLCC), `PY22` (Conlay), `MR07` (Raja Chulan).
* **Features (`X`):**
  * `station_code` (categorical)
  * `day_of_week` (0–6), `is_weekend` (bool), `is_public_holiday` (bool), `is_major_event_day` (bool: NYE, Merdeka, Malaysia Day)
  * `rainfall_mm` (float), `temp_max_c` (float)
  * `lag_7d_ridership` (float)
* **Targets (`y`):**
  * `baseline_daily_boardings` → converted to `background_load_factor` (`0.0–0.65`, representing how full arriving trains already are before event crowds hit).
  * Empirical OD corridor distribution from `rapidrail_2026_daily.parquet` for `KJ10` departures.
* **Validation:** Time-based 80/20 split (never random shuffle on time series). Log `MAE`, `RMSE`, and `R2` to `backend/data/ml_models/eval_metrics.json`.

### Model B: Event Surge & Human Behavior Parameterizer (`MultiOutputRegressor(LGBMRegressor)`)
* **Training Data Generation:** Synthesize 5,000 rows in `train.py` using Fruin/Greenshields formulas + realistic Gaussian noise:
  * Concerts empty in a sharp 15–20 min spike; countdowns/festivals trickle out over 45–75 mins.
  * Heavy rain reduces walking speed by 20–30% and drops marshal compliance for long walks (> 800m).
  * Higher `elderly_oku_pct` lowers average walking speed and increases sensitivity to walk distance.
* **Features (`X`):**
  * `crowd_size`, `event_type`, `youth_pct`, `families_pct`, `elderly_oku_pct`, `weather_code`, `avg_walk_distance_m`, `road_congestion_index`.
* **Targets (`y`) injected directly into `libsumo`:**
  1. `peak_outflow_pax_per_min`
  2. `surge_duration_mins`
  3. `effective_walk_speed_mps` (sets SUMO pedestrian `maxSpeed`)
  4. `marshal_compliance_rate` (`0.0–1.0`, controls % obeying LangGraph splits vs. rushing KLCC LRT)
  5. `clearance_multiplier` (scales node boarding throughput for weather/gate friction)

---

## 4. Runtime Inference Contract (`backend/app/ml/predictor.py`)

```python
from pydantic import BaseModel

class MLParameters(BaseModel):
    background_load_by_node: dict[str, float]   # e.g. {"KJ10": 0.28, "PY22": 0.14}
    od_corridor_weights: dict[str, float]       # Real historical KLCC departure split
    peak_outflow_pax_per_min: float
    surge_duration_mins: int
    effective_walk_speed_mps: float             # Injected into SUMO pedestrian vType
    marshal_compliance_rate: float              # Injected into SUMO exit-gate router
    clearance_multiplier: float                 # Scales effective node boarding rate
```

* **Offline Training:** Run `python -m app.ml.train` once to download Parquet/weather data, train both models (< 10 seconds), and save `model_a_baseline_load.joblib` + `model_b_event_behavior.joblib`.
* **Online Inference:** Loaded once on FastAPI startup; executes in `< 10ms` per request before LangGraph launches `libsumo`.

---

## 5. Judge Q&A Defense (Data Integrity)
> *"Our ML layer is split into two parts. Our baseline station load and Origin-Destination demand model is trained on real 2025–2026 Prasarana tap-in/tap-out data and GTFS schedules from `data.gov.my`, joined with KL weather and holiday calendars. Because minute-by-minute concert turnstile logs aren't publicly released, our event-surge and pedestrian-compliance model is pre-trained on Fruin/Greenshields physics-calibrated priors and designed to fine-tune automatically once an operator plugs in post-event AFC logs."*