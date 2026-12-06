<script setup lang="ts">
/**
 * 3D digital twin of KL Sports City (ported from the root index.html): real OpenStreetMap buildings and roads,
 * with the crowd, queues, heatmap and labels driven by the backend's simulation playback for the run.
 * Only for venues at Bukit Jalil; emits `unavailable` when it cannot run (no WebGL2, no map data) so the
 * parent can fall back to the 2D ExitMap.
 */
import type { SimulationRunRecord, Venue } from '~/types/orbit'
import { nf, snapshotAt, type Scenario, type Station } from '~/composables/usePlanModel'
import { TWIN_DATA_URL, TWIN_ORIGIN } from '~/utils/twin/constants'
import { buildTwinModel, type TwinModel } from '~/utils/twin/model'
import { frameAt, liveScene, playbackFor } from '~/utils/twin/live'
import { exitPhases, phaseCard } from '~/utils/twin/phase'
import { placeOptions, viewChips } from '~/utils/twin/labels'
import { makeSky, minutesOfDay } from '~/utils/twin/sky'
import type { OsmData } from '~/utils/twin/scene/core'
import type { HeatStats } from '~/utils/twin/scene/heat'
import type { TwinScene } from '~/utils/twin/scene/TwinScene'

const props = defineProps<{
  run: SimulationRunRecord
  venue: Venue | null
  stations: Station[]
  minute: number
  scenario: Scenario
  selectedCode: string | null
  isPlaying: boolean
}>()

const emit = defineEmits<{
  'select-station': [code: string | null]
  unavailable: [reason: string]
}>()

const stageEl = ref<HTMLElement | null>(null)
const hostEl = ref<HTMLElement | null>(null)
const navEl = ref<HTMLElement | null>(null)
const compassEl = ref<HTMLElement | null>(null)
const needleEl = ref<SVGElement | null>(null)
const tiltEl = ref<HTMLInputElement | null>(null)
const tiltReadEl = ref<HTMLElement | null>(null)
const twoDEl = ref<HTMLElement | null>(null)
const twoDTxtEl = ref<HTMLElement | null>(null)
const keysBtnEl = ref<HTMLElement | null>(null)
const keysBoxEl = ref<HTMLElement | null>(null)

const loadingText = ref<string | null>('Loading map data…')
const heatOn = ref(true)
const spinOn = ref(true)
const keysOpen = ref(false)
const activeView = ref<string | null>('overview')
const heatStats = ref<HeatStats | null>(null)

// three.js lives outside Vue's reactivity
let twin: TwinScene | null = null
let disposed = false
let lastPicked: string | null = null

// ---------- derived from the run ----------
const crowd = computed(() => props.run.event_intake.crowd_size)
const endTime = computed(() => props.run.event_intake.event_end_time)
const playback = computed(() => playbackFor(props.run, props.scenario))
const model = computed<TwinModel>(() =>
  markRaw(buildTwinModel(props.stations, props.venue, props.run.framework_report.executive_plan || [], TWIN_ORIGIN)),
)
const plannedPct = computed(() => Object.fromEntries(props.stations.map((s) => [s.code, s.plannedPct])))
const chips = computed(() => viewChips(model.value, plannedPct.value))
const places = computed(() => {
  const groups = new Map<string, { id: string; label: string }[]>()
  for (const o of placeOptions(model.value)) {
    const g = groups.get(o.group) || []
    g.push({ id: o.id, label: o.label })
    groups.set(o.group, g)
  }
  return [...groups.entries()]
})
const sky = computed(() => markRaw(makeSky(props.run.framework_report.real_check?.date || props.run.created_at?.slice(0, 10) || '')))
const phases = computed(() => exitPhases(playback.value, props.scenario, crowd.value))

const snap = computed(() => snapshotAt(playback.value, props.stations, props.minute))
const live = computed(() => liveScene(snap.value, model.value, props.scenario, crowd.value, frameAt(playback.value, props.minute)))

