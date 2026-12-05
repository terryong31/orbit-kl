export interface PlaceCandidate {
  name: string
  lat: number
  lng: number
  category: string
}

export interface ExitGate {
  id: string
  name: string
  lat: number
  lng: number
  capacity_per_min: number
}

export interface DispersalNode {
  id?: string
  code: string
  name: string
  mode: 'lrt_mrt' | 'monorail' | 'shuttle_bus' | 'public_bus' | 'ondemand_van' | 'ehailing' | 'ktm_brt' | 'private_car'
  ring_zone: 'inner' | 'outer'
  lat: number
  lng: number
  distance_m?: number
  max_queue_capacity: number
  base_clearance_per_min: number
  traffic_sensitivity: number
  is_scalable: boolean
  corridor_tags?: string[]
  walking_minutes_from_center?: number
  ride_to_name?: string | null
  ride_to_lat?: number | null
  ride_to_lng?: number | null
  ride_mins?: number | null
  ride_path?: [number, number][] | null
}

export interface Venue {
  id: string
  slug: string
  name: string
  center_lat: number
  center_lng: number
  default_corridors: Record<string, number>
  exit_gates: ExitGate[]
  ring_geometries: {
    inner_ring: GeoJSON.Feature
    outer_ring: GeoJSON.Feature
  }
  nodes: DispersalNode[]
}

export interface DemographicMix {
  youth_pct: number
  families_pct: number
  elderly_oku_pct: number
}

export interface EventIntake {
  venue_id: string
  venue_name?: string | null
  venue_lat?: number | null
  venue_lng?: number | null
  crowd_size: number
  event_type: 'concert' | 'countdown' | 'rally' | 'festival'
  event_end_time: string
  weather: 'clear' | 'light_rain' | 'heavy_rain' | 'extreme_heat'
  demographics: DemographicMix
  origin_corridors: Record<string, number>
  incentive_enabled: boolean
  voucher_budget_rm: number
  partner_brands: string[]
  custom_prompt: string | null
}

export interface EventIntakeForm {
  venue_id: string
  venue_name: string | null
  venue_lat: number | null
  venue_lng: number | null
  crowd_size: number | null
  event_type?: 'concert' | 'countdown' | 'rally' | 'festival'
  event_end_time: string
  weather?: 'clear' | 'light_rain' | 'heavy_rain' | 'extreme_heat'
  demographics: DemographicMix
  origin_corridors: Record<string, number>
  incentive_enabled: boolean
  voucher_budget_rm: number
  partner_brands: string[]
  custom_prompt: string | null
}

export interface MLParameters {
  background_load_by_node: Record<string, number>
  od_corridor_weights: Record<string, number>
  peak_outflow_pax_per_min: number
  surge_duration_mins: number
  effective_walk_speed_mps: number
  marshal_compliance_rate: number
  clearance_multiplier: number
}

export interface MarshalPin {
  id: string
  role: 'marshal' | 'pdrm' | 'barricade'
  lat: number
  lng: number
  headcount: number
  instruction: string
  location_name?: string | null
  target_codes?: string[]
  start_offset_mins?: number
}

export interface NodeTickState {
  code: string
  lat: number
  lng: number
  queue_count: number
  wait_mins: number
  status: 'green' | 'yellow' | 'red' | 'controlled' | 'closed'
  walking?: number
}

export interface EdgeDensity {
  path: [number, number][]
  density_level: 'green' | 'yellow' | 'red'
}

export interface TickFrame {
  minute: number
  cleared_total: number
  queued_total: number
  nodes: NodeTickState[]
  edges: EdgeDensity[]
  agents: [number, number, number][]
  redirects?: { from: string; to: string }[]
  held_in_venue?: number
}

export interface LiveControlEvent {
  minute: number
  kind: 'redirect' | 'resume' | 'pace' | 'released'
  from?: string
  to?: string
  load_pct?: number
  projected_pct?: number
  rate?: number
  held?: number
}

export interface PlaybackPayload {
  duration_mins: number
  marshals: MarshalPin[]
  frames: TickFrame[]
  events?: LiveControlEvent[]
}

export interface SimMetrics {
  engine: 'libsumo' | 'fast_fallback'
  scenario_name: string
  total_crowd: number
  cleared_within_window: number
  clearance_time_mins: number
  avg_wait_mins: number
  max_queue_pax: number
  overloaded_nodes: string[]
  closed_nodes: string[]
  road_congestion_pct: number
  node_splits: Record<string, number>
  node_wait_mins: Record<string, number>
  shuttle_buses_deployed: number
  vans_deployed: number
  marshal_headcount: number
}

export interface ExitGateSplit {
  gate_id: string
  gate_name: string
  target_node_code: string
  target_node_name: string
  split_pct: number
  corridor_focus: string
  rationale: string
}

export interface StaffingItem {
  checkpoint_id: string
  role: 'marshal' | 'pdrm' | 'barricade' | 'shuttle_staging'
  location_name: string
  lat: number
  lng: number
  headcount: number
  action: string
}

