# OrbitKL — Coding Agent Implementation Spec & Repo Blueprint

## 1. Strict Engineering Guardrails for Coding Agent
1. **No React Anywhere:** Frontend is **Nuxt 4 (`^4.7.1`) + Vue 3 (`^3.5.46`) + TypeScript + Pinia (`^4.1.0`)**. Never install `@deck.gl/react` or `react-map-gl`. Use `@deck.gl/maplibre` (`MapLibreOverlay`) in pure Vanilla TypeScript inside `onMounted()`.
2. **MapLibre v6 Worker Config:** `maplibre-gl@^6.20.0` is ESM-only. Always configure the worker URL in Nuxt/Vite using `maplibregl.setWorkerUrl(workerUrl)` imported via `maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`.
3. **Pinia 4 Peer Dep & Icons:** Explicitly include `@vue/devtools-api` alongside `pinia@^4.1.0`, and `@iconify-json/lucide` alongside `@nuxt/ui@^4.13.1`.
4. **Gemini Models:** Never use deprecated `gemini-2.5-flash`. Use **`gemini-4-neon`** for fast LangGraph optimization loops and **`gemini-4-carbon`** for final Framework Report synthesis.
5. **No Live Map Streaming During Optimization:** Optimization runs completely headless (SSE progress stepper only). Only render MapLibre + deck.gl *after* the report is generated, playing back recorded `PlaybackPayload` JSON frames.
6. **Clean Minimalist UI:** Dark-mode command-center aesthetic using Nuxt UI v4 tokens. No gimmicky gradients; use crisp semantic colors for crowd density (`Green`, `Amber/Yellow`, `Red`) and clear typography.

---

## 2. Monorepo Directory Structure

```text
orbitkl/
├── docs/
│   ├── 01_PRD_SRS.md
│   ├── 02_SDD.md
│   ├── 03_CLAUDE_CODE_BLUEPRINT.md
│   └── 04_ML_DATA_TRAINING_SPEC.md
├── backend/
│   ├── pyproject.toml
│   ├── .env.example
│   ├── data/
│   │   ├── sumo/
│   │   │   ├── klcc.osm.xml
│   │   │   ├── klcc.net.xml
│   │   │   ├── klcc_transit.add.xml
│   │   │   └── klcc.sumocfg
│   │   ├── ml_models/
│   │   │   ├── model_a_baseline_load.joblib
│   │   │   ├── model_b_event_behavior.joblib
│   │   │   └── eval_metrics.json
│   │   └── seed_klcc_nodes.json
│   └── app/
│       ├── main.py
│       ├── config.py
│       ├── schemas/
│       │   ├── intake.py
│       │   ├── simulation.py
│       │   └── report.py
│       ├── ml/
│       │   ├── train.py
│       │   └── predictor.py
│       ├── sim/
│       │   ├── base.py
│       │   ├── sumo_runner.py        # Eclipse SUMO via libsumo 1.28.0
│       │   └── fast_fallback.py      # Deterministic mesoscopic fallback if SUMO fails
│       ├── agent/
│       │   ├── state.py
│       │   ├── graph.py              # LangGraph 1.2.25 workflow
│       │   └── prompts.py
│       └── api/
│           ├── venues.py
│           ├── runs.py               # REST + SSE endpoints
│           └── attendee.py           # Load-balanced QR assignment
└── frontend/
    ├── package.json
    ├── nuxt.config.ts
    └── app/                          # Nuxt 4 standard app/ directory
        ├── app.vue
        ├── assets/css/main.css
        ├── stores/
        │   └── orbitStore.ts
        ├── pages/
        │   ├── index.vue             # Operator Command Center
        │   └── go/[runId].vue        # Zero-Install Attendee Mobile Web View
        └── components/
            ├── IntakeForm.vue
            ├── OptimizationStepper.vue
            ├── FrameworkReport.vue
            ├── RefinePromptBar.vue
            ├── SimulationMap.vue     # MapLibre v6 + Vanilla deck.gl 9.4.0
            ├── SplitScreenRace.vue   # Baseline vs Optimized comparison
            └── QrPublishModal.vue
```

---

## 3. Shared Pydantic Contracts (`backend/app/schemas/`)

