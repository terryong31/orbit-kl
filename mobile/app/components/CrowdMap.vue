<script setup lang="ts">
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Bus, Checkpoint } from '~~/shared/types'

/**
 * The crowd map: walkways coloured by how packed they are, stations by their queue,
 * live buses, and (when navigating) your route, checkpoints and position.
 */
const props = withDefaults(
  defineProps<{
    route?: [number, number][]
    checkpoints?: Checkpoint[]
    scanned?: string[]
    position?: [number, number] | null
    heading?: number | null
    follow?: boolean
    showBuses?: boolean
    focus?: string
    /** Position updates every frame (demo walk): move the camera with it instead of easing */
    smooth?: boolean
  }>(),
  { showBuses: true, follow: false },
)
const emit = defineEmits<{ station: [code: string]; moved: [] }>()

const el = ref<HTMLDivElement>()
let map: maplibregl.Map | null = null
let timer: ReturnType<typeof setInterval> | undefined
let resizeObserver: ResizeObserver | null = null
const busSource = ref<'live' | 'mock' | null>(null)
const busCount = ref(0)
const ready = ref(false)

const colorMode = useColorMode()
const dark = computed(() => colorMode.value === 'dark')
// Map colours per theme; the walkway scale stays green to red in both
const C = computed(() =>
  dark.value
    ? { style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json', bg: '#09090b', ink: '#fafafa', label: '#e4e4e7', soft: '#a1a1aa', route: '#5eead4', bus: '#93c5fd', quiet: '#34d399', mid: '#fbbf24', packed: '#fb7185', stadium: '#ffffff' }
    : { style: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json', bg: '#ffffff', ink: '#18181b', label: '#27272a', soft: '#71717a', route: '#0d9488', bus: '#2563eb', quiet: '#10b981', mid: '#f59e0b', packed: '#e11d48', stadium: '#18181b' },
)
const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection

function pointFC(items: { lng: number; lat: number; [k: string]: any }[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: items.map(({ lng, lat, ...p }) => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [lng, lat] } })),
  }
}

async function refreshCrowd() {
  if (!map) return
  const c = await $fetch<any>('/api/crowd').catch(() => null)
  if (!c || !map) return
  ;(map.getSource('paths') as maplibregl.GeoJSONSource)?.setData(c.paths)
  ;(map.getSource('stations') as maplibregl.GeoJSONSource)?.setData(
    pointFC(c.stations.map((s: any) => ({ lng: s.lng, lat: s.lat, code: s.code, name: s.name, status: s.status, wait: `${s.waitMin} min`, focus: s.code === props.focus ? 1 : 0 }))),
  )
  if (c.stadium) {
    ;(map.getSource('stadium') as maplibregl.GeoJSONSource)?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [c.stadium] },
    } as any)
  }
  ;(map.getSource('gates') as maplibregl.GeoJSONSource)?.setData(pointFC(c.gates.map((g: any) => ({ lng: g.lng, lat: g.lat, label: g.id, load: g.load }))))
}

async function refreshBuses() {
  if (!map || !props.showBuses) return
  const b = await $fetch<{ buses: Bus[]; source: 'live' | 'mock' }>('/api/live/buses').catch(() => null)
  if (!b || !map) return
  busSource.value = b.source
  busCount.value = b.buses.length
  ;(map.getSource('buses') as maplibregl.GeoJSONSource)?.setData(pointFC(b.buses.map((x) => ({ lng: x.lng, lat: x.lat, route: x.route, bearing: x.bearing }))))
}

function setRoute() {
  if (!map || !ready.value) return
  ;(map.getSource('route') as maplibregl.GeoJSONSource)?.setData(
    props.route?.length
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: props.route } }] }
      : empty,
  )
  const done = new Set(props.scanned || [])
  ;(map.getSource('checkpoints') as maplibregl.GeoJSONSource)?.setData(
    pointFC((props.checkpoints || []).map((c, i) => ({ lng: c.lng, lat: c.lat, n: String(i + 1), done: done.has(c.id) ? 1 : 0 }))),
  )
}

function setPosition() {
  if (!map || !ready.value) return
  ;(map.getSource('me') as maplibregl.GeoJSONSource)?.setData(
    props.position ? pointFC([{ lng: props.position[0], lat: props.position[1], heading: props.heading ?? 0 }]) : empty,
  )
  if (props.follow && props.position) {
    const camera = { center: props.position, zoom: 17.2, pitch: 50, bearing: props.heading ?? map.getBearing() }
    if (props.smooth) map.jumpTo(camera)
    else map.easeTo({ ...camera, duration: 800 })
  }
}

