<script setup lang="ts">
const toast = useToast()
const route = useRoute()
const { journey, load, scan, release, forget } = useJourney()

onMounted(async () => {
  const j = await load()
  if (!j) navigateTo('/', { replace: true })
})

const option = computed(() => journey.value?.option)
const coords = computed(() => (option.value?.route.coords || []) as [number, number][])
const scannedIds = computed(() => journey.value?.scans.map((s) => s.checkpointId) || [])
const checkpoints = computed(() => option.value?.checkpoints || [])
const nextIndex = computed(() => scannedIds.value.length)
const nextCp = computed(() => checkpoints.value[nextIndex.value])
const isShuttle = computed(() => option.value?.mode === 'shuttle')
// Demo tools (fake walk, fake camera): on with ?demo=1, and by default when developing on a desktop.
// Phones get the real camera and GPS unless ?demo=1 is in the link.
const demo = computed(
  () => route.query.demo !== undefined || (import.meta.dev && window.matchMedia('(pointer: fine)').matches),
)

// Position: real GPS, or a simulated walk along the route for demos
const position = ref<[number, number] | null>(null)
const heading = ref<number | null>(null)
const follow = ref(true)
const simulating = ref(false)
let watchId: number | null = null

function setPosition(p: [number, number]) {
  if (position.value && meters(position.value, p) > 2) heading.value = bearing(position.value, p)
  position.value = p
}

function startGps() {
  if (!('geolocation' in navigator)) return
  watchId = navigator.geolocation.watchPosition(
    (pos) => !simulating.value && setPosition([pos.coords.longitude, pos.coords.latitude]),
    () => {},
    { enableHighAccuracy: true, maximumAge: 2000 },
  )
}

// Demo walk: glides along the route at a steady pace, about six times walking speed
const SIM_SPEED = 50 // metres per second
let simFrame = 0
let simDistance = 0
let simLast = 0

function routeCumulative() {
  const c = coords.value
  const acc = [0]
  for (let i = 1; i < c.length; i++) acc.push(acc[i - 1]! + meters(c[i - 1]!, c[i]!))
  return acc
}

function pointAt(distance: number, acc: number[]): { p: [number, number]; bearing: number } | null {
  const c = coords.value
  if (c.length < 2) return null
  let i = acc.findIndex((d) => d > distance)
  if (i <= 0) i = i === 0 ? 1 : c.length - 1
  const a = c[i - 1]
  const b = c[i]
  if (!a || !b) return null
  const seg = (acc[i] ?? 0) - (acc[i - 1] ?? 0) || 1
  const f = Math.min(1, Math.max(0, (distance - acc[i - 1]!) / seg))
  return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], bearing: bearing(a, b) }
}

/** Turn toward the new direction gradually instead of snapping at corners */
function easeHeading(from: number | null, to: number, k: number) {
  if (from === null) return to
  const diff = ((to - from + 540) % 360) - 180
  return (from + diff * k + 360) % 360
}

function stopSimulation() {
  simulating.value = false
  cancelAnimationFrame(simFrame)
}

function toggleSimulation() {
  simulating.value = !simulating.value
  cancelAnimationFrame(simFrame)
  if (!simulating.value) return
  follow.value = true
  const acc = routeCumulative()
  const total = acc[acc.length - 1] || 0
  // Start from wherever the dot is now
  simDistance = position.value ? acc[nearestIndex(coords.value, position.value).index] || 0 : 0
  simLast = performance.now()
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - simLast) / 1000)
    simLast = now
    simDistance = Math.min(total, simDistance + SIM_SPEED * dt)
    const at = pointAt(simDistance, acc)
    // The route went away (cancelled or finished): stop walking
    if (!at || !simulating.value) return stopSimulation()
    const { p, bearing: b } = at
    position.value = p
    heading.value = easeHeading(heading.value, b, Math.min(1, dt * 4))
    if (simDistance >= total) return toggleSimulation()
    simFrame = requestAnimationFrame(tick)
  }
  simFrame = requestAnimationFrame(tick)
}

