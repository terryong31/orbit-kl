<script setup lang="ts">
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Venue } from '~/types/orbit'
import { STATUS_META, modeIcon, nf, formatWait, shortGate, type Scenario, type StaffPost, type Station, type StationLive } from '~/composables/usePlanModel'

const props = defineProps<{
  venue: Venue | null
  stations: Station[]
  live: Record<string, StationLive>
  scenario: Scenario
  posts: StaffPost[]
  showStaff: boolean
  selectedCode: string | null
  selectedPostId: string | null
  isPlaying: boolean
  /** Live marshal redirects at this minute: newcomers for `from` are being sent to `to` */
  redirects?: { from: string; to: string }[]
  /** Staggered exit: people still seated inside, waiting for their section to be released */
  heldInVenue?: number
  /** Side-by-side mode: a shorter legend */
  compact?: boolean
}>()

const emit = defineEmits<{
  'select-station': [code: string | null]
  'select-post': [id: string | null]
}>()

const mapContainer = ref<HTMLDivElement | null>(null)
const canvas2d = ref<HTMLCanvasElement | null>(null)
const flowCanvas = ref<HTMLCanvasElement | null>(null)
const containerSize = ref({ w: 720, h: 520 })
const using2dFallback = ref(false)
const cameraTick = ref(0)
const hoverCode = ref<string | null>(null)

const zoom2d = ref(14.4)
const centerLng2d = ref(props.venue?.center_lng ?? 101.7147)
const centerLat2d = ref(props.venue?.center_lat ?? 3.1557)

let isDragging = false
let dragStartX = 0
let dragStartY = 0
let dragStartLng = 0
let dragStartLat = 0
let mapInstance: maplibregl.Map | null = null
// Once someone pans or zooms, stop re-framing the map for them
let userMoved = false
let mapStyleLoaded = false
let resizeObserver: ResizeObserver | null = null
let draw2dRaf: number | null = null
let flowRaf: number | null = null
let flowClockSec = 0
let lastFlowTs = 0

const tileCache = new Map<string, HTMLImageElement | 'loading' | 'error'>()
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'
const SOURCE_ID = 'orbit-routes'
const CASING_ID = 'orbit-routes-casing'
const LINE_ID = 'orbit-routes-line'
const RIDE_SOURCE_ID = 'orbit-rides'
const RIDE_LINE_ID = 'orbit-rides-line'
const RIDE = '#0f766e'
const HEAT_SOURCE_ID = 'orbit-heat'
const HEAT_ID = 'orbit-heat-layer'
const REDIRECT = '#1d4ed8'
/**
 * People within one 40 m stretch of street at which it counts as packed: about 2 people per m²
 * on a 6 m wide footpath, the point where walking slows to a shuffle.
 */
const PACKED_PER_STRETCH = 480
const STRETCH_M = 40
const INK = '#27272a'

