// Mock live model for the PoC. Plausible numbers that move with the night clock and with check-ins.
import type { BoardStation, Checkpoint, Destination, LineCode, Option, RouteStep, Status } from '~~/shared/types'
import destinationsJson from '../data/destinations.json'
import routesJson from '../data/routes.json'
import stadiumJson from '../data/stadium.json'

export const destinations = destinationsJson as Destination[]
type RouteData = { coords: [number, number][]; distance: number; duration: number; steps: RouteStep[] }
const routes = routesJson as Record<string, RouteData>

// Gates sit on the edge of the stadium outline from OpenStreetMap (way 24691651)
const G = stadiumJson.gates as Record<'A' | 'B' | 'C' | 'D', [number, number]>
export const STADIUM_OUTLINE = stadiumJson.outline as [number, number][]
export const GATES = {
  A: { id: 'A', name: 'Gate A', side: 'North', lat: G.A[0], lng: G.A[1] },
  B: { id: 'B', name: 'Gate B', side: 'East', lat: G.B[0], lng: G.B[1] },
  C: { id: 'C', name: 'Gate C', side: 'South', lat: G.C[0], lng: G.C[1] },
  D: { id: 'D', name: 'Gate D', side: 'West', lat: G.D[0], lng: G.D[1] },
} as const
export type GateId = keyof typeof GATES

interface StationDef {
  code: string
  name: string
  line: LineCode
  sp: number
  gate: GateId
  route: string
  mode: 'walk' | 'shuttle'
  walkMin: number
  peak: number
  tPeak: number
  boardPerMin: number
  lat: number
  lng: number
}

export const STATIONS: StationDef[] = [
  { code: 'SP17', name: 'Bukit Jalil', line: 'SP', sp: 17, gate: 'A', route: 'A-SP17', mode: 'walk', walkMin: 6, peak: 9000, tPeak: 18, boardPerMin: 170, lat: 3.058196, lng: 101.692125 },
  { code: 'SP18', name: 'Sri Petaling', line: 'SP', sp: 18, gate: 'D', route: 'D-SP18', mode: 'walk', walkMin: 14, peak: 1500, tPeak: 28, boardPerMin: 150, lat: 3.061445, lng: 101.687074 },
  { code: 'SP15', name: 'Bandar Tasik Selatan', line: 'SP', sp: 15, gate: 'C', route: 'C-SP15', mode: 'shuttle', walkMin: 2, peak: 900, tPeak: 30, boardPerMin: 120, lat: 3.076058, lng: 101.711107 },
]

/** People who committed to a route in the app, per station. Each one stands in for a group of fellow app users. */
export const commits: Record<string, number> = { SP17: 0, SP18: 0, SP15: 0 }
const PEOPLE_PER_COMMIT = 25

const bump = (t: number, peak: number, tPeak: number) => {
  if (t < -5) return peak * 0.02
  const x = (t + 5) / (tPeak + 5)
  return peak * Math.max(0.02, x * Math.exp(1 - x))
}

/** Small, smooth movement so the board feels live */
const jitter = (seed: number) => 1 + 0.04 * Math.sin(Date.now() / 9000 + seed * 1.7) + 0.02 * Math.sin(Date.now() / 3100 + seed)

export function queueAt(s: StationDef, t: number, live = true) {
  const i = STATIONS.indexOf(s)
  const moved = (commits.SP18 + commits.SP15) * PEOPLE_PER_COMMIT
  let q = bump(t, s.peak, s.tPeak)
  if (s.code === 'SP17') q = Math.max(q * 0.05, q - moved)
  else q += (commits[s.code] || 0) * PEOPLE_PER_COMMIT
  return Math.max(0, Math.round(q * (live ? jitter(i) : 1)))
}

export const waitFor = (s: StationDef, q: number) => Math.round(q / s.boardPerMin)
export const statusFor = (wait: number): Status => (wait < 10 ? 'quiet' : wait < 25 ? 'okay' : 'busy')

