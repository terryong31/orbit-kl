import type { PlaybackPayload, TickFrame } from '~/types/orbit'
import { clockAt, nf, type Scenario } from '~/composables/usePlanModel'

export type PhaseKind = 'releasing' | 'rush' | 'leaving' | 'holding' | 'clearing' | 'cleared'

export interface PhaseSegment {
  kind: PhaseKind
  start: number
  end: number
}

export interface PhaseCard {
  name: string
  sub: string
  tone: string
  alert: boolean
  /** "12 min in" */
  since: string
  /** 0–100 */
  progress: number
  next: string
  clock: string
}

const META: Record<PhaseKind, { name: string; tone: string; alert?: boolean }> = {
  releasing: { name: 'Releasing sections', tone: '#7c6be0' },
  rush: { name: 'Everyone leaving at once', tone: '#dc3c3d', alert: true },
  leaving: { name: 'Leaving the stadium', tone: '#f18a59' },
  holding: { name: 'Stations holding people', tone: '#dc3c3d', alert: true },
  clearing: { name: 'Clearing the stations', tone: '#d28e05' },
  cleared: { name: 'Precinct cleared', tone: '#0aac23' },
}

/** Below this share of the crowd still around (inside, queueing or walking), the precinct counts as clear */
export const CLEAR_SHARE = 0.01
/** Above this share still inside the stadium, the exit is still under way */
const INSIDE_SHARE = 0.05

const walkingOf = (f: TickFrame) => f.nodes.reduce((n, x) => n + (x.walking || 0), 0)
const insideOf = (f: TickFrame, crowd: number) => Math.max(0, crowd - f.cleared_total - f.queued_total - walkingOf(f))
const remainingOf = (f: TickFrame, crowd: number) => Math.max(0, crowd - f.cleared_total)

export function frameKind(f: TickFrame, scenario: Scenario, crowd: number): PhaseKind {
  if (remainingOf(f, crowd) < crowd * CLEAR_SHARE) return 'cleared'
  if (insideOf(f, crowd) > crowd * INSIDE_SHARE) {
    if (scenario === 'none') return 'rush'
    return (f.held_in_venue || 0) > 0 ? 'releasing' : 'leaving'
  }
  if (f.nodes.some((n) => n.status === 'controlled')) return 'holding'
  return 'clearing'
}

/** Consecutive frames of the same kind, merged into phases with start and end minutes */
export function exitPhases(playback: PlaybackPayload | undefined, scenario: Scenario, crowd: number): PhaseSegment[] {
  const frames = playback?.frames || []
  const out: PhaseSegment[] = []
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!
    const kind = frameKind(f, scenario, crowd)
    const last = out[out.length - 1]
    if (last && last.kind === kind) continue
    if (last) last.end = f.minute
    out.push({ kind, start: f.minute, end: f.minute })
  }
  const lastFrame = frames[frames.length - 1]
  if (out.length && lastFrame) out[out.length - 1]!.end = Math.max(lastFrame.minute, playback?.duration_mins || 0)
  return out
}

/** First minute the precinct counts as clear, or null when it is not clear by the end of the replay */
export function clearedAt(playback: PlaybackPayload | undefined, crowd: number) {
  const f = (playback?.frames || []).find((x) => remainingOf(x, crowd) < crowd * CLEAR_SHARE)
  return f ? f.minute : null
}

export interface PhaseLive {
  held: number
  inside: number
  queued: number
  walking: number
  /** Names of stations holding people outside right now */
  limited: string[]
}

function subFor(kind: PhaseKind, live: PhaseLive, sinceClock: string) {
  switch (kind) {
    case 'releasing':
      return `${nf.format(live.held)} still seated, released section by section`
    case 'rush':
      return `${nf.format(live.inside)} still inside, every section let out together`
    case 'leaving':
      return `${nf.format(live.inside)} still inside`
    case 'holding':
      return live.limited.length ? `Entry limited at ${live.limited.slice(0, 2).join(', ')}${live.limited.length > 2 ? ` +${live.limited.length - 2}` : ''}` : 'Entry limited at stations'
    case 'clearing':
      return `${nf.format(live.queued)} queueing · ${nf.format(live.walking)} walking`
    case 'cleared':
      return `since ${sinceClock}`
  }
}

export function phaseCard(
  phases: PhaseSegment[],
  minute: number,
  endTime: string,
  live: PhaseLive,
  remainingAtEnd: number,
): PhaseCard {
  const clock = clockAt(endTime, minute)
  if (!phases.length) return { name: '–', sub: '', tone: '#64748b', alert: false, since: '', progress: 0, next: '', clock }
  let i = phases.findIndex((p) => minute < p.end)
  if (i < 0) i = phases.length - 1
  const cur = phases[i]!
  const nxt = phases[i + 1]
  const m = META[cur.kind]
  const elapsed = Math.max(0, Math.round(minute - cur.start))
  const span = Math.max(1, cur.end - cur.start)
  let next: string
  if (nxt) next = nxt.kind === 'cleared' ? `Precinct expected clear at ${clockAt(endTime, nxt.start)}` : `Next: ${META[nxt.kind].name.toLowerCase()} at ${clockAt(endTime, nxt.start)}`
  else if (cur.kind === 'cleared') next = 'Nothing left to clear tonight'
  else next = `Not clear by ${clockAt(endTime, cur.end)}, end of the replay · ${nf.format(remainingAtEnd)} still to leave`
  return {
    name: m.name,
    sub: subFor(cur.kind, live, clockAt(endTime, cur.start)),
    tone: m.tone,
    alert: !!m.alert,
    since: elapsed > 0 ? `${elapsed} min in` : '',
    progress: cur.kind === 'cleared' ? 100 : Math.max(0, Math.min(100, ((minute - cur.start) / span) * 100)),
    next,
    clock,
  }
}