const phase = computed(() => {
  const s = snap.value
  const walking = Object.values(s.stations).reduce((n, x) => n + x.walking, 0)
  const limited = props.stations.filter((st) => s.stations[st.code]?.status === 'limited').map((st) => st.name)
  const lastFrame = playback.value.frames[playback.value.frames.length - 1]
  const remaining = Math.max(0, crowd.value - (lastFrame?.cleared_total || 0))
  return phaseCard(phases.value, props.minute, endTime.value, { held: s.held, inside: live.value.inside, queued: s.queued, walking, limited }, remaining)
})

const heatLine = computed(() => {
  const h = heatStats.value
  if (!h) return ''
  return `Worst now: ${h.word} near ${h.at}${h.critHa >= 0.05 ? ` · ${h.critHa.toFixed(1)} ha critical` : ''}`
})

const offMapCount = computed(() => model.value.stations.filter((s) => s.offMap).length)

// ---------- push data into the scene ----------
function pushLive() {
  if (!twin) return
  const pb = playback.value
  twin.setLive(markRaw(live.value), snap.value, snapshotAt(pb, props.stations, props.minute + 15))
  twin.setClock(sky.value, minutesOfDay(endTime.value, props.minute))
}

watch(model, (m) => {
  if (!twin) return
  twin.setModel(m)
  pushLive()
})
watch(() => [props.minute, props.scenario, props.run.id] as const, pushLive)
watch(
  () => props.selectedCode,
  (code) => {
    twin?.setSelected(code)
    if (code && code !== lastPicked) twin?.fly(`st-${code}`)
    lastPicked = null
  },
)

// ---------- overlay controls ----------
function flyTo(id: string) {
  twin?.fly(id)
}

function onPlaceSelect(e: Event) {
  const el = e.target as HTMLSelectElement
  if (el.value) {
    const id = el.value
    if (id.startsWith('st-')) pick(id)
    else flyTo(id)
  }
  el.value = ''
  el.blur()
}

function pick(id: string) {
  twin?.fly(id)
  if (id.startsWith('st-')) {
    const code = id.slice(3)
    lastPicked = code
    emit('select-station', code)
  }
}

function setKeys(open: boolean) {
  keysOpen.value = open
  if (open && stageEl.value && navEl.value && keysBoxEl.value) {
    // sit to the left of the controller, never on top of it
    const s = stageEl.value.getBoundingClientRect()
    const n = navEl.value.getBoundingClientRect()
    keysBoxEl.value.style.right = `${Math.round(s.right - n.left + 8)}px`
  }
}

function onDocPointer(e: PointerEvent) {
  if (!keysOpen.value) return
  const t = e.target as Node
  if (keysBoxEl.value?.contains(t) || keysBtnEl.value?.contains(t)) return
  setKeys(false)
}

function probeWebGL2() {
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

async function loadOsm(): Promise<OsmData> {
  const res = await fetch(TWIN_DATA_URL)
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  const rd = res.body.getReader()
  const chunks: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await rd.read()
    if (done) break
    chunks.push(value)
    got += value.length
    loadingText.value = `Loading OpenStreetMap data… ${Math.round(got / 1024)} KB`
  }
  return JSON.parse(await new Blob(chunks as BlobPart[]).text()) as OsmData
}

