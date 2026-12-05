# OrbitKL — Software Design Document (SDD)

## 1. High-Level System Architecture

OrbitKL uses a **Decoupled Headless-Optimization + Post-Report Playback** architecture. Optimization runs silently on the Python/C++ backend and streams progress via SSE; once finished, compact trajectory JSONs are stored and replayed at 60fps in the browser without requiring WebSockets.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│               FRONTEND (Nuxt 4.7.1 + Nuxt UI 4.13.1 + Pinia 4.1.0)      │
│  ┌──────────────────────┐   ┌───────────────────────┐   ┌────────────┐  │
│  │ Operator Command     │   │ MapLibre GL v6.20.0 + │   │ Attendee   │  │
│  │ Intake, SSE Stepper, │   │ Vanilla deck.gl 9.4.0 │   │ Mobile Web │  │
│  │ Report & Refine Chat │   │ (Post-Report Replay)  │   │ /go/[id]   │  │
│  └──────────┬───────────┘   └───────────▲───────────┘   └─────▲──────┘  │
└─────────────┼───────────────────────────┼─────────────────────┼─────────┘
              │ REST / SSE                │ PlaybackPayload JSON│ QR / REST
┌─────────────▼───────────────────────────┴─────────────────────┴─────────┐
│                  BACKEND API (Python 3.12/3.13 + FastAPI 0.165.1)       │
│                                                                         │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │ AI Strategist (LangGraph 1.2.25 + Gemini 4 Neon / Carbon)         │  │
│  │  Parse Scenario ─► Baseline ─► Optimize Loop (≤5) ─► Report Gen   │  │
│  └──────────────┬────────────────────────────────────▲───────────────┘  │
│                 │ Tool Call: run_sumo(params)        │ Bottleneck JSON  │
│  ┌──────────────▼────────────────────────────────────┴───────────────┐  │
│  │ Simulation Core: Eclipse SUMO via libsumo 1.28.0 (In-Process C++) │  │
│  │  • Pedestrians (striping model) + Rail + Buses + DRT Vans + Grab  │  │
│  │  • Marshal split ratios, one-way barricades, PDRM bus lanes       │  │
│  └──────────────▲────────────────────────────────────────────────────┘  │
│                 │ MLParameters (Surge, Walk Speed, Compliance, Load)    │
│  ┌──────────────┴────────────────────────────────────────────────────┐  │
│  │ 2-Model ML Parameterizer (LightGBM 4.7.0 + scikit-learn 1.9.1)    │  │
│  └──────────────▲────────────────────────────────────────────────────┘  │
└─────────────────┼───────────────────────────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────────────────────────┐
│                 DATA LAYER (Supabase / PostgreSQL)                      │
│  venues │ dispersal_nodes │ simulation_runs │ attendee_assignments      │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Verified Tech Stack (Pinned Latest Versions — Dec 2026)

### Frontend (`frontend/package.json`)
* **Framework:** `nuxt` `^4.7.1` (standard `app/` directory), `vue` `^3.5.46`, TypeScript
* **UI & Styling:** `@nuxt/ui` `^4.13.1` (Reka UI + Tailwind CSS v4), `@iconify-json/lucide` (explicitly installed for offline/reliable icons)
* **State Management:** `pinia` `^4.1.0`, `@pinia/nuxt` `^1.0.3`, `@vue/devtools-api` (required peer dep for Pinia 4)
* **Charts:** `nuxt-echarts` `^1.1.0`
* **Map & 3D Visualization:** `maplibre-gl` `^6.20.0` (ESM-only, WebGL2; configure Vite worker URL via `setWorkerUrl` + `maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`), `@deck.gl/core` `^9.4.0`, `@deck.gl/layers` `^9.4.0`, `@deck.gl/aggregation-layers` `^9.4.0`, `@deck.gl/maplibre` `^9.4.0` (`MapLibreOverlay` in pure Vanilla TypeScript—**NO React / NO `@deck.gl/react`**)

