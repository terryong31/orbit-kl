<script setup lang="ts">
import type { Bus, Destination, Option, Stand } from '~~/shared/types'

// One screen: each way out of the stadium (gate + station), with the live crowd at that station
const route = useRoute()
const toast = useToast()
const { start, load } = useJourney()
const dest = computed(() => String(route.query.dest || ''))
const stand = ref<Stand>('unsure')
const stepFree = ref(false)

const { data, refresh, status } = await useFetch<{ clock: string; dest: Destination; options: Option[] }>('/api/options', {
  query: { dest, stand, access: computed(() => (stepFree.value ? '1' : '0')) },
})
const { data: buses, refresh: refreshBuses } = await useFetch<{ buses: Bus[]; source: 'live' | 'mock' }>('/api/live/buses')

const view = ref<'list' | 'map'>('list')
const tabs = [
  { label: 'List', value: 'list', icon: 'i-lucide-list' },
  { label: 'Map', value: 'map', icon: 'i-lucide-map' },
]

const updatedAt = ref(Date.now())
const now = ref(Date.now())
let t1: ReturnType<typeof setInterval>
let t2: ReturnType<typeof setInterval>
onMounted(async () => {
  const j = await load()
  if (j && j.locked && j.status === 'active') return navigateTo('/journey', { replace: true })
  t1 = setInterval(async () => {
    await refresh()
    updatedAt.value = Date.now()
  }, 10000)
  t2 = setInterval(() => {
    now.value = Date.now()
    if (Math.round(now.value / 1000) % 30 === 0) refreshBuses()
  }, 1000)
})
onBeforeUnmount(() => {
  clearInterval(t1)
  clearInterval(t2)
})
watch([stand, stepFree], () => (updatedAt.value = Date.now()))
const ago = computed(() => {
  const s = Math.max(0, Math.round((now.value - updatedAt.value) / 1000))
  return s < 5 ? 'just now' : `${s} s ago`
})

const STANDS: { value: Stand; label: string }[] = [
  { value: 'north', label: 'North stand' },
  { value: 'east', label: 'East stand' },
  { value: 'south', label: 'South stand' },
  { value: 'west', label: 'West stand' },
  { value: 'unsure', label: 'Not sure' },
]

const selectedId = ref<Option['id']>('recommended')
watch(
  () => data.value?.options,
  (opts) => {
    if (opts?.length && !opts.some((o) => o.id === selectedId.value)) selectedId.value = opts[0]!.id
  },
  { immediate: true },
)
const selected = computed(() => data.value?.options.find((o) => o.id === selectedId.value))
const nearest = computed(() => data.value?.options.find((o) => o.id === 'nearest'))
// The reasoning reads better as short points than as a paragraph
const points = (text: string) => text.split(/(?<=\.)\s+/).map((p) => p.replace(/\.$/, '')).filter(Boolean)
const sooner = (o: Option) => (nearest.value ? nearest.value.arriveMin - o.arriveMin : 0)

function pickStation(code: string) {
  const o = data.value?.options.find((x) => x.station.code === code && x.id !== 'stay')
  if (o) selectedId.value = o.id
}

const TAG: Record<Option['id'], string> = { nearest: 'Nearest', recommended: 'Recommended', quieter: 'Quieter', stay: 'Stay a little longer', stepfree: 'Step-free' }
const waitTone = (m: number) =>
  m >= 25 ? 'text-rose-700' : m >= 10 ? 'text-amber-700' : 'text-emerald-700'

// Locking
const confirming = ref(false)
const starting = ref(false)
async function go() {
  if (!selected.value) return
  if (selected.value.checkpoints.length) confirming.value = true
  else await begin()
}
async function begin() {
  if (!selected.value || !data.value) return
  starting.value = true
  try {
    await start(data.value.dest, selected.value)
    confirming.value = false
    navigateTo('/journey')
  } catch (e) {
    toast.add({ title: errorText(e), color: 'error' })
  } finally {
    starting.value = false
  }
}
const buttonLabel = computed(() => {
  const o = selected.value
  if (!o) return 'Choose a way home'
  if (o.id === 'nearest') return `Go to ${o.station.name}`
  if (o.id === 'stay') return `Stay until ${o.stayUntil}`
  return `Lock Gate ${o.gate} to ${o.station.name}`
})
</script>

