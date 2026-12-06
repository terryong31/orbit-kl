import type { PlaybackPayload, TickFrame } from '~/types/orbit'
import type { Station } from '~/composables/usePlanModel'

/** The origin of public/data/bukit_jalil_osm.json */
export const OSM_ORIGIN: [number, number] = [3.05467, 101.69117]

const peak = { queue: 0, queueAt: 0, wait: 0, waitAt: 0, limitedAt: null, closed: false }

export function station(over: Partial<Station> & Pick<Station, 'code' | 'lat' | 'lng'>): Station {
  return {
    num: 1,
    name: over.code,
    mode: 'lrt_mrt',
    modeLabel: 'LRT / MRT',
    walkMins: 8,
    capacity: 2400,
    clearPerMin: 100,
    rideTo: null,
    pathPlan: [],
    pathNone: [],
    plannedPct: 0,
    plannedPeople: 0,
    defaultPct: 0,
    gateName: '',
    voucherRm: 0,
    voucherBrand: '',
    peak: { plan: { ...peak }, none: { ...peak } },
    ...over,
  }
}

export const GATES = [
  { id: 'gate_n', name: 'Gate North — Bukit Jalil LRT Plaza', lat: 3.0574, lng: 101.6916, capacity_per_min: 550 },
  { id: 'gate_s', name: 'South Gate (Stadium Nasional Bukit Jalil)', lat: 3.0518, lng: 101.6914, capacity_per_min: 500 },
]

export function frame(minute: number, over: Partial<TickFrame> = {}): TickFrame {
  return {
    minute,
    cleared_total: 0,
    queued_total: 0,
    nodes: [],
    edges: [],
    agents: [],
    redirects: [],
    held_in_venue: 0,
    ...over,
  }
}

export function playback(frames: TickFrame[], duration = frames[frames.length - 1]?.minute ?? 0): PlaybackPayload {
  return { duration_mins: duration, marshals: [], frames, events: [] }
}