function fitOverview() {
  if (!map) return
  const pts: [number, number][] = props.route?.length
    ? props.route
    : [
        [101.6862, 3.0505],
        [101.6955, 3.0625],
        [101.7115, 3.0768],
      ]
  const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0]!, pts[0]!))
  map.fitBounds(b, { padding: { top: props.route?.length ? 96 : 40, bottom: 48, left: 32, right: 48 }, duration: 0, maxZoom: 16.5 })
}

function initMap() {
  if (typeof (maplibregl as any).setWorkerUrl === 'function') (maplibregl as any).setWorkerUrl(workerUrl)
  const c = C.value
  const statusColor = ['match', ['get', 'status'], 'quiet', c.quiet, 'okay', c.mid, c.packed]
  ready.value = false
  map = new maplibregl.Map({
    container: el.value!,
    style: c.style,
    center: [101.6914, 3.0566],
    zoom: 14.6,
    attributionControl: { compact: true },
    pitchWithRotate: false,
  })
  map.on('dragstart', () => emit('moved'))
  // The container can size itself after the map starts (flex layouts, tab switches)
  let fitted = false
  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(() => {
    map?.resize()
    if (!fitted && ready.value && el.value!.clientHeight > 0) {
      fitted = true
      if (!props.follow || !props.position) fitOverview()
    }
  })
  resizeObserver.observe(el.value!)
  map.on('load', () => {
    const m = map!
    m.addSource('paths', { type: 'geojson', data: empty })
    m.addSource('route', { type: 'geojson', data: empty })
    m.addSource('stations', { type: 'geojson', data: empty })
    m.addSource('gates', { type: 'geojson', data: empty })
    m.addSource('buses', { type: 'geojson', data: empty })
    m.addSource('checkpoints', { type: 'geojson', data: empty })
    m.addSource('me', { type: 'geojson', data: empty })
    m.addSource('stadium', { type: 'geojson', data: empty })
    m.addLayer({ id: 'stadium-fill', type: 'fill', source: 'stadium', paint: { 'fill-color': c.stadium, 'fill-opacity': 0.06 } })
    m.addLayer({ id: 'stadium-line', type: 'line', source: 'stadium', paint: { 'line-color': c.soft, 'line-width': 1.5, 'line-opacity': 0.8 } })

    const hasRoute = !!props.route?.length
    m.addLayer({
      id: 'shuttle',
      type: 'line',
      source: 'paths',
      filter: ['has', 'shuttle'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.soft, 'line-width': 2.5, 'line-dasharray': [1, 2], 'line-opacity': 0.8 },
    })
    m.addLayer({
      id: 'paths',
      type: 'line',
      source: 'paths',
      filter: ['!', ['has', 'shuttle']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['interpolate', ['linear'], ['get', 'density'], 0, c.quiet, 0.45, c.mid, 0.8, c.packed],
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3, 17, ['interpolate', ['linear'], ['get', 'density'], 0, 6, 1, 14]],
        'line-opacity': hasRoute ? 0.55 : 0.9,
      },
    })
    m.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.bg, 'line-width': 9 } })
    m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.route, 'line-width': 5 } })
    m.addLayer({
      id: 'buses',
      type: 'circle',
      source: 'buses',
      paint: { 'circle-radius': 5, 'circle-color': c.bus, 'circle-stroke-color': c.bg, 'circle-stroke-width': 2 },
    })
    m.addLayer({
      id: 'buses-label',
      type: 'symbol',
      source: 'buses',
      minzoom: 15,
      layout: { 'text-field': ['get', 'route'], 'text-size': 10, 'text-offset': [0, 1.2], 'text-font': ['Montserrat Medium'] },
      paint: { 'text-color': c.bus, 'text-halo-color': c.bg, 'text-halo-width': 1.5 },
    })
    m.addLayer({
      id: 'gates',
      type: 'circle',
      source: 'gates',
      paint: { 'circle-radius': 10, 'circle-color': c.bg, 'circle-stroke-color': c.soft, 'circle-stroke-width': 1.5 },
    })
    m.addLayer({
      id: 'gates-label',
      type: 'symbol',
      source: 'gates',
      layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-font': ['Montserrat SemiBold'], 'text-allow-overlap': true },
      paint: { 'text-color': c.ink },
    })
    m.addLayer({
      id: 'stations',
      type: 'circle',
      source: 'stations',
      paint: {
        'circle-radius': ['case', ['==', ['get', 'focus'], 1], 11, 8],
        'circle-color': statusColor as any,
        'circle-stroke-color': c.bg,
        'circle-stroke-width': 3,
      },
    })
    m.addLayer({
      id: 'stations-label',
      type: 'symbol',
      source: 'stations',
      layout: {
        'text-field': ['format', ['get', 'name'], { 'font-scale': 1 }, '\n', {}, ['get', 'wait'], { 'font-scale': 0.85 }],
        'text-size': 12,
        'text-offset': [0, 1.4],
        'text-anchor': 'top',
        'text-font': ['Montserrat SemiBold'],
        'text-allow-overlap': false,
      },
      paint: { 'text-color': c.label, 'text-halo-color': c.bg, 'text-halo-width': 1.5 },
    })
    m.addLayer({
      id: 'checkpoints',
      type: 'circle',
      source: 'checkpoints',
      paint: {
        'circle-radius': 11,
        'circle-color': ['case', ['==', ['get', 'done'], 1], c.route, c.bg],
        'circle-stroke-color': c.route,
        'circle-stroke-width': 2,
      },
    })
    m.addLayer({
      id: 'checkpoints-label',
      type: 'symbol',
      source: 'checkpoints',
      layout: { 'text-field': ['get', 'n'], 'text-size': 11, 'text-font': ['Montserrat SemiBold'], 'text-allow-overlap': true },
      paint: { 'text-color': ['case', ['==', ['get', 'done'], 1], c.bg, c.route] },
    })
    m.addLayer({
      id: 'me-halo',
      type: 'circle',
      source: 'me',
      paint: { 'circle-radius': 18, 'circle-color': '#60a5fa', 'circle-opacity': 0.18 },
    })
    m.addLayer({
      id: 'me',
      type: 'circle',
      source: 'me',
      paint: { 'circle-radius': 7, 'circle-color': '#60a5fa', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 },
    })

    m.on('click', 'stations', (e) => {
      const code = e.features?.[0]?.properties?.code
      if (code) emit('station', code)
    })
    m.on('mouseenter', 'stations', () => (m.getCanvas().style.cursor = 'pointer'))
    m.on('mouseleave', 'stations', () => (m.getCanvas().style.cursor = ''))

    // Keep the map credits folded behind the (i) button so they don't cover the legend
    el.value?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    ready.value = true
    fitOverview()
    setRoute()
    setPosition()
    refreshCrowd()
    refreshBuses()
    let tick = 0
    timer = setInterval(() => {
      refreshCrowd()
      if (++tick % 2 === 0) refreshBuses()
    }, 8000)
  })
}

