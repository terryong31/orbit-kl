import type {
  DispersalNode,
  MarshalPin,
  PlaybackPayload,
  SimulationRunRecord,
  TickFrame,
  Venue,
} from '~/types/orbit'

export type Scenario = 'plan' | 'none'
export type LoadStatus = 'ok' | 'busy' | 'limited' | 'closed'

export interface StationPeak {
  queue: number
  queueAt: number
  wait: number
  waitAt: number
  /** First minute staff had to hold people outside, or null if never */
  limitedAt: number | null
  /** Out of service for the whole run (a what-if) */
  closed: boolean
}

export interface Station {
  num: number
  code: string
  name: string
  mode: DispersalNode['mode'] | 'unknown'
  modeLabel: string
  lat: number
  lng: number
  walkMins: number
  capacity: number
  clearPerMin: number
  /** Shuttle and feeder bays: the station the bus loops to */
  rideTo: { name: string; lat: number; lng: number; mins: number; path: [number, number][] } | null
  pathPlan: [number, number][]
  pathNone: [number, number][]
  plannedPct: number
  plannedPeople: number
  defaultPct: number
  gateName: string
  voucherRm: number
  voucherBrand: string
  peak: Record<Scenario, StationPeak>
}

export interface StationLive {
  queue: number
  wait: number
  load: number
  status: LoadStatus
  /** People on the way to this station right now */
  walking: number
}

export interface StaffPost {
  id: string
  kind: 'gate' | 'station' | 'pdrm' | 'barricade' | 'staging'
  role: MarshalPin['role'] | 'shuttle_staging'
  label: string
  lat: number
  lng: number
  headcount: number
  unit: string
  instruction: string
  startOffset: number
  stationCodes: string[]
}

export interface RunSheetItem {
  offset: number
  who: string
  what: string
  where?: string
  stationCodes?: string[]
  postId?: string
  kind: 'prep' | 'release' | 'watch' | 'done' | 'live'
}

export const STATUS_META: Record<LoadStatus, { label: string; color: string; soft: string; hint: string }> = {
  ok: { label: 'Flowing', color: '#15803d', soft: '#dcfce7', hint: 'Under half full' },
  busy: { label: 'Busy', color: '#b45309', soft: '#fef3c7', hint: 'Half to completely full' },
  limited: { label: 'Entry limited', color: '#b91c1c', soft: '#fee2e2', hint: 'Full. Staff hold people outside while trains keep running' },
  closed: { label: 'Out of service', color: '#52525b', soft: '#e4e4e7', hint: 'Not running in this scenario' },
}

/** One dot on the map stands for this many people walking */
export const PEOPLE_PER_DOT = 250

const MODE_LABEL: Record<string, string> = {
  lrt_mrt: 'LRT / MRT',
  monorail: 'Monorail',
  ktm_brt: 'KTM / BRT',
  shuttle_bus: 'Shuttle bus',
  public_bus: 'Feeder bus',
  ondemand_van: 'OKU / family van',
  ehailing: 'Grab pickup',
  private_car: 'Car parks and drop-off',
  unknown: 'Transit',
}

export function modeLabel(mode: string) {
  return MODE_LABEL[mode] || 'Transit'
}

export function modeIcon(mode: string) {
  if (mode === 'lrt_mrt' || mode === 'monorail' || mode === 'ktm_brt') return 'i-lucide-train-front'
  if (mode === 'shuttle_bus' || mode === 'public_bus') return 'i-lucide-bus'
  if (mode === 'ondemand_van') return 'i-lucide-accessibility'
  return 'i-lucide-car'
}

export function loadStatus(queue: number, capacity: number, closed: boolean): LoadStatus {
  if (closed) return 'closed'
  const load = queue / Math.max(capacity, 1)
  if (load > 1) return 'limited'
  if (load >= 0.5) return 'busy'
  return 'ok'
}

export function shortName(name: string) {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim()
}

export function shortGate(name: string) {
  return name.split('—')[0]?.split(' - ')[0]?.trim() || name
}

export function formatWait(mins: number) {
  if (mins >= 180) return '3 h+'
  if (mins >= 60) {
    const h = Math.floor(mins / 60)
    const m = Math.round(mins % 60)
    return m ? `${h} h ${m} min` : `${h} h`
  }
  return `${Math.max(1, Math.round(mins))} min`
}