onMounted(startGps)
onBeforeUnmount(() => {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId)
  cancelAnimationFrame(simFrame)
})

// Turn-by-turn from the street route
const stepIndexes = computed(() => (option.value?.route.steps || []).map((s) => nearestIndex(coords.value, s.loc).index))
const here = computed(() => (position.value && coords.value.length ? nearestIndex(coords.value, position.value) : null))
const offRoute = computed(() => !!here.value && here.value.distance > 40)
const nextStep = computed(() => {
  const steps = option.value?.route.steps || []
  const at = here.value?.index ?? 0
  const i = stepIndexes.value.findIndex((idx, k) => idx > at && k > 0)
  const k = i === -1 ? steps.length - 1 : i
  const step = steps[k]
  if (!step) return null
  const dist = alongRoute(coords.value, at, stepIndexes.value[k]!)
  return { ...instruction(step, isShuttle.value, option.value!.station.name), dist }
})
const remaining = computed(() => alongRoute(coords.value, here.value?.index ?? 0, coords.value.length - 1))
const toCheckpoint = computed(() => {
  if (!nextCp.value) return null
  const from = position.value || coords.value[0]
  if (!from) return null
  const m = meters(from, [nextCp.value.lng, nextCp.value.lat])
  return { m, min: Math.max(1, Math.round(m / 75)) }
})

const googleMaps = computed(() => {
  if (!option.value) return '#'
  const end = coords.value[coords.value.length - 1]!
  const via = checkpoints.value.slice(nextIndex.value, -1).map((c) => `${c.lat},${c.lng}`).join('|')
  const u = new URL('https://www.google.com/maps/dir/')
  u.searchParams.set('api', '1')
  u.searchParams.set('destination', `${end[1]},${end[0]}`)
  if (via && !isShuttle.value) u.searchParams.set('waypoints', via)
  u.searchParams.set('travelmode', isShuttle.value ? 'transit' : 'walking')
  return u.toString()
})

// The route drawer: how much of it shows over the map when collapsed
// The route sheet has three positions: open, peek (summary + Scan) and closed (just the handle)
const PEEK = 176
const HANDLE = 32
type SheetState = 'open' | 'peek' | 'closed'
const sheet = ref<HTMLElement>()
const sheetHeight = ref(480)
const sheetState = ref<SheetState>('peek')
const expanded = computed(() => sheetState.value === 'open')
const drag = ref<number | null>(null)
let dragStartY = 0
let dragBase = 0
let sheetObserver: ResizeObserver | null = null

/** How far the sheet slides down in each position */
const offsets = computed<Record<SheetState, number>>(() => ({
  open: 0,
  peek: Math.max(0, sheetHeight.value - PEEK),
  closed: Math.max(0, sheetHeight.value - HANDLE),
}))
const collapsedShift = computed(() => offsets.value.closed)
const sheetY = computed(() => (drag.value !== null ? drag.value : offsets.value[sheetState.value]))
/** How much of the screen the sheet covers once it settles; the map fills the rest */
const sheetVisible = computed(() => sheetHeight.value - offsets.value[sheetState.value])
const NEXT: Record<SheetState, SheetState> = { closed: 'peek', peek: 'open', open: 'peek' }

watch(sheet, (el) => {
  sheetObserver?.disconnect()
  if (!el) return
  sheetObserver = new ResizeObserver(() => (sheetHeight.value = el.offsetHeight))
  sheetObserver.observe(el)
})
onBeforeUnmount(() => sheetObserver?.disconnect())

