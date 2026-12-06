import type { PlaybackPayload, TickFrame } from '~/types/orbit'
import type { LiveSnapshot, Scenario } from '~/composables/usePlanModel'
import { PEOPLE_PER_DOT, routeId, type TwinModel } from './model'

/** Dots one queue cloud and one walking route can show (1 dot = 25 people) */
export const CLOUD_DOTS = 700
export const ROUTE_DOTS = 170

/** Walkway load the heatmap reads for each corridor density level the backend reports */
export const DENSITY_LOAD: Record<string, number> = { green: 0.12, yellow: 0.7, red: 1.1 }

export interface CorridorLoad {
  code: string
  load: number
  path: [number, number][] // [lng, lat]
}

export interface LiveScene {
  /** Queue cloud size per station code, in dots */
  cloudDots: Record<string, number>
  queue: Record<string, number>
  closed: Record<string, boolean>
  /** People walking each gate → station route right now */
  routePeople: Record<string, number>
  routeDots: Record<string, number>
  /** Share of the crowd still inside the stadium, 0–1 */
  insideShare: number
  inside: number
  held: number
  /** People who walked out of each gate and are still on the way, by gate id */
  gatePeople: Record<string, number>
  corridors: CorridorLoad[]
}

export function dotsFor(people: number, cap: number) {
  if (!(people > 0)) return 0
  return Math.min(cap, Math.round(people / PEOPLE_PER_DOT))
}

export function densityLoad(level: string | undefined) {
  return DENSITY_LOAD[level || ''] ?? 0
}

export function playbackFor(run: { optimized_playback: PlaybackPayload; baseline_playback: PlaybackPayload }, scenario: Scenario) {
  return scenario === 'plan' ? run.optimized_playback : run.baseline_playback
}

/** The recorded frame closest to a minute */
export function frameAt(playback: PlaybackPayload | undefined, minute: number): TickFrame | null {
  const frames = playback?.frames || []
  if (!frames.length) return null
  const step = frames.length > 1 ? frames[1]!.minute - frames[0]!.minute || 2 : 2
  const i = Math.round((minute - frames[0]!.minute) / step)
  return frames[Math.max(0, Math.min(frames.length - 1, i))]!
}

/** Everyone not yet gone, queueing or walking is still in the stadium (this includes sections held seated) */
export function stillInside(snap: LiveSnapshot, crowd: number) {
  const walking = Object.values(snap.stations).reduce((n, s) => n + s.walking, 0)
  return Math.max(0, crowd - snap.cleared - snap.queued - walking)
}

export function liveScene(
  snap: LiveSnapshot,
  model: TwinModel,
  scenario: Scenario,
  crowd: number,
  frame: TickFrame | null,
): LiveScene {
  const out: LiveScene = {
    cloudDots: {},
    queue: {},
    closed: {},
    routePeople: {},
    routeDots: {},
    insideShare: 0,
    inside: 0,
    held: snap.held,
    gatePeople: Object.fromEntries(model.gates.map((g) => [g.id, 0])),
    corridors: [],
  }
  for (const st of model.stations) {
    const lv = snap.stations[st.code]
    const closed = lv?.status === 'closed'
    out.closed[st.code] = closed
    out.queue[st.code] = lv?.queue || 0
    out.cloudDots[st.code] = closed ? 0 : dotsFor(lv?.queue || 0, CLOUD_DOTS)
    const walking = closed ? 0 : lv?.walking || 0
    for (const [gate, share] of Object.entries(st.gateShare[scenario])) {
      const id = routeId(gate, st.code)
      const people = walking * share
      out.routePeople[id] = people
      out.routeDots[id] = dotsFor(people, ROUTE_DOTS)
      out.gatePeople[gate] = (out.gatePeople[gate] || 0) + people
    }
  }
  out.inside = stillInside(snap, crowd)
  out.insideShare = crowd > 0 ? Math.min(1, out.inside / crowd) : 0
  if (frame) {
    frame.nodes.forEach((n, i) => {
      const e = frame.edges[i]
      // the backend reports idle corridors as green too: an empty corridor draws nothing
      const idle = e?.density_level === 'green' && !((n.walking || 0) > 0)
      if (e && e.path.length >= 2) out.corridors.push({ code: n.code, load: idle ? 0 : densityLoad(e.density_level), path: e.path as [number, number][] })
    })
  }
  return out
}