function probeWebGL2(): boolean {
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') as WebGL2RenderingContext | null
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

function pathOf(s: Station) {
  return props.scenario === 'plan' ? s.pathPlan : s.pathNone
}

function shareOf(s: Station) {
  return props.scenario === 'plan' ? s.plannedPct : s.defaultPct
}

function lineWidth(s: Station) {
  return Math.max(1.5, Math.min(9, 1.5 + shareOf(s) / 4))
}

function statusOf(code: string) {
  return props.live[code]?.status || 'ok'
}

function buildRoutesGeoJson(): GeoJSON.FeatureCollection {
  const sel = props.selectedCode
  const features: GeoJSON.Feature[] = props.stations
    .filter((s) => pathOf(s).length >= 2 && shareOf(s) >= 0.5)
    .map((s) => {
      const isSel = sel === s.code
      return {
        type: 'Feature',
        properties: {
          color: INK,
          width: isSel ? lineWidth(s) + 1.5 : lineWidth(s),
          opacity: sel ? (isSel ? 0.9 : 0.12) : 0.55,
        },
        geometry: { type: 'LineString', coordinates: pathOf(s) },
      }
    })
  return { type: 'FeatureCollection', features }
}

/** Bus loops from a shuttle bay to the station it serves. There are no event shuttles without a plan */
function rideStations() {
  if (props.scenario !== 'plan') return []
  return props.stations.filter((s) => s.rideTo && s.plannedPct >= 0.5 && statusOf(s.code) !== 'closed')
}

function buildRidesGeoJson(): GeoJSON.FeatureCollection {
  const sel = props.selectedCode
  return {
    type: 'FeatureCollection',
    features: rideStations().map((s) => ({
      type: 'Feature',
      properties: { opacity: sel ? (sel === s.code ? 0.9 : 0.12) : 0.7 },
      geometry: { type: 'LineString', coordinates: s.rideTo!.path },
    })),
  }
}

function metersBetween(a: [number, number], b: [number, number]) {
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const lat = ((a[1] + b[1]) / 2) * (Math.PI / 180)
  return 6371000 * Math.hypot(dLat, dLng * Math.cos(lat))
}

/**
 * Street crowding: the people walking each route are spread along it in 40 m stretches, so where routes
 * share a street the heat adds up. Queues that spill out of a full station show as heat around it.
 */
function buildHeatGeoJson(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  const push = (lng: number, lat: number, w: number) =>
    features.push({ type: 'Feature', properties: { w }, geometry: { type: 'Point', coordinates: [lng, lat] } })
  for (const s of props.stations) {
    const lv = props.live[s.code]
    if (!lv) continue
    const path = pathOf(s)
    if (lv.walking > 0 && path.length >= 2) {
      const segs = path.slice(1).map((p, i) => metersBetween(path[i]!, p))
      const total = segs.reduce((a, b) => a + b, 0)
      const n = Math.max(3, Math.min(150, Math.round(total / STRETCH_M)))
      const per = lv.walking / n
      for (let i = 0; i < n; i++) {
        let target = ((i + 0.5) / n) * total
        let k = 0
        while (k < segs.length - 1 && target > segs[k]!) target -= segs[k++]!
        const f = segs[k]! > 0 ? Math.min(1, target / segs[k]!) : 0
        const a = path[k]!
        const b = path[k + 1]!
        push(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, per)
      }
    }
    // Queue beyond what fits inside the station waits on the pavement around it
    const outside = lv.queue - s.capacity * 0.6
    if (outside > 0) {
      const ring = 10
      for (let i = 0; i < ring; i++) {
        const ang = (i / ring) * Math.PI * 2
        const rM = i % 2 ? 60 : 30
        const dLat = (rM * Math.sin(ang)) / 111000
        const dLng = (rM * Math.cos(ang)) / (111000 * Math.cos((s.lat * Math.PI) / 180))
        push(s.lng + dLng, s.lat + dLat, outside / ring)
      }
    }
  }
  return { type: 'FeatureCollection', features }
}

// ---------- projection ----------

function lngLatToTileXY(lng: number, lat: number, zoom: number) {
  const scale = Math.pow(2, zoom)
  const x = ((lng + 180) / 360) * scale
  const latRad = (lat * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale
  return { x, y }
}

function projectPoint(lng: number, lat: number): { x: number; y: number } | null {
  if (!using2dFallback.value && mapInstance) {
    const p = mapInstance.project([lng, lat])
    return { x: p.x, y: p.y }
  }
  const { w, h } = containerSize.value
  if (!w || !h) return null
  const c = lngLatToTileXY(centerLng2d.value, centerLat2d.value, zoom2d.value)
  const p = lngLatToTileXY(lng, lat, zoom2d.value)
  return { x: w / 2 + (p.x - c.x) * 256, y: h / 2 + (p.y - c.y) * 256 }
}

function sampleAt(pts: { x: number; y: number }[], t: number) {
  let total = 0
  const lens: number[] = []
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)
    lens.push(l)
    total += l
  }
  if (total < 0.1) return pts[0]!
  let target = t * total
  for (let i = 0; i < lens.length; i++) {
    const l = lens[i]!
    if (target <= l || i === lens.length - 1) {
      const f = l > 0 ? target / l : 0
      return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * f, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * f }
    }
    target -= l
  }
  return pts[pts.length - 1]!
}

// ---------- overlay: queue rings + people walking ----------