onMounted(async () => {
  document.addEventListener('pointerdown', onDocPointer)
  if (!probeWebGL2()) {
    emit('unavailable', 'WebGL2 is not available')
    return
  }
  try {
    const [D, mod] = await Promise.all([loadOsm(), import('~/utils/twin/scene/TwinScene')])
    if (disposed) return
    loadingText.value = 'Building the 3D twin…'
    await nextTick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    if (disposed || !stageEl.value || !hostEl.value) return
    twin = new mod.TwinScene(
      {
        stage: stageEl.value,
        host: hostEl.value,
        nav: navEl.value!,
        compass: compassEl.value!,
        needle: needleEl.value!,
        tilt: tiltEl.value!,
        tiltRead: tiltReadEl.value!,
        twoD: twoDEl.value!,
        twoDTxt: twoDTxtEl.value!,
      },
      markRaw(D),
      TWIN_ORIGIN,
      {
        onPick: pick,
        onView: (id) => (activeView.value = id),
        onHeat: (s) => (heatStats.value = s),
        onState: (s) => {
          heatOn.value = s.heat
          spinOn.value = s.spin
        },
        onHelp: (a) => setKeys(a === 'toggle' ? !keysOpen.value : false),
      },
    )
    spinOn.value = twin.state.spin
    twin.setModel(model.value)
    pushLive()
    if (props.selectedCode) {
      twin.setSelected(props.selectedCode)
      twin.fly(`st-${props.selectedCode}`)
    }
    loadingText.value = null
  } catch (err) {
    console.error('3D twin failed to start', err)
    twin?.dispose()
    twin = null
    loadingText.value = 'The 3D map could not load.'
    emit('unavailable', err instanceof Error ? err.message : String(err))
  }
})

onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('pointerdown', onDocPointer)
  twin?.dispose()
  twin = null
})
</script>

