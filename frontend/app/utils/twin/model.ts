import type { ExitGateSplit, Venue } from '~/types/orbit'
import type { Scenario, Station } from '~/composables/usePlanModel'
import { clampToExtent, insideExtent, toLocal, type Origin, type XZ } from './geo'

/** One identity hue per kind of destination; green, amber and red stay reserved for load */
export const MODE_COLOR: Record<string, string> = {
  lrt_mrt: '#338ced',
  monorail: '#e76624',
  ktm_brt: '#e76624',
  shuttle_bus: '#00a888',
  public_bus: '#3fb8c9',
  ondemand_van: '#c58ad6',
  ehailing: '#9887ef',
  private_car: '#d28e05',
  unknown: '#a6afbb',
}
export const GATE_COLOR = '#a6afbb'

/** One dot in a queue cloud or walking stream stands for this many people */
export const PEOPLE_PER_DOT = 25

export interface TwinGate {
  id: string
  /** "Gate North" */
  label: string
  /** "N", for the compact tag */
  short: string
  pos: XZ
}

export interface TwinStation {
  code: string
  num: number
  name: string
  mode: string
  color: string
  capacity: number
  /** Where the station really is, in scene metres */
  real: XZ
  /** Where it is drawn: the real spot, or the map's edge when it lies beyond the mapped area */
  pos: XZ
  offMap: boolean
  /** Share of the people bound for this station that leave by each gate, per scenario; sums to 1 */
  gateShare: Record<Scenario, Record<string, number>>
}

export interface TwinRoute {
  id: string
  gate: string
  code: string
}

export interface TwinModel {
  gates: TwinGate[]
  stations: TwinStation[]
  routes: TwinRoute[]
}

export function modeColor(mode: string) {
  return MODE_COLOR[mode] || MODE_COLOR.unknown!
}

/** "Gate North — Bukit Jalil LRT Plaza" and "North Gate (Stadium …)" both read "Gate North" */
export function gateLabel(name: string) {
  const base = name.split('—')[0]!.split(' - ')[0]!.replace(/\s*\([^)]*\)\s*/g, ' ').trim()
  const dir = /\b(North|South|East|West|Main|[A-Z])\b/.exec(base.replace(/\bGate\b/gi, '').trim())
  if (/^gate\b/i.test(base)) return base
  if (dir) return `Gate ${dir[1]}`
  return base
}

function gateShort(label: string) {
  const w = label.replace(/^Gate\s+/i, '').trim()
  return (w[0] || '?').toUpperCase()
}

export const routeId = (gate: string, code: string) => `${gate}>${code}`

/**
 * Stations and gates of a run, placed in the twin. With the plan, people bound for a station leave by the
 * gates the plan sends them to (executive_plan); without it, or when the plan names no gate, by every gate alike.
 */
export function buildTwinModel(
  stations: Station[],
  venue: Pick<Venue, 'exit_gates'> | null,
  plan: ExitGateSplit[],
  origin: Origin,
): TwinModel {
  const gates: TwinGate[] = (venue?.exit_gates || []).map((g) => {
    const label = gateLabel(g.name)
    return { id: g.id, label, short: gateShort(label), pos: toLocal(g.lat, g.lng, origin) }
  })
  const gateIds = new Set(gates.map((g) => g.id))
  const byLabel = new Map(gates.map((g) => [g.label.toLowerCase(), g.id]))
  const even = Object.fromEntries(gates.map((g) => [g.id, 1 / Math.max(1, gates.length)]))

  const planned = new Map<string, Record<string, number>>()
  for (const row of plan) {
    const gid = gateIds.has(row.gate_id) ? row.gate_id : byLabel.get(gateLabel(row.gate_name).toLowerCase())
    if (!gid || !(row.split_pct > 0)) continue
    const m = planned.get(row.target_node_code) || {}
    m[gid] = (m[gid] || 0) + row.split_pct
    planned.set(row.target_node_code, m)
  }

  const out: TwinStation[] = stations.map((s) => {
    const real = toLocal(s.lat, s.lng, origin)
    const offMap = !insideExtent(real, 40)
    const p = planned.get(s.code)
    let share = even
    if (p) {
      const tot = Object.values(p).reduce((a, b) => a + b, 0)
      share = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v / tot]))
    }
    return {
      code: s.code,
      num: s.num,
      name: s.name,
      mode: s.mode,
      color: modeColor(s.mode),
      capacity: s.capacity,
      real,
      pos: offMap ? clampToExtent(real) : real,
      offMap,
      gateShare: { plan: share, none: even },
    }
  })

  const routes: TwinRoute[] = []
  for (const st of out) {
    const used = new Set([...Object.keys(st.gateShare.plan), ...Object.keys(st.gateShare.none)])
    for (const g of gates) if (used.has(g.id)) routes.push({ id: routeId(g.id, st.code), gate: g.id, code: st.code })
  }
  return { gates, stations: out, routes }
}