```python
from pydantic import BaseModel, Field
from typing import Literal

class DemographicMix(BaseModel):
    youth_pct: float = Field(ge=0, le=100, default=65.0)
    families_pct: float = Field(ge=0, le=100, default=25.0)
    elderly_oku_pct: float = Field(ge=0, le=100, default=10.0)

class EventIntake(BaseModel):
    venue_id: str = "klcc-park"
    crowd_size: int = Field(ge=1000, le=150000, default=50000)
    event_type: Literal["concert", "countdown", "rally", "festival"] = "countdown"
    event_end_time: str = "00:00"
    weather: Literal["clear", "light_rain", "heavy_rain", "extreme_heat"] = "clear"
    demographics: DemographicMix = DemographicMix()
    origin_corridors: dict[str, float] = {
        "pj_subang_kj": 0.40,
        "kepong_putrajaya_py": 0.30,
        "kl_sentral_hub": 0.20,
        "ehailing_local": 0.10,
    }
    custom_prompt: str | None = None

class MarshalPin(BaseModel):
    id: str
    role: Literal["marshal", "pdrm", "barricade"]
    lat: float
    lng: float
    headcount: int
    instruction: str

class NodeTickState(BaseModel):
    code: str
    lat: float
    lng: float
    queue_count: int
    wait_mins: float
    status: Literal["green", "yellow", "red", "closed"]

class EdgeDensity(BaseModel):
    path: list[list[float]]   # [[lng, lat], ...]
    density_level: Literal["green", "yellow", "red"]

class TickFrame(BaseModel):
    minute: int
    cleared_total: int
    queued_total: int
    nodes: list[NodeTickState]
    edges: list[EdgeDensity]
    agents: list[list[float]] # [[lng, lat, mode_id], ...]

class PlaybackPayload(BaseModel):
    duration_mins: int
    marshals: list[MarshalPin]
    frames: list[TickFrame]
```

---

## 4. KLCC Seed Nodes & SUMO Setup Commands

### Install & Prepare KLCC OSM Network
```bash
pip install eclipse-sumo==1.28.0 libsumo==1.28.0 sumolib==1.28.0
# Convert downloaded KLCC OSM extract to SUMO pedestrian + transit network
netconvert --osm-files backend/data/sumo/klcc.osm.xml \
  --output-file backend/data/sumo/klcc.net.xml \
  --sidewalks.guess true --crossings.guess true \
  --tls.guess true --ramps.guess true
```

### Seeded KLCC `dispersal_nodes`
| Code | Name | Mode | Ring | Max Queue | Base Clearance (/min) | Traffic Sensitivity | Scalable |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `KJ10` | KLCC LRT | `lrt_mrt` | `inner` | 1,800 | 280 | `0.0` | `false` |
| `KJ09` | Ampang Park LRT/MRT | `lrt_mrt` | `inner` | 2,400 | 420 | `0.0` | `false` |
| `PY21` | Persiaran KLCC MRT | `lrt_mrt` | `inner` | 2,200 | 360 | `0.0` | `false` |
| `PY22` | Conlay MRT | `lrt_mrt` | `inner` | 2,200 | 360 | `0.0` | `false` |
| `MR07` | Raja Chulan Monorail | `monorail` | `inner` | 650 | 110 | `0.0` | `false` |
| `SHUTTLE_B` | Outer Ring Shuttle Bay B (Jln Tun Razak) | `shuttle_bus` | `outer` | 1,200 | 150 | `0.65` | `true` |
| `VAN_C` | Outer Ring On-Demand Van Zone (OKU/Family) | `ondemand_van` | `outer` | 300 | 45 | `0.75` | `true` |
| `GRAB_D` | Satellite Grab Pickup Zone (1.2km Perimeter) | `ehailing` | `outer` | 500 | 60 | `0.90` | `false` |

---

## 5. Recommended 7-Step Build Order
1. **Scaffold Monorepo & Dependencies:** Init `backend/` (`pyproject.toml`) and `frontend/` (`nuxt@4.7.1`, `@nuxt/ui@4.13.1`, `pinia@4.1.0`, `maplibre-gl@6.20.0`, `@deck.gl/*@9.4.0`).
2. **Train ML Models:** Run `backend/app/ml/train.py` pulling `data.gov.my` Parquet + Open-Meteo weather to save `.joblib` artifacts and `eval_metrics.json`.
3. **Build Simulation Core:** Implement `BaseSimulator`, `SumoRunner` (`libsumo`), and `FastFallbackSimulator` (identical `PlaybackPayload` output so UI work is never blocked).
4. **Wire LangGraph Agent + FastAPI SSE:** Build the 4-node graph (`gemini-4-neon` / `gemini-4-carbon`) and `/api/runs/optimize/stream` + `/api/runs/{id}/refine/stream`.
5. **Build Operator Dashboard & Report UI:** Intake form, SSE progress stepper, Dispersal Framework Report view, and Refine chat bar.
6. **Build Post-Report MapLibre + deck.gl Visualizer:** `SimulationMap.vue` with Green/Yellow/Red corridors, 3D `ColumnLayer` queues, `IconLayer` marshals, and `SplitScreenRace.vue`.
7. **Build QR Attendee Web View & Golden Demo Cache:** Implement `/go/[runId].vue` and pre-cache 2 hero KLCC runs in Supabase for instant demo resilience.