<template>
  <section ref="stageEl" class="twin-stage" aria-label="3D digital twin of KL Sports City">
    <div ref="hostEl" class="twin-three" />
    <div v-if="loadingText" class="loading">{{ loadingText }}</div>

    <div class="views">
      <button
        v-for="c in chips"
        :key="c.id"
        class="chip"
        type="button"
        :aria-pressed="activeView === c.id"
        :title="c.id === 'overview' ? 'Back to the overview (U)' : undefined"
        :aria-keyshortcuts="c.id === 'overview' ? 'U' : undefined"
        @click="c.id.startsWith('st-') ? pick(c.id) : flyTo(c.id)"
      >
        {{ c.label }}
      </button>
      <select class="chip" aria-label="Go to a place" @change="onPlaceSelect">
        <option value="">More places…</option>
        <optgroup v-for="[group, opts] in places" :key="group" :label="group">
          <option v-for="o in opts" :key="o.id" :value="o.id">{{ o.label }}</option>
        </optgroup>
      </select>
    </div>

    <div class="phase" :class="{ alert: phase.alert }" :style="{ '--ph': phase.tone }">
      <div class="ph-top">
        <span class="ph-dot" aria-hidden="true" />
        <b aria-live="polite">{{ phase.name }}</b>
        <span class="ph-in">{{ phase.clock }}<template v-if="phase.since"> · {{ phase.since }}</template></span>
      </div>
      <div class="ph-sub">{{ phase.sub }}</div>
      <div class="ph-bar" aria-hidden="true"><i :style="{ width: `${phase.progress.toFixed(1)}%` }" /></div>
      <div class="ph-next">{{ phase.next }}</div>
      <div class="ph-scn">{{ scenario === 'plan' ? 'With the plan' : 'Without a plan' }}<template v-if="offMapCount"> · {{ offMapCount }} {{ offMapCount === 1 ? 'station lies' : 'stations lie' }} past the map edge</template></div>
    </div>

    <div ref="navEl" class="nav" aria-label="Map navigation">
      <div class="toprow">
        <div class="pad" role="group" aria-label="Move the map">
          <button type="button" data-hold="fwd" aria-label="Move forward" aria-keyshortcuts="W" style="grid-area: w">W</button>
          <button type="button" data-hold="left" aria-label="Move left" aria-keyshortcuts="A" style="grid-area: a">A</button>
          <button type="button" data-hold="back" aria-label="Move back" aria-keyshortcuts="S" style="grid-area: s">S</button>
          <button type="button" data-hold="right" aria-label="Move right" aria-keyshortcuts="D" style="grid-area: d">D</button>
        </div>
        <button ref="compassEl" class="compass" type="button" aria-label="Compass: click to face north, drag to rotate" aria-keyshortcuts="N">
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <g ref="needleEl">
              <path d="M20 5 L25 20 L15 20Z" fill="#dc3c3d" />
              <path d="M20 35 L25 20 L15 20Z" fill="#a6afbb" />
              <text x="20" y="4.4" text-anchor="middle" font-size="6.5" font-weight="600" style="fill: var(--ink)">N</text>
            </g>
            <circle cx="20" cy="20" r="2" fill="#102035" />
          </svg>
          <kbd class="kk" aria-hidden="true">N</kbd>
        </button>
      </div>
      <div class="grp row">
        <button type="button" data-hold="rotL" aria-label="Rotate left" aria-keyshortcuts="Q">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6" /><path d="M4 3v4h4" /></svg><kbd class="kk" aria-hidden="true">Q</kbd>
        </button>
        <button type="button" data-hold="rotR" aria-label="Rotate right" aria-keyshortcuts="E">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 3v4h-4" /></svg><kbd class="kk" aria-hidden="true">E</kbd>
        </button>
      </div>
      <div class="tilt" title="Tilt">
        <button type="button" data-hold="tiltUp" aria-label="Tilt towards the horizon" aria-keyshortcuts="R" style="width: 32px; height: 22px">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg><kbd class="kk" aria-hidden="true">R</kbd>
        </button>
        <input ref="tiltEl" type="range" min="0" max="80" step="1" value="45" aria-label="Tilt angle (0° looks straight down)">
        <button type="button" data-hold="tiltDn" aria-label="Tilt towards top-down" aria-keyshortcuts="F" style="width: 32px; height: 22px">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg><kbd class="kk" aria-hidden="true">F</kbd>
        </button>
        <span ref="tiltReadEl" title="Tilt angle">45°</span>
      </div>
      <div class="grp">
        <button type="button" data-hold="zIn" aria-label="Zoom in" aria-keyshortcuts="+">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><kbd class="kk" aria-hidden="true">+</kbd>
        </button>
        <button type="button" data-hold="zOut" aria-label="Zoom out" aria-keyshortcuts="-">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg><kbd class="kk" aria-hidden="true">−</kbd>
        </button>
      </div>
      <div class="grp">
        <button type="button" :aria-pressed="heatOn" aria-label="Show the congestion heatmap" aria-keyshortcuts="H" title="Congestion heatmap (H)" @click="twin?.toggleHeat()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.4 1.2-3.7 2.3-4.8C9.6 10 10 11.4 11 12c.4-3.3-.2-6 1-9z" /></svg><kbd class="kk" aria-hidden="true">H</kbd>
        </button>
        <button ref="twoDEl" type="button" aria-pressed="false" aria-keyshortcuts="T" aria-label="Switch between 3D and a flat top-down view" style="font-weight: 600; font-size: 12px">
          <span ref="twoDTxtEl">2D</span><kbd class="kk" aria-hidden="true">T</kbd>
        </button>
        <button type="button" :aria-pressed="spinOn" aria-label="Slow rotation when idle" aria-keyshortcuts="O" title="Idle rotation (O)" @click="twin?.toggleSpin()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 8 8" /><path d="M18 9l2 3 2-3" /></svg><kbd class="kk" aria-hidden="true">O</kbd>
        </button>
        <button ref="keysBtnEl" type="button" class="kb" :aria-expanded="keysOpen" aria-label="Show mouse and keyboard controls" style="font-weight: 600" @click="setKeys(!keysOpen)">?</button>
      </div>
    </div>

    <div v-show="heatOn" class="heatkey" role="group" aria-label="Congestion heatmap legend">
      <b>Congestion heatmap</b>
      <div class="hbar" aria-hidden="true" />
      <div class="hlab"><span style="left: 18.75%">Busy</span><span style="left: 43.75%">Crowded</span><span style="left: 68.75%">Critical</span></div>
      <div class="hsub">Walkways: people per m² · streets: walking-corridor density</div>
      <div v-if="heatLine" class="hsub">{{ heatLine }}</div>
    </div>

    <div v-show="keysOpen" ref="keysBoxEl" class="keys">
      <button type="button" class="x" aria-label="Close map controls" @click="setKeys(false); keysBtnEl?.focus()">×</button>
      <h3>Map controls</h3>
      <dl>
        <dt>Left-drag</dt><dd>Move the map</dd>
        <dt>Right-drag</dt><dd>Rotate (left/right) and tilt (up/down)</dd>
        <dt>Shift + drag</dt><dd>Rotate and tilt on a trackpad</dd>
        <dt>Alt + drag</dt><dd>Raise or lower the camera</dd>
        <dt>Middle-drag, scroll</dt><dd>Zoom towards the cursor</dd>
        <dt>Double-click</dt><dd>Zoom in on that spot</dd>
        <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows</dt><dd>Move</dd>
        <dt><kbd>Q</kbd> <kbd>E</kbd></dt><dd>Rotate</dd>
        <dt><kbd>R</kbd> <kbd>F</kbd></dt><dd>Tilt</dd>
        <dt><kbd>+</kbd> <kbd>−</kbd></dt><dd>Zoom</dd>
        <dt><kbd>N</kbd> · <kbd>T</kbd></dt><dd>Face north · 2D/3D</dd>
        <dt><kbd>U</kbd></dt><dd>Back to the overview</dd>
        <dt><kbd>H</kbd> · <kbd>O</kbd></dt><dd>Heatmap on/off · idle rotation</dd>
        <dt><kbd>PgUp</kbd> <kbd>PgDn</kbd></dt><dd>Raise or lower the camera</dd>
        <dt>Keys</dt><dd>Work while the pointer is over the map or focus is inside it</dd>
        <dt>Two fingers</dt><dd>Pinch to zoom, drag to rotate and tilt</dd>
        <dt>Rings</dt><dd>Red ring: what a station can hold. Ground ring: its load now. Dots: 25 people each</dd>
        <dt>Arrows</dt><dd>A station past the map edge, drawn at the edge and pointing to where it is</dd>
      </dl>
    </div>

    <div class="foot">
      <span class="hint">Drag to move · right-drag or Shift-drag to rotate and tilt · scroll to zoom · <kbd>?</kbd> for keys</span>
      <span>Map © OpenStreetMap (ODbL) · crowd: OrbitKL simulation, {{ nf.format(crowd) }} people</span>
    </div>
  </section>