export function boardStation(s: StationDef, t: number): BoardStation {
  const q = queueAt(s, t)
  const before = queueAt(s, t - 3, false)
  const wait = waitFor(s, q)
  return {
    code: s.code,
    name: s.name,
    line: s.line,
    gate: s.gate,
    walkMin: s.walkMin,
    queue: q,
    waitMin: wait,
    status: statusFor(wait),
    trend: q > before * 1.05 ? 'rising' : q < before * 0.95 ? 'falling' : 'steady',
    lat: s.lat,
    lng: s.lng,
  }
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const spStations = destinations.filter((d) => d.sp)

/** Minutes on the train from a boarding station to the destination, and where to change */
export function ride(board: StationDef, dest: Destination): { rideMin: number; transfer?: string } {
  const perStop = 2.3
  if (dest.sp) return { rideMin: Math.max(0, Math.round(Math.abs(dest.sp - board.sp) * perStop)) }
  const bts = spStations.find((d) => d.sp === 15)!
  if (dest.lines.includes('KTM')) {
    const toBts = Math.abs(board.sp - 15) * perStop
    const ktm = (km(bts, dest) * 1.3) / 0.75 + 8
    return { rideMin: Math.round(toBts + ktm + (board.sp === 15 ? 0 : 5)), transfer: board.sp === 15 ? undefined : 'Bandar Tasik Selatan (KTM)' }
  }
  const hub = spStations.reduce((best, d) => (km(d, dest) < km(best, dest) ? d : best), spStations[0]!)
  return {
    rideMin: Math.round(Math.abs(hub.sp! - board.sp) * perStop + 6 + (km(hub, dest) * 1.3) / 0.6),
    transfer: hub.name,
  }
}

function pointAlong(coords: [number, number][], frac: number): [number, number] {
  let total = 0
  const seg: number[] = []
  for (let i = 1; i < coords.length; i++) {
    const d = km({ lng: coords[i - 1]![0], lat: coords[i - 1]![1] }, { lng: coords[i]![0], lat: coords[i]![1] })
    seg.push(d)
    total += d
  }
  let goal = total * frac
  for (let i = 0; i < seg.length; i++) {
    if (goal <= seg[i]!) {
      const f = goal / seg[i]!
      const a = coords[i]!
      const b = coords[i + 1]!
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    }
    goal -= seg[i]!
  }
  return coords[coords.length - 1]!
}

export function checkpointsFor(optionId: Option['id'], s: StationDef, stayMinute?: number): Checkpoint[] {
  const r = routes[s.route]!
  const first = r.coords[0]!
  const last = r.coords[r.coords.length - 1]!
  const gate = GATES[s.gate]
  if ((optionId === 'recommended' || optionId === 'quieter') && s.code === 'SP18') {
    const mid = pointAlong(r.coords, 0.55)
    return [
      { id: 'cp-d-gate', label: 'Gate D', place: 'Inside the west exit', lat: gate.lat, lng: gate.lng, legMin: 0 },
      { id: 'cp-d-barat', label: 'Jalan Barat', place: 'Marshal point on the walkway', lat: mid[1], lng: mid[0], legMin: 7 },
      { id: 'cp-sp18', label: 'Sri Petaling station', place: 'Entrance A, by the ticket gates', lat: last[1], lng: last[0], legMin: 7 },
    ]
  }
  if ((optionId === 'recommended' || optionId === 'quieter') && s.code === 'SP15') {
    return [
      { id: 'cp-c-gate', label: 'Gate C', place: 'Inside the south exit', lat: gate.lat, lng: gate.lng, legMin: 0 },
      { id: 'cp-c-bay', label: 'Shuttle bay C', place: 'Boarding point outside Gate C', lat: first[1], lng: first[0], legMin: 1 },
      { id: 'cp-sp15', label: 'Bandar Tasik Selatan', place: 'Station entrance by the shuttle drop-off', lat: last[1], lng: last[0], legMin: 10 },
    ]
  }
  if (optionId === 'stay') {
    return [
      { id: 'cp-a-gate', label: 'Gate A', place: 'Inside the north exit', lat: gate.lat, lng: gate.lng, legMin: 0, notBefore: stayMinute },
      { id: 'cp-sp17', label: 'Bukit Jalil station', place: 'Main entrance', lat: last[1], lng: last[0], legMin: 6 },
    ]
  }
  if (optionId === 'stepfree') {
    return [
      { id: 'cp-a-lift', label: 'Gate A lift', place: 'Step-free exit, north side', lat: gate.lat, lng: gate.lng, legMin: 0 },
      { id: 'cp-sp17-oku', label: 'Bukit Jalil priority lane', place: 'Lift entrance, OKU lane', lat: last[1], lng: last[0], legMin: 6 },
    ]
  }
  return []
}

export function allCheckpoints(): Checkpoint[] {
  const sp18 = STATIONS[1]!
  const sp15 = STATIONS[2]!
  const sp17 = STATIONS[0]!
  return [
    ...checkpointsFor('recommended', sp18),
    ...checkpointsFor('recommended', sp15),
    ...checkpointsFor('stay', sp17),
    ...checkpointsFor('stepfree', sp17),
  ].filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
}

export function routeFor(s: StationDef) {
  const r = routes[s.route]!
  return { coords: r.coords, steps: r.steps, distance: r.distance, mode: s.mode }
}

export function crowdPaths(t: number) {
  const features: any[] = []
  const gateLoad: Record<string, number> = {}
  for (const s of STATIONS) {
    const q = queueAt(s, t)
    gateLoad[s.gate] = Math.min(1, q / (s.boardPerMin * 35))
  }
  gateLoad.B = Math.min(1, 0.25 + 0.35 * Math.exp(-(((t - 12) / 20) ** 2)))
  const paths: [string, GateId, StationDef][] = [
    ['A-SP17', 'A', STATIONS[0]!],
    ['D-SP18', 'D', STATIONS[1]!],
    ['A-SP18', 'A', STATIONS[1]!],
  ]
  for (const [key, gate, s] of paths) {
    const r = routes[key]!
    const stationLoad = Math.min(1, queueAt(s, t) / (s.boardPerMin * 35))
    const n = r.coords.length
    const chunk = Math.max(2, Math.floor(n / 8))
    for (let i = 0; i < n - 1; i += chunk) {
      const f = i / n
      const crowd = Math.min(1, gateLoad[gate]! * (1 - f) * 0.9 + stationLoad * f * 1.1)
      features.push({
        type: 'Feature',
        properties: { density: Math.round(crowd * 100) / 100 },
        geometry: { type: 'LineString', coordinates: r.coords.slice(i, Math.min(n, i + chunk + 1)) },
      })
    }
  }
  // The shuttle road, drawn lighter
  const bus = routes['C-SP15']!
  features.push({ type: 'Feature', properties: { density: 0.2, shuttle: true }, geometry: { type: 'LineString', coordinates: bus.coords } })
  return {
    paths: { type: 'FeatureCollection', features },
    gates: Object.values(GATES).map((g) => ({ ...g, load: Math.round((gateLoad[g.id] ?? 0.3) * 100) / 100 })),
  }
}

/** Places left on the recommended route in the current 20-minute window */
export function placesLeft(s: StationDef, t: number) {
  const used = Math.round(700 * Math.max(0, Math.min(1, (t + 10) / 40)) + (commits[s.code] || 0) * PEOPLE_PER_COMMIT * 0.4)
  return Math.max(0, 1200 - used)
}