<template>
  <div class="min-h-dvh pb-32">
    <ScreenHeader back="/" title="Ways home" />

    <main class="mx-auto max-w-md px-4">
      <div v-if="data?.dest" class="flex items-center gap-2 pt-5 text-sm text-muted">
        <span>To</span>
        <span class="font-medium text-highlighted">{{ data.dest.name }}</span>
        <LinePill v-for="l in data.dest.lines" :key="l" :line="l" />
        <NuxtLink to="/" class="ml-auto text-primary active:text-primary/80">Change</NuxtLink>
      </div>

      <section class="mt-5">
        <h2 class="text-sm text-muted">Where are you sitting?</h2>
        <div class="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          <button
            v-for="s in STANDS"
            :key="s.value"
            type="button"
            class="h-9 shrink-0 rounded-full border px-4 text-sm transition-colors duration-150"
            :class="stand === s.value ? 'border-inverted bg-inverted text-inverted' : 'border-default text-toned active:bg-elevated'"
            @click="stand = s.value"
          >
            {{ s.label }}
          </button>
        </div>
      </section>

      <UTabs
        v-model="view"
        :items="tabs"
        :content="false"
        color="neutral"
        class="mt-5"
        :ui="{ list: 'w-full bg-elevated', indicator: 'bg-muted shadow-sm', trigger: 'flex-1 h-9 data-[state=active]:text-highlighted' }"
      />
      <p class="mt-2 text-xs text-dimmed">Live estimate, updated {{ ago }}</p>

      <div v-if="view === 'map'" class="-mx-4 mt-3 h-[calc(100dvh-360px)] min-h-80">
        <CrowdMap :route="selected?.route.coords" :checkpoints="selected?.checkpoints" :focus="selected?.station.code" @station="pickStation" />
      </div>

      <URadioGroup
        v-model="selectedId"
        :items="(data?.options || []).map((o) => ({ value: o.id }))"
        class="mt-4"
        :ui="{ fieldset: 'gap-3', item: 'w-full', container: 'hidden', wrapper: 'ms-0 w-full' }"
      >
        <template #label="{ item }">
          <template v-for="o in data?.options.filter((x) => x.id === item.value)" :key="o.id">
            <div
              class="w-full rounded-2xl border bg-muted p-5 transition-colors duration-150"
              :class="selectedId === o.id ? 'border-primary ring-1 ring-primary' : 'border-default'"
            >
              <!-- Route type and the voucher, as one quiet line -->
              <p class="text-sm" :class="o.id === 'recommended' || o.id === 'stepfree' ? 'text-primary' : 'text-muted'">
                {{ TAG[o.id] }}<template v-if="o.voucher"> · {{ o.voucher.value }} TnG voucher</template>
              </p>

              <!-- Gate, station, and when you'd be home -->
              <div class="mt-2 flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <h3 class="text-lg font-medium leading-snug text-highlighted">
                    {{ o.id === 'stay' ? `Stay in until ${o.stayUntil}` : `Exit from Gate ${o.gate}` }}
                  </h3>
                  <div class="mt-1 flex items-center gap-2 text-sm text-toned">
                    <LinePill :line="o.station.line" :code="o.station.code" />
                    <span class="truncate">{{ o.station.name }}</span>
                  </div>
                </div>
                <div class="shrink-0 text-right">
                  <div class="text-xs text-dimmed">Home by</div>
                  <div class="text-2xl leading-tight tabular-nums text-highlighted">{{ o.arriveAt }}</div>
                </div>
              </div>

              <!-- The trip, one line -->
              <p class="mt-4 text-sm tabular-nums text-muted">
                <span>{{ o.walkMin + (o.insideMin || 0) }} min {{ o.mode === 'shuttle' ? 'shuttle' : 'walk' }}</span><span class="px-1.5 text-dimmed">·</span><span :class="waitTone(o.waitMin)">{{ o.waitMin }} min queue</span><span class="px-1.5 text-dimmed">·</span><span>{{ o.rideMin }} min train</span>
              </p>
              <p class="mt-1 text-xs text-dimmed">
                <span class="tabular-nums">{{ nf.format(o.station.queue) }}</span> waiting at {{ o.station.name }} now, {{ o.station.trend === 'rising' ? 'growing' : o.station.trend === 'falling' ? 'clearing' : 'steady' }}
              </p>

              <div v-if="selectedId === o.id" class="mt-4 border-t border-default pt-4">
                <ul class="space-y-2 text-sm leading-relaxed text-toned">
                  <li v-for="(point, i) in points(o.why)" :key="i" class="flex gap-2.5">
                    <span class="mt-2.5 size-1 shrink-0 rounded-full bg-current opacity-50" />
                    <span>{{ point }}</span>
                  </li>
                </ul>
                <p v-if="o.insideMin || o.transfer || (o.id !== 'nearest' && sooner(o) > 0) || o.placesLeft !== undefined" class="mt-2 text-xs leading-relaxed text-dimmed">
                  {{
                    [
                      o.id !== 'nearest' && sooner(o) > 0 ? `${sooner(o)} min sooner than Bukit Jalil` : '',
                      o.placesLeft !== undefined ? `${nf.format(o.placesLeft)} places left` : '',
                      o.transfer ? `change at ${o.transfer}` : '',
                      o.insideMin ? `includes ${o.insideMin} min inside the stadium` : '',
                    ].filter(Boolean).join(' · ')
                  }}
                </p>
              </div>
            </div>
          </template>
        </template>
      </URadioGroup>

      <div class="mt-5 flex items-center justify-between gap-4 rounded-xl border border-default bg-muted px-4 py-3">
        <div>
          <div class="text-sm">I need step-free access</div>
          <div class="text-xs text-dimmed">Wheelchair, pram, or no stairs</div>
        </div>
        <USwitch v-model="stepFree" size="lg" />
      </div>

      <div v-if="buses" class="mt-3 flex items-center gap-3 rounded-xl border border-default px-4 py-3 text-sm">
        <UIcon name="i-lucide-bus" class="size-4 text-muted" />
        <span class="flex-1 text-toned">{{ buses.buses.length }} Rapid KL buses within 3.5 km</span>
        <UBadge :label="buses.source === 'live' ? 'Live' : 'Sample'" :color="buses.source === 'live' ? 'info' : 'neutral'" variant="subtle" size="sm" />
      </div>
    </main>

    <BottomBar>
      <UButton
        block
        size="xl"
        :color="selected?.checkpoints.length ? 'primary' : 'neutral'"
        :label="buttonLabel"
        :loading="starting || status === 'pending'"
        :trailing-icon="selected?.checkpoints.length ? 'i-lucide-lock' : 'i-lucide-arrow-right'"
        class="h-13 rounded-xl text-base"
        @click="go"
      />
    </BottomBar>

    <UModal v-model:open="confirming" :dismissible="false" :close="false" title="Lock this route?" :ui="{ content: 'max-w-sm', footer: 'justify-stretch gap-2' }">
      <template #description>
        <span class="text-muted">You can’t switch to another route after this.</span>
      </template>
      <template #body>
        <ol v-if="selected" class="space-y-3 text-sm">
          <li class="flex gap-3">
            <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-elevated text-[11px]">1</span>
            <span>{{ selected.id === 'stay' ? `Stay in your seat until ${selected.stayUntil}, then leave by Gate ${selected.gate}` : `Leave by Gate ${selected.gate}` }}</span>
          </li>
          <li class="flex gap-3">
            <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-elevated text-[11px]">2</span>
            <span>Scan {{ selected.checkpoints.length }} checkpoints: {{ selected.checkpoints.map((c) => c.label).join(', ') }}</span>
          </li>
          <li class="flex gap-3">
            <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-elevated text-[11px]">3</span>
            <span>Board at {{ selected.station.name }}{{ selected.voucher ? `, and get an ${selected.voucher.value} Touch ’n Go eWallet voucher by email` : '' }}</span>
          </li>
        </ol>
        <p class="mt-4 text-xs leading-relaxed text-dimmed">If something comes up, tap “I need help” on the next screen. Marshals will get you home another way.</p>
      </template>
      <template #footer>
        <UButton color="neutral" variant="soft" size="lg" label="Not yet" class="flex-1 justify-center" @click="confirming = false" />
        <UButton color="primary" size="lg" label="Lock my route" :loading="starting" class="flex-1 justify-center" @click="begin" />
      </template>
    </UModal>
  </div>
</template>