</template>

<style>
/* The twin wears the light dress of the original control centre (index.html, light theme), to match the app.
   Labels are created by three.js outside Vue, so these rules are not scoped; every selector starts at
   .twin-stage so nothing leaks */
.twin-stage {
  color-scheme: light;
  --line: #e3e8ee;
  --line2: #ccd5df;
  --line3: #8795a8;
  --ink: #102035;
  --ink2: #46546a;
  --ink3: #6b778a;
  --stage: #e9eef3;
  --glass: rgba(255, 255, 255, 0.93);
  --glass-solid: rgba(255, 255, 255, 0.98);
  --hover: rgba(16, 32, 53, 0.06);
  --press: rgba(16, 32, 53, 0.11);
  --track: rgba(16, 32, 53, 0.1);
  --on-ink: #ffffff;
  --float: 0 6px 22px rgba(16, 32, 53, 0.14);
  --ptag-bg: #102035;
  --ptag-ink: #ffffff;
  --ctag-ink: #1f2d44;
  position: relative;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--stage);
  color: var(--ink);
  font: 13px/1.45 var(--font-sans, system-ui, sans-serif);
  container-type: size;
  user-select: none;
}
.twin-stage *, .twin-stage *::before, .twin-stage *::after { box-sizing: border-box; min-width: 0 }
.twin-stage button { font: inherit }
.twin-stage button:focus-visible, .twin-stage select:focus-visible, .twin-stage input:focus-visible { outline: 2px solid #338ced; outline-offset: 2px }
.twin-stage.grabbing, .twin-stage.grabbing * { cursor: grabbing !important }
.twin-stage .twin-three { position: absolute; inset: 0; z-index: 0; isolation: isolate }
.twin-stage .twin-three canvas { display: block; touch-action: none; cursor: grab }
.twin-stage .labels { position: absolute; inset: 0; pointer-events: none }
.twin-stage .loading { position: absolute; inset: 0; display: grid; place-items: center; color: var(--ink2); z-index: 2; pointer-events: none; text-align: center; padding: 20px }

.twin-stage .views { position: absolute; top: 12px; left: 12px; right: 326px; display: flex; gap: 6px; flex-wrap: wrap; z-index: 3 }
.twin-stage .chip { cursor: pointer; padding: 0 11px; min-height: 32px; border-radius: 8px; background: var(--glass); border: 1px solid var(--line2); color: var(--ink2); font-weight: 500; max-width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.twin-stage .chip[aria-pressed='true'] { color: var(--ink); border-color: var(--line3) }
.twin-stage select.chip { padding: 0 8px; max-width: 190px }
.twin-stage select.chip option, .twin-stage select.chip optgroup { background: #ffffff; color: var(--ink) }

.twin-stage .phase { --ph: #64748b; position: absolute; top: 12px; right: 12px; z-index: 3; width: 300px; border: 1px solid var(--line2); border-left: 6px solid var(--ph); border-radius: 12px; padding: 10px 14px 11px 12px;
  background: linear-gradient(color-mix(in srgb, var(--ph) 11%, transparent), color-mix(in srgb, var(--ph) 11%, transparent)), var(--glass-solid); box-shadow: var(--float) }
.twin-stage .ph-top { display: flex; align-items: center; gap: 9px }
.twin-stage .ph-dot { width: 11px; height: 11px; border-radius: 50%; background: var(--ph); flex: none }
.twin-stage .phase.alert .ph-dot { animation: twin-phpulse 1.3s ease-out infinite }
@keyframes twin-phpulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ph) 60%, transparent) } 100% { box-shadow: 0 0 0 9px transparent } }
@media (prefers-reduced-motion: reduce) { .twin-stage .phase.alert .ph-dot { animation: none } }
.twin-stage .phase b { font-size: 19px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.15; color: var(--ink) }
.twin-stage .ph-in { margin-left: auto; color: var(--ink2); font-variant-numeric: tabular-nums; white-space: nowrap }
.twin-stage .ph-sub { color: var(--ink); margin: 3px 0 9px 20px }
.twin-stage .ph-bar { height: 5px; border-radius: 3px; background: var(--track); overflow: hidden }
.twin-stage .ph-bar i { display: block; height: 100%; width: 0; background: var(--ph); border-radius: 3px }
.twin-stage .ph-next { color: var(--ink2); margin-top: 6px; font-size: 12px; font-variant-numeric: tabular-nums }
.twin-stage .ph-scn { color: var(--ink3); margin-top: 2px; font-size: 12px }