export interface ContingencyPlaybook {
  id: string
  trigger_event: string
  severity: 'high' | 'critical' | 'medium'
  simulated_impact: string
  fallback_action: string
  clearance_delta_mins: number
  standby_fleet: string
}

export interface ProofDelta {
  metric: string
  baseline_value: string
  optimized_value: string
  delta_label: string
}

export interface MultilingualTemplate {
  channel: 'jumbo_led' | 'pa_announcement' | 'mobile_push'
  en: string
  bm: string
  zh: string
}

export interface RouteIncentive {
  node_code: string
  node_name: string
  brand: string
  amount_rm: number
  tier_label: string
  walk_mins: number
  estimated_wait_mins: number
  target_split_pct: number
  reason: string
}

export interface IncentiveProgramSummary {
  enabled: boolean
  max_voucher_rm: number
  compliance_base_pct: number
  compliance_boosted_pct: number
  estimated_redemptions: number
  estimated_budget_rm: number
  tiers: RouteIncentive[]
}

export interface DispersalFrameworkReport {
  executive_summary: string
  strategy_headline: string
  executive_plan: ExitGateSplit[]
  staffing_and_fleet: Record<string, any>
  staffing_checklist: StaffingItem[]
  contingency_matrix: ContingencyPlaybook[]
  visual_proof_deltas: ProofDelta[]
  signage_and_pa_kit: MultilingualTemplate[]
  incentive_program?: IncentiveProgramSummary | null
  scenario_changes?: string[]
  real_check?: RealNightCheck | null
  network_nodes?: Partial<DispersalNode>[]
}

export interface AlertBanner {
  severity: 'info' | 'warning' | 'critical'
  title_en: string
  title_bm: string
  title_zh: string
  message_en: string
  message_bm: string
  message_zh: string
  updated_at?: string | null
}

export interface SimulationRunRecord {
  id: string
  venue_id: string
  venue_slug: string
  venue_name: string
  event_intake: EventIntake
  ml_parameters: MLParameters
  baseline_metrics: SimMetrics
  optimized_metrics: SimMetrics
  framework_report: DispersalFrameworkReport
  baseline_playback: PlaybackPayload
  optimized_playback: PlaybackPayload
  is_published: boolean
  active_alert?: AlertBanner | null
  is_golden_demo: boolean
  created_at: string
}

export interface StepperLogItem {
  id: string
  type: 'step' | 'iteration' | 'complete' | 'error'
  step?: string
  title: string
  detail: string
  model?: string
  timestamp: string
}

export interface SmartExitComparisonItem {
  node_code: string
  node_name: string
  mode: string
  walk_mins: number
  wait_mins: number
  total_mins: number
  status: 'green' | 'yellow' | 'red' | 'controlled' | 'closed'
  note: string
}

export interface VoucherReward {
  brand: string
  amount_rm: number
  voucher_code: string
  spot_name: string
  headline_en: string
  headline_bm: string
  headline_zh: string
}

export interface SmartExitCard {
  run_id: string
  venue_name: string
  destination_corridor: string
  needs_accessibility: boolean
  recommended_gate: string
  recommended_node_code: string
  recommended_node_name: string
  recommended_mode: string
  ride_to_name?: string | null
  ride_mins?: number | null
  ring_zone: string
  walk_mins: number
  wait_mins: number
  total_mins: number
  time_saved_mins: number
  walking_path: [number, number][]
  walking_instructions: Record<string, string>
  default_comparison: SmartExitComparisonItem
  recommended_comparison: SmartExitComparisonItem
  voucher_reward?: VoucherReward | null
  active_alert: AlertBanner
}

export interface ExtractedFieldHighlight {
  field: string
  value: string
  source: 'extracted' | 'inferred' | 'default'
}

export interface DraftExtractionResponse {
  source_filename: string
  extraction_method: string
  extraction_summary: string
  intake: EventIntake
  highlights: ExtractedFieldHighlight[]
  assumptions: string[]
  preview_venue: Venue
}

export interface WayfindingRoute {
  index: number
  code: string
  name: string
  modeGroup: 'rail' | 'shuttle' | 'oku_grab'
  modeLabel: string
  lat: number
  lng: number
  path: [number, number][]
  startGateName: string
  sharePct: number
  peopleCount: number
  walkMins: number
  waitMins: number
  baselineWaitMins: number
  waitSavedMins: number
  isBottleneck: boolean
  liveQueue: number
  maxCapacity: number
  liveStatus: 'green' | 'yellow' | 'red' | 'closed'
  flowIntensity: number
  voucherRm: number
  voucherBrand: string
  voucherReason: string
}

export interface RealNightCheck {
  event: string
  date: string
  weekday: string
  attendance: number
  attendance_note: string
  end_note: string
  weather_note: string
  rail_exits: number
  rail_share: number
  model_rail_share_uncalibrated: number
  road_split_assumption: Record<string, number>
  dataset: string
  stations: {
    station: string
    code: string
    node: string
    trips_on_night: number
    trips_normal_day: number
    extra_trips: number
  }[]
  sources: { label: string; url: string }[]
}