export function formatOffset(offset: number) {
  if (offset === 0) return 'T+0'
  return offset > 0 ? `T+${Math.round(offset)}` : `T−${Math.abs(Math.round(offset))}`
}

/** "23:30" + 42 -> "00:12" */
export function clockAt(endTime: string, offset: number) {
  const m = /^(\d{1,2}):(\d{2})/.exec(endTime || '')
  if (!m) return ''
  let total = Number(m[1]) * 60 + Number(m[2]) + Math.round(offset)
  total = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export const nf = new Intl.NumberFormat('en-MY')

function frameIndexPair(frames: TickFrame[], minute: number) {
  if (!frames.length) return null
  const step = frames.length > 1 ? (frames[1]!.minute - frames[0]!.minute) || 2 : 2
  const pos = Math.max(0, Math.min(frames.length - 1, (minute - frames[0]!.minute) / step))
  const i0 = Math.floor(pos)
  const i1 = Math.min(frames.length - 1, i0 + 1)
  return { a: frames[i0]!, b: frames[i1]!, t: pos - i0 }
}

export interface LiveSnapshot {
  cleared: number
  queued: number
  /** Seated inside, waiting for their section to be released (staggered exit) */
  held: number
  redirects: { from: string; to: string }[]
  stations: Record<string, StationLive>
}

export function snapshotAt(playback: PlaybackPayload | undefined, stations: Station[], minute: number): LiveSnapshot {
  const frames = playback?.frames || []
  const pair = frameIndexPair(frames, minute)
  const out: LiveSnapshot = { cleared: 0, queued: 0, held: 0, redirects: [], stations: {} }
  if (!pair) return out
  const { a, b, t } = pair
  const lerp = (x: number, y: number) => x + (y - x) * t
  out.cleared = Math.round(lerp(a.cleared_total, b.cleared_total))
  out.queued = Math.round(lerp(a.queued_total, b.queued_total))
  out.held = Math.round(lerp(a.held_in_venue ?? 0, b.held_in_venue ?? 0))
  out.redirects = (t < 0.5 ? a.redirects : b.redirects) || []
  const bMap = new Map(b.nodes.map((n) => [n.code, n]))
  const capMap = new Map(stations.map((s) => [s.code, s.capacity]))
  for (const na of a.nodes) {
    const nb = bMap.get(na.code) || na
    const queue = Math.round(lerp(na.queue_count, nb.queue_count))
    const wait = lerp(na.wait_mins, nb.wait_mins)
    const raw = t < 0.5 ? na.status : nb.status
    const cap = capMap.get(na.code) || 1000
    const status = raw === 'controlled' ? 'limited' : loadStatus(queue, cap, raw === 'closed')
    out.stations[na.code] = {
      queue,
      wait,
      load: queue / Math.max(cap, 1),
      status,
      walking: Math.round(lerp(na.walking ?? 0, nb.walking ?? 0)),
    }
  }
  return out
}

function peakFor(playback: PlaybackPayload | undefined, code: string): StationPeak {
  const peak: StationPeak = { queue: 0, queueAt: 0, wait: 0, waitAt: 0, limitedAt: null, closed: false }
  for (const f of playback?.frames || []) {
    const n = f.nodes.find((x) => x.code === code)
    if (!n) continue
    if (n.queue_count > peak.queue) {
      peak.queue = n.queue_count
      peak.queueAt = f.minute
    }
    if (n.wait_mins > peak.wait) {
      peak.wait = n.wait_mins
      peak.waitAt = f.minute
    }
    if (n.status === 'closed') peak.closed = true
    if (n.status === 'controlled' && peak.limitedAt === null) peak.limitedAt = f.minute
  }
  return peak
}

function pathFor(playback: PlaybackPayload | undefined, code: string): [number, number][] {
  const frame = playback?.frames?.[Math.floor((playback?.frames?.length || 0) / 3)] || playback?.frames?.[0]
  if (!frame) return []
  const idx = frame.nodes.findIndex((n) => n.code === code)
  return (idx >= 0 ? frame.edges[idx]?.path : []) || []
}

export function buildStations(run: SimulationRunRecord, venue: Venue | null): Station[] {
  const firstFrame = run.optimized_playback?.frames?.[0] || run.baseline_playback?.frames?.[0]
  // A what-if can add stations from a wider radius, so the run's own station list comes first
  const runNodes = (run.framework_report.network_nodes || []) as Partial<DispersalNode>[]
  const venueNodes = new Map<string, Partial<DispersalNode>>(
    (runNodes.length ? runNodes : venue?.nodes || []).map((n) => [n.code!, n]),
  )
  const planRows = run.framework_report.executive_plan || []
  const planByCode = new Map<string, { pct: number; gate: string }>()
  for (const row of planRows) {
    const prev = planByCode.get(row.target_node_code)
    planByCode.set(row.target_node_code, {
      pct: (prev?.pct || 0) + row.split_pct,
      gate: prev ? prev.gate : shortGate(row.gate_name),
    })
  }
  const tiers = new Map((run.framework_report.incentive_program?.tiers || []).map((t) => [t.node_code, t]))
  const crowd = run.event_intake.crowd_size
  const codes = firstFrame?.nodes.map((n) => n.code) || [...venueNodes.keys()]

  const list = codes.map((code) => {
    const vn = venueNodes.get(code)
    const fn = firstFrame?.nodes.find((n) => n.code === code)
    const plan = planByCode.get(code)
    const plannedPct = plan?.pct ?? Math.round((run.optimized_metrics.node_splits[code] || 0) * 1000) / 10
    const tier = tiers.get(code)
    const voucherOn = run.framework_report.incentive_program?.enabled && tier && tier.amount_rm > 0
    return {
      num: 0,
      code,
      name: shortName(vn?.name || code),
      mode: (vn?.mode || 'unknown') as Station['mode'],
      modeLabel: modeLabel(vn?.mode || 'unknown'),
      lat: vn?.lat ?? fn?.lat ?? 0,
      lng: vn?.lng ?? fn?.lng ?? 0,
      walkMins: vn?.walking_minutes_from_center ?? tier?.walk_mins ?? 10,
      capacity: vn?.max_queue_capacity || 1000,
      clearPerMin: vn?.base_clearance_per_min || 0,
      rideTo:
        vn?.ride_to_name && vn.ride_to_lat != null && vn.ride_to_lng != null
          ? {
              name: shortName(vn.ride_to_name),
              lat: vn.ride_to_lat,
              lng: vn.ride_to_lng,
              mins: vn.ride_mins || 10,
              path: (vn.ride_path || [[vn.lng!, vn.lat!], [vn.ride_to_lng, vn.ride_to_lat]]) as [number, number][],
            }
          : null,
      pathPlan: pathFor(run.optimized_playback, code),
      pathNone: pathFor(run.baseline_playback, code),
      plannedPct,
      plannedPeople: Math.round((crowd * plannedPct) / 100),
      defaultPct: Math.round((run.baseline_metrics.node_splits[code] || 0) * 1000) / 10,
      gateName: plan?.gate || '',
      voucherRm: voucherOn ? tier!.amount_rm : 0,
      voucherBrand: voucherOn ? tier!.brand : '',
      peak: {
        plan: peakFor(run.optimized_playback, code),
        none: peakFor(run.baseline_playback, code),
      },
    } satisfies Station
  })

  // Fixed numbering: closest to the venue is 1, so a station keeps its number in every view
  list.sort((a, b) => a.walkMins - b.walkMins || a.code.localeCompare(b.code))
  list.forEach((s, i) => (s.num = i + 1))
  return list
}

export function buildStaffPosts(run: SimulationRunRecord, stations: Station[]): StaffPost[] {
  const pins = run.optimized_playback?.marshals || []
  const byCode = new Map(stations.map((s) => [s.code, s]))
  const posts: StaffPost[] = pins.map((p) => {
    const kind: StaffPost['kind'] =
      p.role === 'pdrm' ? 'pdrm' : p.role === 'barricade' ? 'barricade' : p.id.startsWith('marshal_station_') ? 'station' : 'gate'
    const codes = p.target_codes || []
    return {
      id: p.id,
      kind,
      role: p.role,
      label: p.location_name || (kind === 'station' && codes[0] ? `${byCode.get(codes[0])?.name} entrance` : p.id.replace(/_/g, ' ')),
      lat: p.lat,
      lng: p.lng,
      headcount: p.headcount,
      unit: p.role === 'pdrm' ? 'officers' : p.role === 'barricade' ? 'crew' : 'marshals',
      instruction: p.instruction,
      startOffset: p.start_offset_mins ?? (kind === 'gate' ? -15 : kind === 'pdrm' ? -30 : kind === 'barricade' ? -20 : 0),
      stationCodes: codes,
    }
  })
  const staging = run.framework_report.staffing_checklist.find((s) => s.role === 'shuttle_staging')
  if (staging) {
    const target = stations.find((s) => s.name === shortName(staging.location_name))
    posts.push({
      id: staging.checkpoint_id,
      kind: 'staging',
      role: 'shuttle_staging',
      label: shortName(staging.location_name),
      lat: staging.lat,
      lng: staging.lng,
      headcount: run.optimized_metrics.shuttle_buses_deployed,
      unit: 'buses',
      instruction: target?.rideTo
        ? `Run ${run.optimized_metrics.shuttle_buses_deployed} buses in a loop from ${shortName(staging.location_name)} to ${target.rideTo.name} (${target.rideTo.mins} min each way). Keep ${run.optimized_metrics.vans_deployed} OKU / family vans here too.`
        : `Park ${run.optimized_metrics.shuttle_buses_deployed} shuttle buses and ${run.optimized_metrics.vans_deployed} OKU / family vans at ${shortName(staging.location_name)}, outside the road closure.`,
      startOffset: -45,
      stationCodes: target ? [target.code] : [],
    })
  }
  return posts
}

export function buildRunSheet(run: SimulationRunRecord, stations: Station[], posts: StaffPost[]): RunSheetItem[] {
  const items: RunSheetItem[] = []
  const report = run.framework_report

  for (const p of posts) {
    if (p.kind === 'staging') {
      items.push({ offset: p.startOffset, who: 'Transport', what: p.instruction, where: p.label, postId: p.id, stationCodes: p.stationCodes, kind: 'prep' })
    } else if (p.kind === 'pdrm') {
      items.push({ offset: p.startOffset, who: `PDRM · ${p.headcount} officers`, what: p.instruction, where: p.label, postId: p.id, stationCodes: p.stationCodes, kind: 'prep' })
    } else if (p.kind === 'barricade') {
      items.push({ offset: p.startOffset, who: `Barricade crew · ${p.headcount}`, what: p.instruction, where: p.label, postId: p.id, stationCodes: p.stationCodes, kind: 'prep' })
    }
  }

  const outOfService = stations.filter((s) => s.peak.plan.closed)
  if (outOfService.length) {
    items.push({
      offset: -30,
      who: 'Control room',
      what: `Out of service: ${outOfService.map((s) => s.name).join(', ')}. Put signs at every gate and send nobody there.`,
      stationCodes: outOfService.map((s) => s.code),
      kind: 'prep',
    })
  }

  const gatePosts = posts.filter((p) => p.kind === 'gate')
  if (gatePosts.length) {
    const total = gatePosts.reduce((s, p) => s + p.headcount, 0)
    items.push({
      offset: -15,
      who: `Gate marshals · ${total}`,
      what: `Take positions at ${gatePosts.map((p) => p.label).join(', ')} with direction signs up.`,
      kind: 'prep',
    })
  }

  const led = report.signage_and_pa_kit.find((s) => s.channel === 'jumbo_led')
  if (led) items.push({ offset: -5, who: 'Venue screens', what: 'Show the exit directions on the big screens before the last song or countdown ends.', kind: 'prep' })

  for (const p of gatePosts) {
    items.push({ offset: 0, who: p.label, what: p.instruction, where: p.label, postId: p.id, stationCodes: p.stationCodes, kind: 'release' })
  }

  const stationPosts = posts.filter((p) => p.kind === 'station')
  if (stationPosts.length) {
    items.push({
      offset: 0,
      who: `Station marshals · ${stationPosts.reduce((s, p) => s + p.headcount, 0)}`,
      what: `Start queue control at ${stationPosts.map((p) => p.label.replace(/ entrance$/, '')).join(', ')}.`,
      kind: 'release',
      stationCodes: stationPosts.flatMap((p) => p.stationCodes),
    })
  }

  if (report.incentive_program?.enabled) {
    const paid = stations.filter((s) => s.voucherRm > 0)
    if (paid.length) {
      items.push({
        offset: 2,
        who: 'Attendee app',
        what: `Push the RM ${report.incentive_program.max_voucher_rm} voucher for walking to ${paid.map((s) => s.name).join(', ')}.`,
        kind: 'release',
        stationCodes: paid.map((s) => s.code),
      })
    }
  }

  // When does it peak, and where to watch
  const frames = run.optimized_playback?.frames || []
  const peakFrame = frames.reduce<TickFrame | null>((best, f) => (!best || f.queued_total > best.queued_total ? f : best), null)
  if (peakFrame) {
    const worst = [...stations].sort((a, b) => {
      const qa = peakFrame.nodes.find((n) => n.code === a.code)?.queue_count || 0
      const qb = peakFrame.nodes.find((n) => n.code === b.code)?.queue_count || 0
      return qb / b.capacity - qa / a.capacity
    })[0]
    items.push({
      offset: peakFrame.minute,
      who: 'Control room',
      what: `Peak: about ${nf.format(peakFrame.queued_total)} people queuing across all stations.${worst ? ` Watch ${worst.name} most closely.` : ''}`,
      stationCodes: worst ? [worst.code] : [],
      kind: 'watch',
    })
  }

  // Decisions the live controller made during the simulated exit
  const byCode = new Map(stations.map((s) => [s.code, s]))
  for (const e of run.optimized_playback?.events || []) {
    const from = e.from ? byCode.get(e.from) : undefined
    const to = e.to ? byCode.get(e.to) : undefined
    if (e.kind === 'pace') {
      items.push({
        offset: e.minute,
        who: 'Gate control',
        what: `More people are leaving than transport can board (${nf.format(e.rate || 0)} a minute). Release the stands section by section; about ${nf.format(e.held || 0)} wait seated for now.`,
        kind: 'live',
      })
    } else if (e.kind === 'released') {
      items.push({ offset: e.minute, who: 'Gate control', what: 'Every section has been released.', kind: 'live' })
    } else if (e.kind === 'redirect' && from && to) {
      items.push({
        offset: e.minute,
        who: 'Live redirect',
        what: `${from.name} is heading for ${e.projected_pct}% full. Gate marshals send part of its crowd to ${to.name} instead.`,
        stationCodes: [from.code, to.code],
        kind: 'live',
      })
    } else if (e.kind === 'resume' && from) {
      items.push({
        offset: e.minute,
        who: 'Live redirect',
        what: `${from.name} has room again (${e.load_pct}% full). Back to the normal split.`,
        stationCodes: [from.code],
        kind: 'live',
      })
    }
  }

  items.push({
    offset: run.optimized_metrics.clearance_time_mins,
    who: 'All teams',
    what: '95% of the crowd has left. Stand down gate marshals and keep station teams until queues are empty.',
    kind: 'done',
  })

  return items.sort((a, b) => a.offset - b.offset)
}

export function totalStaff(posts: StaffPost[]) {
  const people = posts.filter((p) => p.kind !== 'staging')
  return {
    marshals: people.filter((p) => p.role === 'marshal').reduce((s, p) => s + p.headcount, 0),
    pdrm: people.filter((p) => p.role === 'pdrm').reduce((s, p) => s + p.headcount, 0),
    barricade: people.filter((p) => p.role === 'barricade').reduce((s, p) => s + p.headcount, 0),
  }
}

/** Replace internal station codes (SP31, BJ_SHUTTLE_A) in generated text with the station names people know */
export function humanize(text: string, stations: Station[]) {
  if (!text) return text
  let out = text
  const byLength = [...stations].sort((a, b) => b.code.length - a.code.length)
  for (const s of byLength) {
    const esc = s.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // "Bukit Jalil LRT (SP31)" -> "Bukit Jalil LRT"
    out = out.replace(new RegExp(`\\s*\\(${esc}\\)`, 'g'), '')
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${esc}(?![A-Za-z0-9_])`, 'g'), s.name)
  }
  return out
}