.twin-stage .nav { position: absolute; right: 12px; bottom: 34px; z-index: 4; display: flex; flex-direction: column; align-items: center; gap: 5px; user-select: none; -webkit-user-select: none }
.twin-stage .nav .grp { display: flex; flex-direction: column; box-shadow: var(--float); background: var(--glass); border: 1px solid var(--line2); border-radius: 10px; overflow: hidden }
.twin-stage .nav .grp.row { flex-direction: row }
.twin-stage .nav button { position: relative; width: 32px; height: 32px; border: 0; background: transparent; color: var(--ink2); cursor: pointer; display: grid; place-items: center; touch-action: none }
.twin-stage .nav button:hover { color: var(--ink); background: var(--hover) }
.twin-stage .nav button:active, .twin-stage .nav button[aria-pressed='true'] { color: var(--ink); background: var(--press) }
.twin-stage .nav .grp button + button { border-top: 1px solid var(--line) }
.twin-stage .nav .grp.row button + button { border-top: 0; border-left: 1px solid var(--line) }
.twin-stage .nav [data-hold='rotL'], .twin-stage .nav [data-hold='rotR'], .twin-stage .nav [data-hold='zIn'], .twin-stage .nav [data-hold='zOut'] { cursor: grab }
.twin-stage .nav svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round }
.twin-stage .toprow { display: flex; align-items: center; gap: 6px }
.twin-stage .pad { display: grid; grid-template-areas: '. w .' 'a s d'; grid-template-columns: repeat(3, 22px); grid-template-rows: repeat(2, 22px); gap: 2px }
.twin-stage .nav .pad button { width: 22px; height: 22px; border-radius: 5px; background: var(--glass); border: 1px solid var(--line2); font: 600 10px/1 var(--font-sans, system-ui); color: var(--ink2) }
.twin-stage .kk { position: absolute; right: 1px; bottom: 0; font: 600 8px/1 var(--font-sans, system-ui); color: var(--ink3); pointer-events: none; background: none; border: 0; padding: 0 }
.twin-stage .compass .kk { right: -2px; bottom: -3px; font-size: 9px; background: var(--glass-solid); border: 1px solid var(--line2); border-radius: 4px; padding: 1px 3px }
.twin-stage .nav .compass { width: 44px; height: 44px; border-radius: 50%; background: var(--glass); border: 1px solid var(--line2); cursor: grab }
.twin-stage .compass svg { width: 38px; height: 38px; stroke: none }
.twin-stage .tilt { display: flex; flex-direction: column; align-items: center; padding: 3px 0 4px; background: var(--glass); border: 1px solid var(--line2); border-radius: 10px; width: 34px }
.twin-stage .tilt input { writing-mode: vertical-lr; direction: rtl; width: 20px; height: 62px; margin: 0; accent-color: var(--ink); cursor: ns-resize }
.twin-stage .tilt span { color: var(--ink3); font-size: 11px; font-variant-numeric: tabular-nums }