onMounted(initMap)

// Switching light/dark rebuilds the map with the matching basemap
watch(dark, () => {
  clearInterval(timer)
  map?.remove()
  map = null
  nextTick(initMap)
})

watch(() => [props.route, props.checkpoints, props.scanned], setRoute, { deep: true })
watch(() => [props.position, props.heading, props.follow], setPosition)
watch(() => props.focus, refreshCrowd)

onBeforeUnmount(() => {
  clearInterval(timer)
  resizeObserver?.disconnect()
  map?.remove()
  map = null
})

defineExpose({ fitOverview, recenter: () => setPosition() })
</script>

<template>
  <div class="relative h-full w-full overflow-hidden bg-elevated">
    <div ref="el" class="h-full w-full" />
    <div class="pointer-events-none absolute bottom-2 left-2 flex flex-col gap-1 rounded-lg bg-default/80 px-2.5 py-2 text-[11px] text-muted backdrop-blur">
      <div class="flex items-center gap-2">
        <span class="h-1 w-10 rounded-full" :style="{ background: `linear-gradient(90deg, ${C.quiet}, ${C.mid}, ${C.packed})` }" />
        Walkways, quiet to packed
      </div>
      <div v-if="showBuses && busSource" class="flex items-center gap-2">
        <span class="ml-1 mr-3.5 size-2 rounded-full" :style="{ backgroundColor: C.bus }" />
        {{ busCount }} Rapid KL buses · {{ busSource === 'live' ? 'live' : 'sample' }}
      </div>
    </div>
  </div>
</template>