### Backend (`backend/pyproject.toml`)
* **Runtime:** Python `3.12` or `3.13`
* **API & Streaming:** `fastapi[standard]` `^0.165.1`, `uvicorn` `^0.55.0`, `pydantic` `^2.14.4`, `sse-starlette` `^3.6.0`
* **AI Orchestration:** `langgraph` `^1.2.25`, `langchain-google-genai` `^4.5.4`
  * Fast agent optimization loops: **`gemini-4-neon`**
  * Final Framework Report synthesis: **`gemini-4-carbon`**
* **Simulation Engine:** `eclipse-sumo` `^1.28.0`, `libsumo` `^1.28.0`, `sumolib` `^1.28.0` (standalone JuPedSim dropped)
* **Machine Learning:** `lightgbm` `^4.7.0`, `scikit-learn` `^1.9.1`, `pandas`, `pyarrow`, `joblib`, `holidays`
* **Database:** `supabase` `^2.34.1`

---

## 3. Core Component Design

### 3.1 Eclipse SUMO (`libsumo`) Multimodal & Marshal Simulation
SUMO runs headless in-process via `libsumo` on a pre-built KLCC OpenStreetMap network (`klcc.net.xml`):
* **LRT / MRT & Monorail:** Dedicated `rail_urban` edges with fixed GTFS headways, `personCapacity`, and platform waiting thresholds. Immune to road traffic (`traffic_sensitivity = 0.0`).
* **Event Shuttles & Regular RapidKL/GoKL Buses:** `bus` vehicles on KL street edges (impacted by road traffic unless assigned a PDRM bus lane via `libsumo.lane.setAllowed(lane_id, ["bus"])`). Shuttle fleet size is dynamically spawned per LangGraph scenario.
* **Rapid KL On-Demand Vans:** SUMO Taxi/DRT device configured for shared rides (`greedyShared`) with 6–10 pax van capacity at Outer Ring stops.
* **E-Hailing (Grab) & Taxis:** SUMO Taxi device constrained to Outer Ring geofenced pickup edges.
* **KTM Komuter / BRT:** `rail` edges with burst schedules (KTM) or dedicated `bus`-only lane edges (BRT).
* **Simulating Marshals & Barricades:**
  * One-way funnels & station closures: `libsumo.lane.setDisallowed()` and SUMO `rerouter` elements.
  * Marshal crowd-splitting: At venue exit gates, Python routes the compliant % (from ML `marshal_compliance_rate`) to LangGraph's target nodes, while the non-compliant % defaults to the nearest station (KLCC LRT).
* **Trajectory Recording:** Every 2 simulated minutes, the wrapper samples pedestrian cluster positions, edge density states (Green/Yellow/Red), node queue counts, and active marshal pins into a compact `PlaybackPayload` JSON.

### 3.2 LangGraph AI Strategist Workflow
Bounded stateful graph (`max_iterations = 5`) streaming SSE events:
1. **`parse_and_predict` Node:** Calls the 2-Model LightGBM layer on `EventIntake` to produce `MLParameters` and parses any natural-language edge cases into structured `SimScenarioConfig`.
2. **`run_baseline` Node:** Executes `libsumo` with selfish routing (0% marshal intervention) to capture baseline metrics and bottleneck frames.
3. **`optimize_dispersal` Node (`gemini-4-neon`):** Inspects baseline bottlenecks (e.g., *KLCC LRT saturated at min 14, Ampang Park queue 65m, buses stuck on Jln Ampang*). Proposes updated exit-gate split ratios, marshal checkpoint coordinates, barricade closures, and Outer Ring shuttle bus counts.
4. **`evaluate_and_loop` Conditional Edge:** Runs `libsumo` with the proposed plan. Loops back to `optimize_dispersal` if any station triggers an overload shutdown or `avg_commute_mins` improved by > 5% (up to 5 loops).
5. **`generate_report` Node (`gemini-4-carbon`):** Synthesizes the winning `SimResult` and edge-case runs into the structured **Dispersal Operations Framework Report** and saves both baseline + optimized `PlaybackPayload` records to Supabase.