.twin-stage .heatkey { position: absolute; left: 12px; bottom: 34px; z-index: 3; width: 210px; background: var(--glass); border: 1px solid var(--line2); border-radius: 8px; padding: 6px 8px; color: var(--ink2); pointer-events: none }
.twin-stage .heatkey b { display: block; color: var(--ink); font-weight: 600; font-size: 12px; margin-bottom: 4px }
.twin-stage .hbar { height: 6px; border-radius: 4px; background: linear-gradient(90deg, rgba(10, 172, 35, 0) 0%, rgba(10, 172, 35, 0.7) 6.25%, #fbb315 18.75%, #f18a59 43.75%, #dc3c3d 68.75%, #b51a26 100%) }
.twin-stage .hlab { position: relative; height: 15px; font-size: 10px }
.twin-stage .hlab span { position: absolute; top: 2px; transform: translateX(-50%); white-space: nowrap }
.twin-stage .hsub { font-size: 10px; line-height: 1.3; color: var(--ink3); font-variant-numeric: tabular-nums }

.twin-stage .keys { position: absolute; right: 58px; bottom: 34px; z-index: 5; width: 270px; max-height: calc(100% - 46px); overflow-y: auto; background: var(--glass-solid); border: 1px solid var(--line2); border-radius: 12px; padding: 10px 12px; color: var(--ink2); user-select: text }
.twin-stage .keys h3 { margin: 0 0 6px; font-size: 13px; color: var(--ink); font-weight: 600; padding-right: 28px }
.twin-stage .keys .x { position: absolute; top: 6px; right: 6px; width: 28px; height: 28px; border: 0; border-radius: 6px; background: transparent; color: var(--ink2); cursor: pointer; font-size: 18px; line-height: 1 }
.twin-stage .keys .x:hover { background: var(--hover); color: var(--ink) }
.twin-stage .keys dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 0 }
.twin-stage .keys dt { color: var(--ink); white-space: nowrap }
.twin-stage .keys dd { margin: 0 }
.twin-stage kbd { font: 11px/1 var(--font-sans, system-ui); border: 1px solid var(--line2); border-radius: 4px; padding: 1px 4px; background: var(--hover) }

.twin-stage .foot { position: absolute; left: 12px; right: 12px; bottom: 8px; z-index: 3; display: flex; gap: 16px; justify-content: space-between; color: var(--ink3); font-size: 11px; pointer-events: none; white-space: nowrap; overflow: hidden }
.twin-stage .foot span { overflow: hidden; text-overflow: ellipsis }

/* labels pinned in 3D */
.twin-stage .tag { box-shadow: var(--float); background: var(--glass); border: 1px solid var(--line2); border-radius: 10px; padding: 8px 10px; width: 200px; color: var(--ink); font: 13px/1.35 var(--font-sans, system-ui) }
.twin-stage .tag .h { display: flex; align-items: center; gap: 7px; font-weight: 600; margin-bottom: 5px }
.twin-stage .tag .r { display: flex; justify-content: space-between; color: var(--ink2); gap: 8px }
.twin-stage .tag .r b { color: var(--ink); font-variant-numeric: tabular-nums }
.twin-stage .tag .f { color: var(--ink2); border-top: 1px solid var(--line); padding-top: 5px; font-variant-numeric: tabular-nums }
.twin-stage .tag .off { margin-left: auto; font-weight: 500; font-size: 11px; color: var(--ink3); border: 1px solid var(--line2); border-radius: 4px; padding: 0 4px }
.twin-stage .tag.mini { width: auto; padding: 5px 9px }
.twin-stage .tag.mini .h { margin: 0 }
.twin-stage .tag.sel { border-color: var(--ink); box-shadow: var(--float), 0 0 0 2px rgba(16, 32, 53, 0.25) }
/* three.js orders labels by distance with an inline z-index; open tags sit above compact ones, the selected one on top */
.twin-stage .labels .tag:not(.mini) { z-index: 99998 !important }
.twin-stage .labels .tag.sel { z-index: 99999 !important }
.twin-stage .tag .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; display: inline-block }
.twin-stage .mbar { height: 5px; border-radius: 3px; background: var(--track); margin: 3px 0 6px; overflow: hidden }
.twin-stage .mbar span { display: block; height: 100%; border-radius: 3px }
.twin-stage .gtag { background: var(--glass); border: 1px solid var(--line2); border-radius: 9px; padding: 4px 9px; color: var(--ink); font: 13px/1.35 var(--font-sans, system-ui); white-space: nowrap }
.twin-stage .gtag b { font-weight: 600 }
.twin-stage .gtag span { color: var(--ink2) }
.twin-stage .ptag { background: var(--ptag-bg); color: var(--ptag-ink); border-radius: 6px; padding: 3px 9px; font: 500 13px var(--font-sans, system-ui); white-space: nowrap }
.twin-stage .labels .gtag, .twin-stage .labels .ptag, .twin-stage .labels .tag .h { pointer-events: auto; cursor: pointer }
.twin-stage .labels .tag { pointer-events: auto }
.twin-stage .labels .gtag:hover, .twin-stage .labels .ptag:hover, .twin-stage .labels .tag .h:hover { text-decoration: underline }

/* small maps: drop the extras first */
@container (max-height: 660px) {
  .twin-stage .nav .tilt { display: none }
  .twin-stage .nav .grp:last-child { flex-direction: row }
  .twin-stage .nav .grp:last-child button + button { border-top: 0; border-left: 1px solid var(--line) }
}
@container (max-height: 560px) { .twin-stage .pad { display: none } }
@container (max-width: 900px) { .twin-stage .hint { display: none } }
@container (max-width: 760px) {
  .twin-stage .views { right: 12px; top: 128px }
  .twin-stage .phase { left: 12px; right: 12px; width: auto }
  .twin-stage .ph-next, .twin-stage .ph-scn, .twin-stage .pad, .twin-stage .kk, .twin-stage .keys { display: none }
}
@media (hover: none) { .twin-stage .pad, .twin-stage .kk { display: none } }
</style>
