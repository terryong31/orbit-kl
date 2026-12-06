import type { StationLive } from '~/composables/usePlanModel'
import { nf } from '~/composables/usePlanModel'
import type { TwinGate, TwinModel, TwinStation } from './model'

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export interface LoadWord {
  label: string
  hex: string
}

/** Load colours on the map: green-amber-red, always with a word */
export function loadWord(lv: Pick<StationLive, 'load' | 'status'> | undefined): LoadWord {
  if (!lv) return { label: 'No data', hex: '#7a8490' }
  if (lv.status === 'closed') return { label: 'Out of service', hex: '#7a8490' }
  if (lv.status === 'limited' || lv.load > 1) return { label: 'Entry limited', hex: '#dc3c3d' }
  if (lv.load >= 0.85) return { label: 'Near capacity', hex: '#f18a59' }
  if (lv.load >= 0.5) return { label: 'Busy', hex: '#fbb315' }
  return { label: 'Flowing', hex: '#0aac23' }
}

const pct = (v: number) => (v > 0 && v < 0.005 ? '<1%' : `${Math.round(v * 100)}%`)
const bar = (v: number, hex: string) =>
  `<div class="mbar"><span style="width:${Math.min(100, Math.max(0, v * 100)).toFixed(0)}%;background:${hex}"></span></div>`

export interface TagHtml {
  compact: string
  full: string
}

export function stationTag(st: TwinStation, now: StationLive | undefined, in15: StationLive | undefined): TagHtml {
  const name = esc(st.name)
  const dot = `<span class="dot" style="background:${st.color}"></span>`
  const w = loadWord(now)
  const off = st.offMap ? '<span class="off">off map</span>' : ''
  if (!now || now.status === 'closed') {
    const txt = now ? 'Out of service in this scenario' : 'No data for this station'
    return {
      compact: `<div class="h">${dot}${name}${now ? ' · closed' : ''}</div>`,
      full: `<div class="h">${dot}${name}${off}</div><div class="f">${txt}</div>`,
    }
  }
  const w15 = loadWord(in15)
  return {
    compact: `<div class="h">${dot}${name} · ${pct(now.load)}</div>`,
    full:
      `<div class="h">${dot}${name}${off}</div>` +
      `<div class="r"><span>Load now · ${w.label}</span><b>${pct(now.load)}</b></div>${bar(now.load, w.hex)}` +
      `<div class="r"><span>In 15 min</span><b>${pct(in15?.load ?? 0)}</b></div>${bar(in15?.load ?? 0, w15.hex)}` +
      `<div class="f">${nf.format(Math.round(now.queue))} queueing · ${Math.round(now.wait)} min wait${now.walking > 0 ? ` · ${nf.format(now.walking)} on the way` : ''}</div>`,
  }
}

/** Gate tag: how many people who left by this gate are walking, and where most of them are going */
export function gateTag(gate: TwinGate, routePeople: Record<string, number>, model: TwinModel): TagHtml {
  let total = 0
  let best = ''
  let bv = 0
  for (const r of model.routes) {
    if (r.gate !== gate.id) continue
    const n = routePeople[r.id] || 0
    total += n
    if (n > bv) {
      bv = n
      best = r.code
    }
  }
  const to = model.stations.find((s) => s.code === best)
  const label = esc(gate.label)
  return {
    compact: `<b>${esc(gate.short)}</b>`,
    full:
      total >= 25 && to
        ? `<b>${label}</b> <span>· ${nf.format(Math.round(total))} walking · most to ${esc(to.name)}</span>`
        : `<b>${label}</b>`,
  }
}

export interface ViewChip {
  id: string
  label: string
}

/** Overview, the stadium, the busiest stations under the plan, and a top-down view */
export function viewChips(model: TwinModel, plannedPct: Record<string, number>, n = 4): ViewChip[] {
  const top = [...model.stations]
    .filter((s) => !s.offMap)
    .sort((a, b) => (plannedPct[b.code] || 0) - (plannedPct[a.code] || 0) || a.num - b.num)
    .slice(0, n)
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'stadium', label: 'Stadium & gates' },
    ...top.map((s) => ({ id: `st-${s.code}`, label: s.name })),
    { id: 'top', label: 'Top' },
  ]
}

export interface PlaceOption {
  group: string
  id: string
  label: string
}

export function placeOptions(model: TwinModel): PlaceOption[] {
  return [
    ...model.stations.map((s) => ({ group: 'Stations and pick-up points', id: `st-${s.code}`, label: `${s.num}. ${s.name}${s.offMap ? ' (off map)' : ''}` })),
    ...model.gates.map((g) => ({ group: 'Gates', id: `gate-${g.id}`, label: g.label })),
    { group: 'Landmarks', id: 'stadium', label: 'TM Stadium Nasional' },
    { group: 'Landmarks', id: 'arena', label: 'Unifi Arena' },
  ]
}
