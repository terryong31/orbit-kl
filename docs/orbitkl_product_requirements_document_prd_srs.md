# OrbitKL — Product Requirements Document (PRD / SRS)

## 1. Product Overview
* **Product Name:** OrbitKL (Post-Event Multimodal Transit Dispersal Digital Twin)
* **Problem Statement:** During mega-events in Kuala Lumpur (e.g., KLCC New Year's Eve Countdown, Bukit Jalil concerts, National Day), attendees default to "selfish routing"—flooding the single closest rail station (e.g., KLCC LRT). This triggers emergency shutter closures, forces unguided crowds to walk to adjacent stations, and causes cascading gridlock across the surrounding rail and road network.
* **Solution:** A pre-event and live-ops **Multimodal Crowd Dispersal Simulator & AI Strategist** that uses Machine Learning to forecast transit clearance and crowd behavior, runs headless multi-scenario physics simulations in **Eclipse SUMO**, and uses a **LangGraph AI Agent** to stress-test edge cases (station closures, tropical rain, non-compliant crowds) to output an actionable **Dispersal Operations Framework Report**, an interactive post-report **2D/3D Map Visualization**, and a **Zero-Install Attendee Mobile Web View** via dynamic QR code.

---

## 2. Target Users & Dual Interfaces
1. **Operator Command Center (`/`):**
   * **Primary Users (MVP):** Event Operations Managers & Venue Operators (KLCC, Stadium Nasional Bukit Jalil) planning barricade layouts, marshal headcount, signage, and shuttle bus staging.
   * **Secondary Users (Phase 2):** Transit Operators (Prasarana / Rapid Rail) and City Command Centres (DBKL / PDRM).
2. **Attendee Mobile Web View (`/go/[eventId]`):**
   * **Primary Users:** Event attendees leaving the venue at night on congested mobile networks.
   * **Access Method:** Zero-install mobile-responsive web route accessed via a dynamic QR code displayed on venue jumbo LED screens, e-tickets, and exit banners.

---

## 3. Supported Multimodal Dispersal Options & Perimeter Staging

OrbitKL orchestrates dispersal using **Perimeter Staging**:
* **Inner Ring (0–800m):** Rail-only backbone (LRT/MRT/Monorail), completely immune to road gridlock.
* **Outer Ring (1.0–1.5km):** Dedicated Shuttle Bus Bays, Rapid KL On-Demand Van zones, and Satellite E-Hailing (Grab) Pickup Zones placed *outside* the immediate red traffic cordon.

| Transport Mode | Capacity Profile | Road Traffic Sensitivity | Strategic Role in Dispersal |
| :--- | :--- | :--- | :--- |
| **LRT / MRT** | Very High (fixed headway) | None (`0.0`) | **Inner Ring Backbone.** Absorb majority of crowd split proportionally across multiple lines aligned with attendee destination directions. |
| **Monorail** | Low–Medium | None (`0.0`) | **Overflow Valve.** Smaller trains and platforms; strictly capped at 10–15% overflow to prevent rapid saturation. |
| **Event Shuttle / Feeder Buses** | Medium (Scalable fleet) | Moderate–High (`0.6–0.8`) | **Dynamic Outer-Ring Relief.** Staged at outer perimeter bays or PDRM-escorted bus lanes to ferry crowds to major hubs (e.g., KL Sentral, Titiwangsa). |
| **Regular Public Buses (RapidKL / GoKL)** | Low–Medium | High (`0.8`) | **Secondary Perimeter Feeder.** Utilized at stops located 1+ km outside the immediate jam cordon. |
| **Rapid KL On-Demand / Micro-Transit Vans** | Low (Scalable) | High (`0.8`) | **Priority & Accessibility Relief.** Targeted for elderly/OKU/family demographics at outer-ring pickup points. |
| **E-Hailing (Grab) & Taxis** | Low per vehicle | Severe (`0.95`) | **Satellite Pickup Zones.** Geofenced pickup bays placed 15–20 mins walk away *outside* the red traffic cordon. |
| **KTM Komuter / BRT** *(Venue-dependent)* | High (bursts) / Medium (dedicated lane) | None (`0.0`) | **Corridor Clearing.** Synced batch-release for KTM; traffic-immune busway for BRT. |

---

## 4. Operator Workflow & Functional Requirements (SRS)

### Stage 1: Event Intake & Configuration (`FR-1`)
* **FR-1.1:** Operators shall input event metadata via a structured intake form:
  * **Location / Venue Preset** (default: KLCC Park bounding box with Inner/Outer Ring nodes)
  * **Expected Crowd Size** (e.g., 10,000–100,000 pax)
  * **Event Type** (Concert, Countdown, National Rally, Street Festival)
  * **Demographic Mix** (% Youth, % Families, % Elderly/OKU)
  * **Origin Areas & Transport Modes** (where public transport attendees are heading home, e.g., PJ/Subang via Kelana Jaya Line, Kepong/Putrajaya via Putrajaya Line, KL Sentral, Grab)
  * **Custom Natural-Language Ideas / Edge Cases** (optional initial prompt from the operator)

### Stage 2: Headless Multi-Scenario Optimization (`FR-2`)
* **FR-2.1:** Upon submission, the backend shall run the **ML Parameterizer** + **LangGraph AI Strategist** + **Eclipse SUMO (`libsumo`)** completely headless (no live map rendering during optimization).
* **FR-2.2:** The frontend shall display a clean SSE progress stepper showing live agent reasoning (e.g., *"Running baseline → Stress-testing KLCC LRT shutdown → Adjusting Conlay MRT split & Outer Shuttle fleet → Synthesizing Framework Report"*).
* **FR-2.3:** The AI Strategist shall automatically stress-test KL-specific edge cases:
  * **Transport Failures:** Emergency station shutter closure (KLCC LRT), rail headway delay (+5 mins), fare-gate bottleneck, inner-ring road gridlock.
  * **Weather:** Sudden tropical thunderstorm (cuts walking speed 20–30%, forces crowds to covered walkways like KLCC–Pavilion bridge, spikes Grab demand) and extreme heat/humidity.
  * **Disasters & Safety:** Flash flood blocking underpasses/roads, medical emergency in a packed queue, panic/contraflow clearance.
  * **Human Behavior:** Non-compliance (20–30% ignoring marshals), urgent non-event commuters refusing detours, stroller/OKU bottlenecks.

### Stage 3: Dispersal Operations Framework Report (`FR-3`)
Once optimization completes, the system shall generate a structured, exportable **Dispersal Framework Report** containing:
* **FR-3.1 Executive Dispersal Plan:** Exact proportional crowd-split percentages per exit gate and target transport node, aligned with attendee destination corridors.
* **FR-3.2 Staffing & Fleet Checklist:** Exact marshal/RELA/PDRM headcount, street-junction checkpoint coordinates, one-way barricade layouts, and recommended Outer-Ring shuttle bus fleet size.
* **FR-3.3 Contingency Matrix ("If Edge Case A / B / C Happens"):** Pre-simulated fallback playbooks (e.g., *"If KLCC LRT shuts at 12:10 AM → open Gate C one-way funnel to Conlay MRT and dispatch 6 standby buses to Outer Bay B"*).
* **FR-3.4 Visual Proof Deltas:** Quantified before/after metrics (e.g., *"Diverting 35% from Point A to Point B cuts Jalan Ampang congestion by 24% and average boarding time from 68 mins to 31 mins"*).
* **FR-3.5 Signage & PA Kit:** Ready-to-deploy directional signage copy and multilingual PA/mobile alert templates (BM / EN / ZH).

### Stage 4: Post-Report Interactive Visualization (`FR-4`)
* **FR-4.1:** Only *after* the report is generated, the dashboard reveals the interactive **MapLibre GL JS + deck.gl** playback viewer showing recorded simulation trajectories.
* **FR-4.2 Visual Encoding:**
  * **Crowd Density Levels:** Streets and plazas dynamically colored **Green** (< 50% capacity, free-flowing), **Yellow/Amber** (50–80%, slowing), and **Red** (> 80%, bottleneck/crush risk).
  * **Station & Bay Queues:** Rising 3D vertical towers shifting Green → Yellow → Red → flashing `CLOSED` on saturation.
  * **Marshals & Barricades:** Distinct map icons at recommended junctions; hovering/clicking shows exact deployment orders.
* **FR-4.3 Side-by-Side Split-Screen Race:** Toggleable comparison running **Baseline (Uncontrolled)** vs. **AI-Optimized** on the same timeline scrubber (`1x / 5x / 20x` playback speed).

### Stage 5: Human-in-the-Loop Prompt-to-Refine (`FR-5`)
* **FR-5.1:** Operators shall be able to type natural-language modifications (e.g., *"What if we add 8 more shuttle buses and make the KLCC–Pavilion walkway one-way?"*).
* **FR-5.2:** LangGraph shall re-run `libsumo` with the new constraints, update the Framework Report, and refresh the Map Playback with before/after diffs.

### Stage 6: Consumer / Attendee Mobile Web View (`FR-6`)
* **FR-6.1 Publish & Dynamic QR:** Operators click **"Publish Plan & Generate QR"** to push the active dispersal plan to `/go/[eventId]`.
* **FR-6.2 1-Tap Direction Selector:** Attendees select where they are heading (e.g., *PJ / Subang*, *Kepong / Putrajaya*, *KL Sentral*, *Grab*) + an optional *"Need shorter walk / OKU / Stroller"* toggle.
* **FR-6.3 Load-Balanced Smart Exit Card:** The backend assigns attendees proportionally to match the AI's split ratios and displays a clear trade-off proof:
  * 🔴 **KLCC LRT:** 5 min walk + 65 min wait *(Shutter Closed / Severe Crowd)*
  * 🟢 **Conlay MRT (Recommended for you):** 16 min walk + 10 min wait *(Get home ~44 mins faster)*
* **FR-6.4 Walking Route & Live Multilingual Alert Banner:** Lightweight walking path from exit gate to assigned node + live BM/EN/ZH incident banner that updates dynamically if the operator publishes a contingency shift.

---

## 5. Non-Functional Requirements
* **Simulation Speed:** Headless multi-scenario optimization (5–8 `libsumo` runs) must complete within **15–25 seconds** with continuous SSE progress updates.
* **Playback Smoothness:** Client-side map playback must run at **60fps** using pre-recorded JSON trajectory frames (no live WebSocket bottlenecks).
* **Explainability:** Every AI recommendation and congestion percentage must trace directly to `libsumo` physics outputs.
* **Demo Reliability:** Pre-cached "Golden Demo" runs in Supabase ensure instant fallback if external APIs or venue WiFi degrade during judging.