function onSheetDown(e: PointerEvent) {
  // Buttons and links inside the sheet keep working as normal
  if ((e.target as HTMLElement).closest('button:not([data-sheet-handle]), a, input')) return
  dragStartY = e.clientY
  dragBase = sheetY.value
  drag.value = dragBase
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function onSheetMove(e: PointerEvent) {
  if (drag.value === null) return
  drag.value = Math.min(collapsedShift.value, Math.max(0, dragBase + e.clientY - dragStartY))
}
function onSheetUp(e: PointerEvent) {
  if (drag.value === null) return
  const moved = Math.abs(e.clientY - dragStartY)
  if (moved < 6) {
    sheetState.value = NEXT[sheetState.value]
  } else {
    // Settle on whichever position is closest to where it was let go
    const y = drag.value
    sheetState.value = (Object.keys(offsets.value) as SheetState[]).reduce((best, k) =>
      Math.abs(offsets.value[k] - y) < Math.abs(offsets.value[best] - y) ? k : best,
    )
  }
  drag.value = null
}

// Scanning
const scanning = ref(false)
const scanner = ref<{ resume: () => void }>()
async function onCode(code: string, relaxed = route.query.demo !== undefined) {
  try {
    const res = await scan(code, relaxed)
    scanning.value = false
    if (res.already) toast.add({ title: 'Already scanned', color: 'neutral' })
    else toast.add({ title: `${res.scanned?.label} checked in`, icon: 'i-lucide-check', color: 'success' })
    if (res.journey.status === 'complete') navigateTo('/claim')
  } catch (e) {
    toast.add({ title: errorText(e), color: 'error' })
    scanner.value?.resume()
  }
}
// In demo mode the scanner shows the next checkpoint's sign and reads it
const demoTarget = ref<{ code: string; short: string; label: string; place: string; link: string } | null>(null)
watch(scanning, async (open) => {
  demoTarget.value = null
  if (!open || !demo.value) return
  const next = await $fetch<any>('/api/dev/next-code', { query: { id: journey.value?.id } }).catch(() => null)
  if (next?.code) demoTarget.value = next
})

// Help
const helping = ref(false)
const REASONS = [
  { id: 'medical', label: 'Someone needs medical help', icon: 'i-lucide-heart-pulse' },
  { id: 'lost', label: 'I’ve lost someone in my group', icon: 'i-lucide-users' },
  { id: 'access', label: 'I can’t manage this walk', icon: 'i-lucide-accessibility' },
  { id: 'other', label: 'Something else', icon: 'i-lucide-circle-help' },
]
async function needHelp(reason: string) {
  try {
    await release(reason)
    helping.value = false
  } catch (e) {
    toast.add({ title: errorText(e), color: 'error' })
  }
}
function startOver() {
  stopSimulation()
  forget()
  navigateTo('/')
}

// Going back: a locked route asks first, because cancelling gives up the voucher
const cancelling = ref(false)
const cancelBusy = ref(false)
function goBack() {
  if (journey.value?.locked && journey.value.status === 'active') cancelling.value = true
  else leaveRoute()
}
async function leaveRoute() {
  stopSimulation()
  cancelBusy.value = true
  try {
    if (journey.value?.status === 'active') await release('cancelled by attendee')
  } catch {}
  const dest = journey.value?.dest.id
  forget()
  cancelBusy.value = false
  cancelling.value = false
  navigateTo(dest ? { path: '/nearby', query: { dest } } : '/')
}

const timeline = computed(() =>
  checkpoints.value.map((c, i) => ({
    title: c.label,
    description: c.notBefore !== undefined && i === nextIndex.value ? `${c.place} · opens ${option.value?.stayUntil}` : c.place,
    icon: i < nextIndex.value ? 'i-lucide-check' : undefined,
    value: i,
  })),
)
</script>

<template>
  <div v-if="journey && option" class="relative h-dvh overflow-hidden">
    <!-- Map with the next instruction on top; it stops where the collapsed drawer starts -->
    <div class="absolute inset-x-0 top-0" :style="{ bottom: `${sheetVisible}px` }">
      <CrowdMap
        :route="coords"
        :checkpoints="checkpoints"
        :scanned="scannedIds"
        :position="position"
        :heading="heading"
        :follow="follow"
        :smooth="simulating"
        :focus="option.station.code"
        @moved="follow = false"
      />

      <div class="pt-safe pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 px-3">
        <UButton
          icon="i-lucide-chevron-left"
          color="neutral"
          variant="solid"
          size="lg"
          aria-label="Back to ways home"
          class="pointer-events-auto mt-1 size-12 shrink-0 justify-center rounded-2xl shadow-lg shadow-black/20"
          @click="goBack"
        />
        <div
          v-if="journey.status === 'active'"
          class="pointer-events-auto mt-1 flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-4 py-3 shadow-lg shadow-black/40"
          :class="offRoute ? 'bg-amber-300 text-zinc-950' : 'bg-inverted text-inverted'"
        >
          <UIcon :name="offRoute ? 'i-lucide-triangle-alert' : nextStep?.icon || 'i-lucide-navigation'" class="size-7 shrink-0" />
          <div class="min-w-0 flex-1">
            <template v-if="offRoute">
              <div class="text-base font-medium leading-tight">You’re off the route</div>
              <div class="text-sm text-zinc-800">Head back toward {{ nextCp?.label || option.station.name }}</div>
            </template>
            <template v-else-if="nextStep">
              <div class="text-sm tabular-nums opacity-60">{{ fmtDistance(nextStep.dist) }}</div>
              <div class="truncate text-base font-medium leading-tight">{{ nextStep.text }}</div>
            </template>
          </div>
        </div>
      </div>

      <div class="absolute bottom-10 right-2 flex flex-col gap-2">
        <UButton
          v-if="!follow"
          icon="i-lucide-locate-fixed"
          color="neutral"
          size="lg"
          aria-label="Follow my position"
          class="size-11 justify-center rounded-full shadow-lg shadow-black/40"
          @click="follow = true"
        />
        <UButton
          :to="googleMaps"
          target="_blank"
          icon="i-lucide-external-link"
          color="neutral"
          variant="solid"
          size="lg"
          aria-label="Open in Google Maps"
          class="size-11 justify-center rounded-full shadow-lg shadow-black/40"
        />
      </div>
    </div>

    <!-- The route panel: a drawer that rests low over the map and pulls up for the checkpoints -->
    <!-- The route sheet: rests low over the map; drag the top or tap it to see the checkpoints -->
    <section
      ref="sheet"
      class="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md touch-none select-none rounded-t-3xl border-t border-default bg-default shadow-[0_-8px_24px_rgb(0_0_0/0.08)]"
      :class="drag === null ? 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]' : ''"
      :style="{ transform: `translateY(${sheetY}px)` }"
      @pointerdown="onSheetDown"
      @pointermove="onSheetMove"
      @pointerup="onSheetUp"
      @pointercancel="onSheetUp"
    >
      <!-- Drag area: the handle and the route summary -->
      <div
        class="cursor-grab touch-none select-none active:cursor-grabbing"
        role="button"
        :aria-expanded="expanded"
        aria-label="Show or hide checkpoints"
        tabindex="0"
        @keydown.enter.space.prevent="sheetState = NEXT[sheetState]"
      >
        <div class="flex justify-center pb-1 pt-3"><span class="h-1.5 w-10 rounded-full bg-accented" /></div>
      </div>
        <div class="pb-safe flex flex-col px-4 pt-2">
          <div
            class="flex select-none items-start justify-between gap-3 text-left"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 text-sm text-muted">
                <span>Gate {{ option.gate }}</span>
                <UIcon name="i-lucide-arrow-right" class="size-3.5" />
                <LinePill :line="option.station.line" :code="option.station.code" />
                <span class="truncate">{{ option.station.name }}</span>
              </div>
              <div class="mt-1 text-lg font-medium text-highlighted">
                <template v-if="journey.status === 'released'">Route unlocked</template>
                <template v-else-if="nextCp">Next: {{ nextCp.label }}<span v-if="toCheckpoint" class="ml-2 text-sm font-normal text-dimmed">{{ fmtDistance(toCheckpoint.m) }} away</span></template>
                <template v-else>{{ option.station.name }}</template>
              </div>
            </div>
            <div class="shrink-0 text-right">
              <div class="text-xs text-dimmed">Home by</div>
              <div class="text-xl tabular-nums">{{ option.arriveAt }}</div>
            </div>
          </div>

          <template v-if="journey.status === 'released'">
            <UButton block size="xl" color="neutral" label="Plan a new way home" class="mt-4 h-13 rounded-xl" @click="startOver" />
            <p class="mt-4 text-sm leading-relaxed text-toned">
              Find the nearest marshal in an orange vest. They’ll help you from here. You’re free to take any route now, and the TnG voucher won’t apply.
            </p>
          </template>

          <template v-else-if="journey.locked">
            <UButton
              block
              size="xl"
              color="primary"
              icon="i-lucide-scan-line"
              :label="`Scan ${nextCp?.label || 'checkpoint'}`"
              class="mt-4 h-13 rounded-xl text-base"
              @click="scanning = true"
            />

            <!-- Shown when the drawer is pulled up -->
            <div class="mt-6 flex items-center justify-between">
              <h3 class="text-sm text-muted">Checkpoints · {{ nextIndex }} of {{ checkpoints.length }} scanned</h3>
            </div>
            <UTimeline
              :items="timeline"
              :model-value="nextIndex"
              color="primary"
              size="xs"
              class="mt-3"
              :ui="{ title: 'text-sm', description: 'text-xs text-dimmed', wrapper: 'pb-3' }"
            />
            <div class="mt-2 flex items-center justify-between border-t border-default pt-2">
              <UButton color="neutral" variant="link" size="md" label="I need help" icon="i-lucide-life-buoy" class="px-0 text-muted" @click="helping = true" />
              <UButton v-if="demo" color="neutral" variant="link" size="md" :label="simulating ? 'Stop walking' : 'Demo: walk the route'" class="px-0 text-dimmed" @click="toggleSimulation" />
            </div>
          </template>

          <template v-else>
            <div class="mt-4 flex gap-2">
              <UButton size="xl" color="neutral" variant="soft" label="Change route" class="h-13 flex-1 justify-center rounded-xl" @click="startOver" />
              <UButton v-if="demo" size="xl" color="neutral" variant="ghost" :label="simulating ? 'Stop' : 'Demo walk'" class="h-13 rounded-xl" @click="toggleSimulation" />
            </div>
            <p class="mt-4 text-sm text-muted">
              {{ fmtDistance(remaining) }} to go. Expect about {{ option.waitMin }} min in the queue at {{ option.station.name }}.
            </p>
          </template>
        </div>
    </section>

    <ScanModal ref="scanner" v-model:open="scanning" :expecting="nextCp?.label" :demo="demo" :demo-target="demoTarget" @code="(c) => onCode(c, demo)" />


    <UModal v-model:open="cancelling" title="Cancel this route?" :ui="{ content: 'max-w-sm', footer: 'justify-stretch gap-2' }">
      <template #description>
        <span class="text-muted">You’ll go back to the ways home, and this route’s {{ option.voucher?.value }} TnG voucher won’t apply.</span>
      </template>
      <template #footer>
        <UButton color="neutral" variant="soft" size="lg" label="Keep my route" class="flex-1 justify-center" @click="cancelling = false" />
        <UButton color="error" size="lg" label="Cancel route" :loading="cancelBusy" class="flex-1 justify-center" @click="leaveRoute" />
      </template>
    </UModal>

    <UDrawer v-model:open="helping" title="What’s happening?" description="Your route will be unlocked and a marshal will help you.">
      <template #body>
        <ul class="space-y-2 pb-4">
          <li v-for="r in REASONS" :key="r.id">
            <button
              type="button"
              class="flex h-14 w-full items-center gap-3 rounded-xl border border-default px-4 text-left text-[15px] transition-colors duration-150 active:bg-elevated"
              @click="needHelp(r.id)"
            >
              <UIcon :name="r.icon" class="size-5 text-muted" />
              {{ r.label }}
            </button>
          </li>
        </ul>
        <p class="pb-2 text-xs text-dimmed">In an emergency, call 999.</p>
      </template>
    </UDrawer>
  </div>
  <div v-else class="flex h-dvh items-center justify-center text-sm text-dimmed">Loading your route</div>
</template>