### 3.3 Post-Report MapLibre + Vanilla deck.gl Visualizer
Inside a Nuxt 4 client-only component (`<ClientOnly>`), initialize `maplibre-gl` v6 with `MapLibreOverlay` (`interleaved: true`):
* **`PathLayer` + `HeatmapLayer`:** Sidewalk/corridor segments colored dynamically by crowd density (Green `< 50%`, Yellow `50–80%`, Red `> 80%`).
* **`ColumnLayer`:** 3D vertical queue towers at each `DispersalNode` rising proportionally to queue length, shifting Green → Yellow → Red → flashing `CLOSED`.
* **`IconLayer`:** Marshal, PDRM, and Barricade icons at recommended junctions with interactive tooltips.
* **`ScatterplotLayer`:** Animated crowd cohort particles moving along OSM corridors, color-coded by transport mode.

---

## 4. Database Schema (Supabase / PostgreSQL)

```sql
CREATE TABLE venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  exit_gates JSONB NOT NULL,          -- [{id, name, lat, lng, capacity_per_min}]
  ring_geometries JSONB NOT NULL      -- Inner Ring (800m) & Outer Ring (1.5km) GeoJSON
);

CREATE TABLE dispersal_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID REFERENCES venues(id) ON DELETE CASCADE,
  code TEXT NOT NULL,                 -- e.g., 'KJ10', 'PY22', 'SHUTTLE_B'
  name TEXT NOT NULL,
  mode TEXT NOT NULL,                 -- 'lrt_mrt' | 'monorail' | 'shuttle_bus' | 'public_bus' | 'ondemand_van' | 'ehailing' | 'ktm_brt'
  ring_zone TEXT NOT NULL,            -- 'inner' | 'outer'
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  max_queue_capacity INT NOT NULL,
  base_clearance_per_min INT NOT NULL,
  traffic_sensitivity FLOAT NOT NULL, -- 0.0 to 0.95
  is_scalable BOOLEAN DEFAULT FALSE
);

CREATE TABLE simulation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID REFERENCES venues(id),
  event_intake JSONB NOT NULL,
  ml_parameters JSONB NOT NULL,
  baseline_metrics JSONB NOT NULL,
  optimized_metrics JSONB NOT NULL,
  framework_report JSONB NOT NULL,    -- Structured Dispersal Operations Framework
  baseline_playback JSONB NOT NULL,   -- Sampled PlaybackPayload
  optimized_playback JSONB NOT NULL,  -- Sampled PlaybackPayload
  is_published BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE attendee_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID REFERENCES simulation_runs(id) ON DELETE CASCADE,
  destination_corridor TEXT NOT NULL,
  needs_accessibility BOOLEAN DEFAULT FALSE,
  assigned_node_code TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
```

---

## 5. FastAPI Endpoint Contract

| Method & Endpoint | Purpose |
| :--- | :--- |
| `GET /api/venues/{venue_id}` | Load KLCC venue metadata, exit gates, Inner/Outer ring GeoJSON, and `dispersal_nodes`. |
| `POST /api/runs/optimize/stream` | Accepts `EventIntake`. Streams SSE progress events during headless ML + LangGraph + `libsumo` optimization; emits final `run_id`, `framework_report`, and metrics. |
| `GET /api/runs/{run_id}` | Fetches full saved run including `framework_report`, `baseline_playback`, and `optimized_playback` for MapLibre/deck.gl replay. |
| `POST /api/runs/{run_id}/refine/stream` | Accepts `{ prompt: string }`. Re-runs LangGraph + `libsumo` with human-in-the-loop modifications via SSE and returns updated report + playback diff. |
| `POST /api/runs/{run_id}/publish` | Marks run as active and returns the `/go/{run_id}` QR URL. |
| `POST /api/attendee/{run_id}/assign` | Accepts `{ destination_corridor, needs_accessibility }`. Returns load-balanced Smart Exit Card matching AI split ratios + live multilingual alert banner. |