function drawFlowOverlay() {
  const canvas = flowCanvas.value
  if (!canvas) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth || containerSize.value.w
  const h = canvas.clientHeight || containerSize.value.h
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, w, h)
  const sel = props.selectedCode

  // Queue size ring: area grows with the number of people waiting
  for (const s of props.stations) {
    const lv = props.live[s.code]
    if (!lv || lv.queue < 20) continue
    if (sel && sel !== s.code) continue
    const pt = projectPoint(s.lng, s.lat)
    if (!pt) continue
    const r = 14 + Math.min(46, Math.sqrt(lv.queue) * 0.38)
    const meta = STATUS_META[lv.status]
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2)
    ctx.fillStyle = meta.color
    ctx.globalAlpha = 0.14
    ctx.fill()
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 1.5
    ctx.strokeStyle = meta.color
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  // 2D fallback has no WebGL heatmap: draw soft blobs from the same data
  if (using2dFallback.value) {
    for (const f of buildHeatGeoJson().features) {
      const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates as [number, number]
      const pt = projectPoint(lng, lat)
      if (!pt) continue
      const k = Math.min(1, (f.properties as { w: number }).w / PACKED_PER_STRETCH)
      if (k < 0.05) continue
      const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, 18)
      g.addColorStop(0, `rgba(${k > 0.6 ? '220,38,38' : '245,158,11'},${0.15 + k * 0.45})`)
      g.addColorStop(1, 'rgba(245,158,11,0)')
      ctx.fillStyle = g
      ctx.fillRect(pt.x - 18, pt.y - 18, 36, 36)
    }
  }

  // Marshal redirects: an animated arrow from the filling station to where newcomers are sent instead
  for (const r of props.scenario === 'plan' ? props.redirects || [] : []) {
    const a = props.stations.find((s) => s.code === r.from)
    const b = props.stations.find((s) => s.code === r.to)
    if (!a || !b) continue
    if (sel && sel !== a.code && sel !== b.code) continue
    const p0 = projectPoint(a.lng, a.lat)
    const p1 = projectPoint(b.lng, b.lat)
    if (!p0 || !p1) continue
    const mx = (p0.x + p1.x) / 2
    const my = (p0.y + p1.y) / 2
    const dx = p1.x - p0.x
    const dy = p1.y - p0.y
    const cx = mx - dy * 0.25
    const cy = my + dx * 0.25
    ctx.save()
    ctx.strokeStyle = REDIRECT
    ctx.lineWidth = 2.5
    ctx.setLineDash([8, 6])
    ctx.lineDashOffset = -flowClockSec * 24
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.quadraticCurveTo(cx, cy, p1.x, p1.y)
    ctx.stroke()
    // Arrowhead, stopping short of the destination pin
    const t = 0.88
    const ex = (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * cx + t * t * p1.x
    const ey = (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * cy + t * t * p1.y
    const ang = Math.atan2(p1.y - cy, p1.x - cx)
    ctx.setLineDash([])
    ctx.fillStyle = REDIRECT
    ctx.beginPath()
    ctx.moveTo(ex + Math.cos(ang) * 8, ey + Math.sin(ang) * 8)
    ctx.lineTo(ex + Math.cos(ang + 2.5) * 8, ey + Math.sin(ang + 2.5) * 8)
    ctx.lineTo(ex + Math.cos(ang - 2.5) * 8, ey + Math.sin(ang - 2.5) * 8)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

function stepFlowLoop(ts: number) {
  if (!lastFlowTs) lastFlowTs = ts
  const dt = Math.min(0.1, (ts - lastFlowTs) / 1000)
  lastFlowTs = ts
  if (props.isPlaying) flowClockSec += dt
  drawFlowOverlay()
  flowRaf = props.isPlaying ? requestAnimationFrame(stepFlowLoop) : null
}

function kickFlowLoop() {
  if (props.isPlaying) {
    if (flowRaf === null) {
      lastFlowTs = 0
      flowRaf = requestAnimationFrame(stepFlowLoop)
    }
  } else {
    if (flowRaf !== null) cancelAnimationFrame(flowRaf)
    flowRaf = null
    drawFlowOverlay()
  }
}

// ---------- DOM markers ----------

const venuePos = computed(() => {
  void cameraTick.value
  if (!props.venue) return null
  return projectPoint(props.venue.center_lng, props.venue.center_lat)
})

const gateMarkers = computed(() => {
  void cameraTick.value
  return (props.venue?.exit_gates || [])
    .map((g) => {
      const pt = projectPoint(g.lng, g.lat)
      return pt ? { id: g.id, name: shortGate(g.name), short: shortGate(g.name).replace(/^Gate\s+/i, ''), ...pt } : null
    })
    .filter((g): g is NonNullable<typeof g> => Boolean(g))
})

const stationMarkers = computed(() => {
  void cameraTick.value
  return props.stations
    .map((s) => {
      const pt = projectPoint(s.lng, s.lat)
      if (!pt) return null
      const lv = props.live[s.code]
      const status = lv?.status || 'ok'
      return {
        ...s,
        ...pt,
        lv,
        status,
        color: STATUS_META[status].color,
        isSelected: props.selectedCode === s.code,
        showLabel: props.selectedCode === s.code || hoverCode.value === s.code,
        dim: Boolean(props.selectedCode && props.selectedCode !== s.code),
      }
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
})

const postMarkers = computed(() => {
  void cameraTick.value
  if (!props.showStaff || props.scenario !== 'plan') return []
  // Keep every staff badge clear of station pins, gates and other badges
  const taken: { x: number; y: number }[] = [
    ...stationMarkers.value.map((m) => ({ x: m.x, y: m.y })),
    ...gateMarkers.value.map((g) => ({ x: g.x, y: g.y })),
  ]
  const offsets = [
    { x: 0, y: 0 },
    { x: 26, y: -22 },
    { x: 0, y: -28 },
    { x: -26, y: -22 },
    { x: 34, y: 0 },
    { x: -34, y: 0 },
    { x: 26, y: 22 },
    { x: -26, y: 22 },
    { x: 0, y: 30 },
    { x: 0, y: -52 },
  ]
  const clear = (x: number, y: number) => taken.every((t) => Math.abs(t.x - x) > 30 || Math.abs(t.y - y) > 22)
  return props.posts
    .map((p) => {
      const pt = projectPoint(p.lng, p.lat)
      if (!pt) return null
      const start = p.kind === 'station' || p.kind === 'gate' ? 1 : 0
      const off = offsets.slice(start).find((o) => clear(pt.x + o.x, pt.y + o.y)) || offsets[offsets.length - 1]!
      const pos = { x: pt.x + off.x, y: pt.y + off.y }
      taken.push(pos)
      return {
        ...p,
        x: pos.x,
        y: pos.y,
        icon:
          p.kind === 'pdrm'
            ? 'i-lucide-shield'
            : p.kind === 'barricade'
              ? 'i-lucide-construction'
              : p.kind === 'staging'
                ? 'i-lucide-bus'
                : 'i-lucide-users',
        isSelected: props.selectedPostId === p.id,
      }
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
})

const rideMarkers = computed(() => {
  void cameraTick.value
  return rideStations()
    .map((s) => {
      const pt = projectPoint(s.rideTo!.lng, s.rideTo!.lat)
      return pt ? { code: s.code, num: s.num, name: s.rideTo!.name, mins: s.rideTo!.mins, ...pt, dim: Boolean(props.selectedCode && props.selectedCode !== s.code) } : null
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
})

const redirectLabels = computed(() => {
  void cameraTick.value
  if (props.scenario !== 'plan') return []
  return (props.redirects || [])
    .map((r) => {
      const a = props.stations.find((s) => s.code === r.from)
      const b = props.stations.find((s) => s.code === r.to)
      if (!a || !b) return null
      const p0 = projectPoint(a.lng, a.lat)
      const p1 = projectPoint(b.lng, b.lat)
      if (!p0 || !p1) return null
      // Midpoint of the curved arrow
      const x = (p0.x + p1.x) / 2 - (p1.y - p0.y) * 0.125
      const y = (p0.y + p1.y) / 2 + (p1.x - p0.x) * 0.125
      return { key: `${r.from}-${r.to}`, x, y, from: a, to: b }
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
})

const selectedPost = computed(() => postMarkers.value.find((p) => p.isSelected) || null)

// ---------- 2D fallback tiles ----------

function requestTile(url: string) {
  if (tileCache.has(url)) return tileCache.get(url)
  tileCache.set(url, 'loading')
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    tileCache.set(url, img)
    scheduleDraw2d()
  }
  img.onerror = () => tileCache.set(url, 'error')
  img.src = url
  return 'loading'
}

function draw2dScene() {
  const canvas = canvas2d.value
  if (!canvas || !using2dFallback.value) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth || 720
  const h = canvas.clientHeight || 520
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  containerSize.value = { w, h }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.fillStyle = '#f4f4f5'
  ctx.fillRect(0, 0, w, h)

  const z = Math.round(zoom2d.value)
  const tileSize = 256 * Math.pow(2, zoom2d.value - z)
  const c = lngLatToTileXY(centerLng2d.value, centerLat2d.value, z)
  const maxTile = Math.pow(2, z)
  for (let tx = Math.floor(c.x - w / (2 * tileSize)) - 1; tx <= Math.ceil(c.x + w / (2 * tileSize)) + 1; tx++) {
    for (let ty = Math.floor(c.y - h / (2 * tileSize)) - 1; ty <= Math.ceil(c.y + h / (2 * tileSize)) + 1; ty++) {
      if (ty < 0 || ty >= maxTile) continue
      const wx = ((tx % maxTile) + maxTile) % maxTile
      const dx = w / 2 + (tx - c.x) * tileSize
      const dy = h / 2 + (ty - c.y) * tileSize
      for (const layer of ['World_Light_Gray_Base', 'World_Light_Gray_Reference']) {
        const t = requestTile(`https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/${layer}/MapServer/tile/${z}/${ty}/${wx}`)
        if (t && t !== 'loading' && t !== 'error') ctx.drawImage(t, dx, dy, tileSize + 0.5, tileSize + 0.5)
      }
    }
  }

  const fc = buildRoutesGeoJson()
  for (const f of fc.features) {
    const coords = (f.geometry as GeoJSON.LineString).coordinates
    const p = f.properties as { width: number; opacity: number }
    ctx.save()
    ctx.globalAlpha = p.opacity
    ctx.beginPath()
    coords.forEach(([lng, lat], i) => {
      const pt = projectPoint(lng!, lat!)
      if (!pt) return
      if (i === 0) ctx.moveTo(pt.x, pt.y)
      else ctx.lineTo(pt.x, pt.y)
    })
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = p.width + 3
    ctx.stroke()
    ctx.strokeStyle = INK
    ctx.lineWidth = p.width
    ctx.stroke()
    ctx.restore()
  }
  for (const f of buildRidesGeoJson().features) {
    const coords = (f.geometry as GeoJSON.LineString).coordinates
    ctx.save()
    ctx.globalAlpha = (f.properties as { opacity: number }).opacity
    ctx.setLineDash([6, 6])
    ctx.beginPath()
    coords.forEach(([lng, lat], i) => {
      const pt = projectPoint(lng!, lat!)
      if (!pt) return
      if (i === 0) ctx.moveTo(pt.x, pt.y)
      else ctx.lineTo(pt.x, pt.y)
    })
    ctx.strokeStyle = RIDE
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
  }
  ctx.restore()
  drawFlowOverlay()
}

function scheduleDraw2d() {
  if (!using2dFallback.value || draw2dRaf !== null) return
  draw2dRaf = requestAnimationFrame(() => {
    draw2dRaf = null
    draw2dScene()
  })
}

function fitToVenue() {
  const pts: [number, number][] = []
  if (props.venue) pts.push([props.venue.center_lng, props.venue.center_lat])
  for (const s of props.stations) pts.push([s.lng, s.lat])
  // Frame the walking area only (the same in every view, so side-by-side maps line up);
  // shuttle loops run off the edge and their destinations are a zoom-out away
  if (!pts.length) return
  if (!using2dFallback.value && mapInstance) {
    const b = new maplibregl.LngLatBounds(pts[0]!, pts[0]!)
    for (const p of pts) b.extend(p)
    mapInstance.fitBounds(b, { padding: { top: 56, bottom: 72, left: 48, right: 48 }, maxZoom: 15.4, duration: 300 })
    return
  }
  const lngs = pts.map((p) => p[0])
  const lats = pts.map((p) => p[1])
  centerLng2d.value = (Math.min(...lngs) + Math.max(...lngs)) / 2
  centerLat2d.value = (Math.min(...lats) + Math.max(...lats)) / 2
  zoom2d.value = 14.2
  cameraTick.value++
  scheduleDraw2d()
}

function zoomStep(delta: number) {
  if (!using2dFallback.value && mapInstance) {
    mapInstance.zoomTo(mapInstance.getZoom() + delta, { duration: 200 })
    return
  }
  zoom2d.value = Math.max(12.2, Math.min(17.5, zoom2d.value + delta))
  cameraTick.value++
  scheduleDraw2d()
}

function on2dPointerDown(e: PointerEvent) {
  isDragging = true
  userMoved = true
  dragStartX = e.clientX
  dragStartY = e.clientY
  dragStartLng = centerLng2d.value
  dragStartLat = centerLat2d.value
}
function on2dPointerMove(e: PointerEvent) {
  if (!isDragging) return
  const scale = 256 * Math.pow(2, zoom2d.value)
  centerLng2d.value = dragStartLng - ((e.clientX - dragStartX) / scale) * 360
  centerLat2d.value = dragStartLat + ((e.clientY - dragStartY) / scale) * 360 * Math.cos((dragStartLat * Math.PI) / 180)
  cameraTick.value++
  scheduleDraw2d()
}
function on2dPointerUp() {
  isDragging = false
}
function on2dWheel(e: WheelEvent) {
  e.preventDefault()
  zoomStep(e.deltaY > 0 ? -0.3 : 0.3)
}

let lastHeatSync = 0
function syncHeat(force = false) {
  if (!mapInstance || !mapStyleLoaded) return
  const now = performance.now()
  if (!force && now - lastHeatSync < 120) return
  lastHeatSync = now
  ;(mapInstance.getSource(HEAT_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(buildHeatGeoJson())
}

function syncRoutes() {
  if (!mapInstance || !mapStyleLoaded) return
  syncHeat(true)
  ;(mapInstance.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(buildRoutesGeoJson())
  ;(mapInstance.getSource(RIDE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(buildRidesGeoJson())
}

function initWebglMap() {
  if (!mapContainer.value || mapInstance) return
  if (typeof (maplibregl as any).setWorkerUrl === 'function') (maplibregl as any).setWorkerUrl(workerUrl)
  mapInstance = new maplibregl.Map({
    container: mapContainer.value,
    style: STYLE_URL,
    center: [props.venue?.center_lng ?? 101.7147, props.venue?.center_lat ?? 3.1557],
    zoom: 14.2,
    attributionControl: false,
  })
  mapInstance.on('load', () => {
    if (!mapInstance) return
    mapStyleLoaded = true
    mapInstance.addSource(SOURCE_ID, { type: 'geojson', data: buildRoutesGeoJson() })
    mapInstance.addLayer({
      id: CASING_ID,
      type: 'line',
      source: SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['+', ['get', 'width'], 3], 'line-opacity': ['get', 'opacity'] },
    })
    mapInstance.addLayer({
      id: LINE_ID,
      type: 'line',
      source: SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': ['get', 'opacity'] },
    })
    mapInstance.addSource(HEAT_SOURCE_ID, { type: 'geojson', data: buildHeatGeoJson() })
    mapInstance.addLayer({
      id: HEAT_ID,
      type: 'heatmap',
      source: HEAT_SOURCE_ID,
      paint: {
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'w'], 0, 0, PACKED_PER_STRETCH, 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 15, 1, 17, 1.6],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 14, 14, 16, 30, 18, 60],
        'heatmap-opacity': 0.85,
        'heatmap-color': [
          'interpolate', ['linear'], ['heatmap-density'],
          0, 'rgba(0,0,0,0)',
          0.12, 'rgba(253,230,138,0.55)',
          0.35, 'rgba(245,158,11,0.75)',
          0.65, 'rgba(220,38,38,0.85)',
          1, 'rgba(127,29,29,0.95)',
        ],
      },
    })
    mapInstance.addSource(RIDE_SOURCE_ID, { type: 'geojson', data: buildRidesGeoJson() })
    mapInstance.addLayer({
      id: RIDE_LINE_ID,
      type: 'line',
      source: RIDE_SOURCE_ID,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': RIDE, 'line-width': 2.5, 'line-dasharray': [2, 2], 'line-opacity': ['get', 'opacity'] },
    })
    fitToVenue()
    cameraTick.value++
    kickFlowLoop()
  })
  const onCamera = () => {
    cameraTick.value++
    if (!props.isPlaying) drawFlowOverlay()
  }
  mapInstance.on('move', onCamera)
  mapInstance.on('movestart', (e) => {
    if ((e as { originalEvent?: Event }).originalEvent) userMoved = true
  })
  mapInstance.on('zoom', onCamera)
  mapInstance.on('click', () => {
    emit('select-station', null)
    emit('select-post', null)
  })
  mapInstance.on('error', () => {
    if (!mapStyleLoaded) {
      mapInstance?.remove()
      mapInstance = null
      using2dFallback.value = true
      nextTick(() => {
        fitToVenue()
        kickFlowLoop()
      })
    }
  })
}

watch(() => props.isPlaying, kickFlowLoop)

watch(
  () => [props.scenario, props.selectedCode, props.stations],
  () => {
    if (using2dFallback.value) scheduleDraw2d()
    else syncRoutes()
    if (!props.isPlaying) drawFlowOverlay()
  },
)

// Live numbers change every animation frame while playing; the heatmap follows at ~8 updates a second
watch(
  () => props.live,
  () => {
    if (using2dFallback.value) scheduleDraw2d()
    else syncHeat()
    if (!props.isPlaying) drawFlowOverlay()
  },
)

watch(
  () => props.venue?.id,
  () => {
    if (props.venue) {
      centerLng2d.value = props.venue.center_lng
      centerLat2d.value = props.venue.center_lat
    }
    nextTick(() => {
      fitToVenue()
      syncRoutes()
    })
  },
)

onMounted(() => {
  using2dFallback.value = !probeWebGL2()
  if (mapContainer.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      for (const e of entries) containerSize.value = { w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }
      cameraTick.value++
      if (using2dFallback.value) scheduleDraw2d()
      else mapInstance?.resize()
      if (!userMoved) fitToVenue()
      drawFlowOverlay()
    })
    resizeObserver.observe(mapContainer.value)
  }
  if (using2dFallback.value) nextTick(() => {
    fitToVenue()
    kickFlowLoop()
  })
  else initWebglMap()
})

onBeforeUnmount(() => {
  if (draw2dRaf !== null) cancelAnimationFrame(draw2dRaf)
  if (flowRaf !== null) cancelAnimationFrame(flowRaf)
  resizeObserver?.disconnect()
  mapInstance?.remove()
  mapInstance = null
})

defineExpose({ fitToVenue })
</script>

<template>
  <div class="relative h-full w-full overflow-hidden bg-zinc-100 select-none">
    <canvas
      v-if="using2dFallback"
      ref="canvas2d"
      class="h-full w-full cursor-grab active:cursor-grabbing"
      @pointerdown="on2dPointerDown"
      @pointermove="on2dPointerMove"
      @pointerup="on2dPointerUp"
      @pointerleave="on2dPointerUp"
      @wheel="on2dWheel"
      @click.self="emit('select-station', null); emit('select-post', null)"
    />
    <div ref="mapContainer" class="h-full w-full" :class="using2dFallback ? 'hidden' : 'block'" />
    <canvas ref="flowCanvas" class="pointer-events-none absolute inset-0 z-10 h-full w-full" />

    <div class="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <!-- Venue -->
      <div
        v-if="venue && venuePos"
        class="absolute -translate-x-1/2 -translate-y-1/2"
        :style="{ left: `${venuePos.x}px`, top: `${venuePos.y}px` }"
        :title="venue.name"
      >
        <div class="size-3 rotate-45 border-2 border-white bg-zinc-900 shadow-sm" />
        <div
          v-if="scenario === 'plan' && (heldInVenue || 0) > 50"
          class="absolute left-1/2 top-4 -translate-x-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-[11px] text-white shadow-sm"
        >
          <span class="font-mono tabular-nums">{{ nf.format(Math.round(heldInVenue || 0)) }}</span> seated, leaving by section
        </div>
      </div>

      <!-- Marshal redirect labels -->
      <div
        v-for="r in redirectLabels"
        :key="r.key"
        class="absolute -translate-x-1/2 -translate-y-1/2"
        :style="{ left: `${r.x}px`, top: `${r.y}px` }"
      >
        <div class="whitespace-nowrap rounded-md border border-blue-700 bg-white px-1.5 py-0.5 text-[11px] text-blue-800 shadow-sm">
          {{ r.from.num }} full soon · marshals send to {{ r.to.num }}
        </div>
      </div>

      <!-- Exit gates -->
      <div
        v-for="g in gateMarkers"
        :key="g.id"
        class="absolute -translate-x-1/2 -translate-y-1/2"
        :style="{ left: `${g.x}px`, top: `${g.y}px` }"
        :title="g.name"
      >
        <div class="flex h-5 min-w-5 items-center justify-center rounded-sm border border-zinc-900 bg-white px-1 font-mono text-[11px] font-medium text-zinc-900">
          {{ g.short.slice(0, 1) }}
        </div>
      </div>

      <!-- Stations -->
      <div
        v-for="m in stationMarkers"
        :key="m.code"
        class="absolute -translate-x-1/2 -translate-y-1/2"
        :class="m.isSelected ? 'z-30' : 'z-20'"
        :style="{ left: `${m.x}px`, top: `${m.y}px` }"
      >
        <button
          type="button"
          class="pointer-events-auto flex size-7 items-center justify-center rounded-full font-mono text-xs font-medium text-white shadow-sm ring-2 transition-[opacity,box-shadow] duration-150"
          :class="[m.isSelected ? 'ring-zinc-900' : 'ring-white', m.dim ? 'opacity-40 hover:opacity-100' : '']"
          :style="m.status === 'closed' ? { backgroundColor: '#ffffff', color: m.color, boxShadow: `inset 0 0 0 2px ${m.color}` } : { backgroundColor: m.color }"
          :aria-label="`${m.num}. ${m.name}`"
          @mouseenter="hoverCode = m.code"
          @mouseleave="hoverCode = null"
          @click.stop="emit('select-station', m.isSelected ? null : m.code)"
        >
          <UIcon v-if="m.status === 'closed'" name="i-lucide-x" class="size-4" />
          <template v-else>{{ m.num }}</template>
        </button>
        <div
          v-if="m.showLabel"
          class="pointer-events-none absolute bottom-full left-1/2 mb-2 w-max max-w-64 -translate-x-1/2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md"
        >
          <div class="flex items-center gap-2 font-medium text-zinc-900">
            <UIcon :name="modeIcon(m.mode)" class="size-4 text-zinc-500" />
            {{ m.num }}. {{ m.name }}
          </div>
          <div v-if="m.status === 'closed'" class="mt-1 text-zinc-600">Out of service in this scenario</div>
          <div v-else-if="m.lv" class="mt-1 flex items-center gap-2 tabular-nums text-zinc-600">
            <span class="size-2 rounded-full" :style="{ backgroundColor: m.color }" />
            <span>{{ STATUS_META[m.status].label }}</span>
            <span class="text-zinc-400">·</span>
            <span>{{ nf.format(m.lv.queue) }} waiting</span>
            <span class="text-zinc-400">·</span>
            <span>{{ formatWait(m.lv.wait) }} wait</span>
          </div>
        </div>
      </div>

      <!-- Where each shuttle loop goes -->
      <div
        v-for="r in rideMarkers"
        :key="`ride-${r.code}`"
        class="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-150"
        :class="r.dim ? 'opacity-30' : ''"
        :style="{ left: `${r.x}px`, top: `${r.y}px` }"
        :title="`Shuttle from ${r.num} to ${r.name}, ${r.mins} min ride`"
      >
        <div class="size-2.5 rounded-full border-2 border-teal-700 bg-white" />
        <div class="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-md border border-teal-700 bg-white px-1.5 py-0.5 text-[11px] text-teal-800 shadow-sm">
          <UIcon name="i-lucide-train-front" class="size-3.5" />
          <span class="max-w-36 truncate">{{ r.name }}</span>
          <span class="font-mono tabular-nums text-teal-700/70">{{ r.mins }}m</span>
        </div>
      </div>

      <!-- Staff posts -->
      <div
        v-for="p in postMarkers"
        :key="p.id"
        class="absolute -translate-x-1/2 -translate-y-1/2"
        :class="p.isSelected ? 'z-40' : 'z-20'"
        :style="{ left: `${p.x}px`, top: `${p.y}px` }"
      >
        <button
          type="button"
          class="pointer-events-auto flex h-6 items-center gap-1 rounded-md border px-1.5 font-mono text-[11px] font-medium shadow-sm transition-colors duration-150"
          :class="p.isSelected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500'"
          :aria-label="`${p.label}: ${p.headcount} ${p.unit}`"
          @click.stop="emit('select-post', p.isSelected ? null : p.id)"
        >
          <UIcon :name="p.icon" class="size-3.5" />
          {{ p.headcount }}
        </button>
      </div>
    </div>

    <!-- Selected post card -->
    <div
      v-if="selectedPost"
      class="absolute left-3 top-3 z-40 w-72 rounded-xl border border-zinc-200 bg-white p-4 text-xs shadow-md"
    >
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="text-sm font-medium text-zinc-900">{{ selectedPost.label }}</div>
          <div class="mt-0.5 tabular-nums text-zinc-500">{{ selectedPost.headcount }} {{ selectedPost.unit }}</div>
        </div>
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close" @click="emit('select-post', null)" />
      </div>
      <p class="mt-2 leading-relaxed text-zinc-700">{{ selectedPost.instruction }}</p>
    </div>

    <!-- Legend -->
    <div class="pointer-events-none absolute bottom-3 left-3 z-30 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-zinc-200 bg-white/95 px-3 py-2 text-[11px] text-zinc-600 shadow-xs">
      <span v-for="(meta, key) in STATUS_META" :key="key" class="pointer-events-auto flex items-center gap-1.5" :title="meta.hint">
        <span class="size-2.5 rounded-full" :style="{ backgroundColor: meta.color }" />
        {{ meta.label }}
      </span>
      <span class="flex items-center gap-1.5 border-l border-zinc-200 pl-4" title="People walking on the street. Packed means about 2 people per square metre, where walking slows to a shuffle">
        <span class="h-2 w-12 rounded-full" style="background: linear-gradient(90deg, rgba(253,230,138,0.8), #f59e0b, #dc2626, #7f1d1d)" />
        Street: quiet to packed
      </span>
      <span v-if="scenario === 'plan'" class="flex items-center gap-1.5">
        <span class="w-5 border-t-2 border-dashed border-blue-700" />
        Marshal redirect
      </span>
      <span v-if="!compact" class="flex items-center gap-1.5">
        <span class="h-1 w-5 rounded-full bg-zinc-800" />
        Thicker = bigger share
      </span>
      <span v-if="rideMarkers.length && !compact" class="flex items-center gap-1.5">
        <span class="w-5 border-t-2 border-dashed border-teal-700" />
        Shuttle ride
      </span>
      <span v-if="!compact" class="flex items-center gap-1.5">
        <span class="flex size-4 items-center justify-center rounded-sm border border-zinc-900 bg-white font-mono text-[9px] text-zinc-900">N</span>
        Exit gate
      </span>
      <span v-if="!compact" class="flex items-center gap-1.5">
        <span class="size-2.5 rotate-45 bg-zinc-900" />
        Venue
      </span>
    </div>

    <div class="absolute bottom-3 right-3 z-30 flex items-center gap-1 rounded-lg border border-zinc-200 bg-white/95 p-1 shadow-xs">
      <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-plus" aria-label="Zoom in" @click="zoomStep(0.6)" />
      <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-minus" aria-label="Zoom out" @click="zoomStep(-0.6)" />
      <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-maximize-2" aria-label="Fit map" @click="fitToVenue()" />
    </div>
  </div>
</template>
