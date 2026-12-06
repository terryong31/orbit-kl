<script setup lang="ts">
import { useOrbitStore } from '~/stores/orbitStore'
import {
  STATUS_META,
  buildRunSheet,
  buildStaffPosts,
  buildStations,
  clockAt,
  formatOffset,
  formatWait,
  humanize,
  modeIcon,
  nf,
  snapshotAt,
  totalStaff,
  type RunSheetItem,
  type Scenario,
  type StaffPost,
} from '~/composables/usePlanModel'
import { isTwinVenue } from '~/utils/twin/geo'
import { TWIN_ORIGIN } from '~/utils/twin/constants'

const emit = defineEmits<{ 'new-event': [] }>()

const store = useOrbitStore()
const config = useRuntimeConfig()
const toast = useToast()

const run = computed(() => store.currentRun!)
const venue = computed(() => store.currentRunVenue)
const endTime = computed(() => run.value.event_intake.event_end_time)
const crowd = computed(() => run.value.event_intake.crowd_size)

// ---------- playback ----------
const duration = computed(() => run.value.optimized_playback?.duration_mins || 96)
const minute = ref(0)
const isPlaying = ref(false)
const speed = ref(1) // simulated minutes per real second
// Side by side is the default: the difference the plan makes should be the first thing you see
const view = ref<'compare' | Scenario>('compare')
const scenario = computed<Scenario>({
  get: () => (view.value === 'none' ? 'none' : 'plan'),
  set: (v) => {
    view.value = v
  },
})
const showStaff = ref(true)
const selectedCode = ref<string | null>(null)
const selectedPostId = ref<string | null>(null)

// The 3D twin has map data for Bukit Jalil only; elsewhere, or when it cannot start, the 2D map shows
const twinFailed = ref(false)
const useTwin = computed(() => isTwinVenue(venue.value, TWIN_ORIGIN) && !twinFailed.value)

let raf: number | null = null
let lastTs = 0
function tick(ts: number) {
  if (!lastTs) lastTs = ts
  const dt = Math.min(0.25, (ts - lastTs) / 1000)
  lastTs = ts
  const next = minute.value + dt * speed.value
  if (next >= duration.value) {
    minute.value = duration.value
    isPlaying.value = false
  } else {
    minute.value = next
  }
  if (isPlaying.value) raf = requestAnimationFrame(tick)
}
watch(isPlaying, (on) => {
  if (raf !== null) cancelAnimationFrame(raf)
  raf = null
  if (on) {
    if (minute.value >= duration.value) minute.value = 0
    lastTs = 0
    raf = requestAnimationFrame(tick)
  }
})
onBeforeUnmount(() => raf !== null && cancelAnimationFrame(raf))

watch(
  () => run.value.id + (store.whatIfPrompt || ''),
  () => {
    minute.value = 0
    isPlaying.value = false
    selectedCode.value = null
    selectedPostId.value = null
    view.value = 'compare'
  },
)

// ---------- derived plan ----------
const stations = computed(() => buildStations(run.value, venue.value))
const posts = computed(() => buildStaffPosts(run.value, stations.value))
const runSheet = computed(() => buildRunSheet(run.value, stations.value, posts.value))
const staff = computed(() => totalStaff(posts.value))
const h = (text: string) => humanize(text, stations.value)
const stationByCode = computed(() => new Map(stations.value.map((s) => [s.code, s])))

const snapPlan = computed(() => snapshotAt(run.value.optimized_playback, stations.value, minute.value))
const snapNone = computed(() => snapshotAt(run.value.baseline_playback, stations.value, minute.value))
const snap = computed(() => (scenario.value === 'plan' ? snapPlan.value : snapNone.value))
const limitedOf = (sn: typeof snapPlan.value) => Object.values(sn.stations).filter((s) => s.status === 'limited').length

/** What the plan changes, in hours of people's time, plus the three things it does that a fixed plan can't */
const impact = computed(() => {
  const pf = run.value.optimized_playback.frames
  const bf = run.value.baseline_playback.frames
  const step = pf.length > 1 ? pf[1]!.minute - pf[0]!.minute : 2
  const hours = (fs: typeof pf, key: 'queued_total' | 'held_in_venue') => (fs.reduce((n, f) => n + (f[key] || 0), 0) * step) / 60
  const queueNone = hours(bf, 'queued_total')
  const queuePlan = hours(pf, 'queued_total')
  const seated = hours(pf, 'held_in_venue')
  // Seated waiting still counts as waiting: the saving is net of it
  const saved = Math.max(0, queueNone - queuePlan - seated)
  const events = run.value.optimized_playback.events || []
  const pace = events.find((e) => e.kind === 'pace')
  const released = events.find((e) => e.kind === 'released')
  const maxHeld = Math.max(0, ...pf.map((f) => f.held_in_venue || 0))
  const closest = [...stations.value].filter((s) => s.mode !== 'private_car').sort((a, b) => b.defaultPct - a.defaultPct)[0]
  return {
    queueNone,
    queuePlan,
    seated,
    saved,
    perPerson: (saved * 60) / Math.max(1, crowd.value),
    stationsUsed: stations.value.filter((s) => s.plannedPct >= 1).length,
    closest,
    pace: pace ? { from: pace.minute, to: released?.minute ?? duration.value, rate: pace.rate || 0, maxHeld } : null,
    redirects: events.filter((e) => e.kind === 'redirect').length,
  }
})
const hoursFmt = (h: number) => nf.format(Math.round(h / 100) * 100)

/** Real past event: data.gov.my ridership for the night next to what the plan sends to each station */
const realCheck = computed(() => run.value.framework_report.real_check || null)
const realRows = computed(() => {
  const rc = realCheck.value
  if (!rc) return []
  const byNode = new Map<string, { real: number; normal: number; stations: string[] }>()
  for (const r of rc.stations) {
    const e = byNode.get(r.node) || { real: 0, normal: 0, stations: [] }
    e.real += r.extra_trips
    e.normal += r.trips_normal_day
    if (r.extra_trips > 0 || r.node === r.code) e.stations.push(r.station)
    byNode.set(r.node, e)
  }
  return [...byNode.entries()]
    .map(([code, e]) => {
      const st = stationByCode.value.get(code)
      return {
        code,
        name: st?.name || code,
        num: st?.num,
        real: e.real,
        realShare: e.real / Math.max(1, crowd.value),
        includes: e.stations.filter((n) => st && !st.name.includes(n)),
        plan: st ? st.plannedPeople : 0,
        planShare: st ? st.plannedPct / 100 : 0,
      }
    })
    .sort((a, b) => b.real - a.real)
})
const roadPlan = computed(() =>
  stations.value.filter((s) => !['lrt_mrt', 'monorail', 'ktm_brt'].includes(s.mode)).reduce((n, s) => n + s.plannedPeople, 0),
)
const pct = (x: number) => `${Math.round(x * 100)}%`

/** The one line people should read first: what the plan achieves. The hours sit beside it, so they aren't repeated here */
const aiLead = computed(() => {
  const v = verdict.value
  const sooner = v.outNone - v.outPlan
  const out = `Everyone is out by ${clockAt(endTime.value, v.outPlan)}${sooner > 0 ? `, ${sooner} minutes sooner than without a plan` : ''}.`
  return `${out} Each person waits about ${Math.round(impact.value.perPerson)} minutes less.`
})

const briefItems = computed(() => [
  { label: 'How the plan gets there', hint: '', value: 'reasoning', slot: 'reasoning' as const },
  ...(realCheck.value
    ? [
        {
          label: 'Checked against the real night',
          hint: `“Without a plan” is what happened on ${new Date(`${realCheck.value.date}T00:00:00`).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}, from data.gov.my ridership`,
          value: 'real',
          slot: 'real' as const,
        },
      ]
    : []),
])

const verdictCards = computed(() => [
  {
    label: 'Everyone out by',
    value: clockAt(endTime.value, verdict.value.outPlan),
    sub: `${formatOffset(verdict.value.outPlan)} · without plan ${clockAt(endTime.value, verdict.value.outNone)}`,
    title: '',
  },
  {
    label: 'Longest queue wait',
    value: formatWait(verdict.value.worstPlan?.peak.plan.wait || 0),
    sub: `at ${verdict.value.worstPlan?.name} · without plan ${formatWait(verdict.value.worstNone?.peak.none.wait || 0)}`,
    title: '',
  },
  {
    label: 'Time stations hold people outside',
    value: `${verdict.value.limitedMinsPlan} min`,
    sub: `added up across ${verdict.value.limitedPlan.length} stations · without plan ${verdict.value.limitedMinsNone} min`,
    title: `With plan: ${verdict.value.limitedPlan.join(', ') || 'none'}. Without: ${verdict.value.limitedNone.join(', ') || 'none'}`,
  },
  {
    label: 'Staff on the ground',
    value: `${staff.value.marshals + staff.value.pdrm + staff.value.barricade}`,
    sub: `${staff.value.marshals} marshals · ${staff.value.pdrm} PDRM · ${run.value.optimized_metrics.shuttle_buses_deployed} buses · ${run.value.optimized_metrics.vans_deployed} vans`,
    title: '',
  },
])

/** A plain-language read of the run: the problem, what the plan does about it, the result and what to watch */
const aiSummary = computed(() => {
  const v = verdict.value
  const im = impact.value
  const clock = (m: number) => clockAt(endTime.value, m)
  const out: string[] = []
  const rc = realCheck.value
  if (rc) {
    out.push(
      `This replays the real ${rc.event} night. data.gov.my ridership shows ${nf.format(rc.rail_exits)} extra train trips leaving the stations around the stadium, ${pct(rc.rail_share)} of the crowd; the rest left by road. “Without a plan” below is set to what happened.`,
    )
  }
  const changes = run.value.framework_report.scenario_changes || []
  if (changes.length) out.push(`This is a what-if: ${changes.join('; ')}.`)
  else if (store.whatIfPrompt)
    out.push(
      `Nothing in “${store.whatIfPrompt}” matched something the simulation can change, so this is the same as the original plan. Try the options in “Test a what-if”, or name a station, line or distance.`,
    )

  const closest = im.closest
  const problem = [
    closest ? `Left alone, ${closest.defaultPct.toFixed(0)}% of the ${nf.format(crowd.value)} people head straight for ${closest.name}.` : '',
    v.limitedNone.length
      ? `${v.limitedNone.length} stations end up holding people outside for ${v.limitedMinsNone} minutes in total, and the last people leave at ${clock(v.outNone)}.`
      : `The last people leave at ${clock(v.outNone)}.`,
  ]
  out.push(problem.filter(Boolean).join(' '))

  const actions = [`splits the crowd across ${im.stationsUsed} stations by how many people each can board`]
  if (im.pace) {
    actions.push(
      `releases the stands section by section from ${clock(im.pace.from)} to ${clock(im.pace.to)}, because more people leave than transport can board (${nf.format(im.pace.rate)} a minute)`,
    )
  }
  if (im.redirects) actions.push(`has gate marshals redirect part of the crowd ${im.redirects} ${im.redirects === 1 ? 'time' : 'times'} when a station heads past 85% full`)
  const last = actions.pop()!
  out.push(`The plan ${actions.length ? `${actions.join(', ')} and ${last}` : last}.`)

  const sooner = v.outNone - v.outPlan
  out.push(
    `Everyone is out by ${clock(v.outPlan)}${sooner > 0 ? `, ${sooner} minutes sooner` : ''}, and people spend about ${hoursFmt(im.saved)} fewer hours waiting, roughly ${Math.round(im.perPerson)} minutes each.`
      + (v.worstPlan ? ` Watch ${v.worstPlan.name}: the longest wait there is ${formatWait(v.worstPlan.peak.plan.wait)}, around ${clock(v.worstPlan.peak.plan.waitAt)}.` : ''),
  )
  const cars = stations.value.find((s) => s.mode === 'private_car')
  if (cars && cars.peak.plan.wait > 20) {
    out.push(
      `${nf.format(cars.plannedPeople)} people leave by car. Getting out of the car parks takes up to ${formatWait(cars.peak.plan.wait)} either way: that is road traffic, which a plan inside the stadium can't change. PDRM traffic control on the surrounding roads is the lever there.`,
    )
  }
  return out
})
const limitedCount = computed(() => Object.values(snap.value.stations).filter((s) => s.status === 'limited').length)
const walkingNow = computed(() => Object.values(snap.value.stations).reduce((n, s) => n + s.walking, 0))

/** Total minutes stations spend holding people outside, added up across stations */
function limitedMinutes(frames: { minute: number; nodes: { status: string }[] }[]) {
  const step = frames.length > 1 ? frames[1]!.minute - frames[0]!.minute : 2
  return frames.reduce((n, f) => n + f.nodes.filter((x) => x.status === 'controlled').length * step, 0)
}

const verdict = computed(() => {
  const o = run.value.optimized_metrics
  const b = run.value.baseline_metrics
  // Car parks are road traffic, reported on their own; the headline is about stations and stops
  const worst = (sc: 'plan' | 'none') =>
    [...stations.value].filter((s) => s.mode !== 'private_car').sort((x, y) => y.peak[sc].wait - x.peak[sc].wait)[0]
  const wPlan = worst('plan')
  const wNone = worst('none')
  return {
    outPlan: o.clearance_time_mins,
    outNone: b.clearance_time_mins,
    worstPlan: wPlan,
    worstNone: wNone,
    limitedPlan: stations.value.filter((s) => s.peak.plan.limitedAt !== null).map((s) => s.name),
    limitedNone: stations.value.filter((s) => s.peak.none.limitedAt !== null).map((s) => s.name),
    limitedMinsPlan: limitedMinutes(run.value.optimized_playback.frames),
    limitedMinsNone: limitedMinutes(run.value.baseline_playback.frames),
  }
})

const meta = computed(() => {
  const i = run.value.event_intake
  return [
    store.activeDemoTitle ? run.value.venue_name : null,
    `${nf.format(i.crowd_size)} people`,
    `ends ${i.event_end_time}`,
    i.weather.replace('_', ' '),
  ].filter(Boolean) as string[]
})

const pdfUrl = computed(() => `${config.public.apiBase}/api/runs/${run.value.id}/guideline.pdf`)

// ---------- interactions ----------
const mapSection = ref<HTMLElement | null>(null)

function focusStation(code: string | null, scroll = false) {
  selectedCode.value = code
  selectedPostId.value = null
  if (scroll) mapSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function focusPost(post: StaffPost, scroll = false) {
  scenario.value = 'plan'
  showStaff.value = true
  selectedPostId.value = post.id
  selectedCode.value = null
  if (scroll) mapSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function jumpToItem(item: RunSheetItem) {
  isPlaying.value = false
  scenario.value = 'plan'
  minute.value = Math.max(0, Math.min(duration.value, item.offset))
  if (item.postId) {
    selectedPostId.value = item.postId
    selectedCode.value = null
  } else if (item.stationCodes?.length === 1) {
    selectedCode.value = item.stationCodes[0]!
    selectedPostId.value = null
  }
}

function itemState(item: RunSheetItem) {
  if (item.offset > minute.value + 0.01) return 'upcoming'
  const next = runSheet.value.find((x) => x.offset > item.offset)
  return !next || next.offset > minute.value ? 'now' : 'past'
}

// ---------- staff grouping ----------
const staffGroups = computed(() => {
  const groups: { title: string; kinds: StaffPost['kind'][] }[] = [
    { title: 'At the exit gates', kinds: ['gate'] },
    { title: 'At station entrances', kinds: ['station'] },
    { title: 'Roads and barriers', kinds: ['pdrm', 'barricade'] },
    { title: 'Buses and vans', kinds: ['staging'] },
  ]
  return groups
    .map((g) => ({ ...g, posts: posts.value.filter((p) => g.kinds.includes(p.kind)) }))
    .filter((g) => g.posts.length)
})

// ---------- announcements ----------
const lang = ref<'en' | 'bm' | 'zh'>('en')
const langs = [
  { label: 'English', value: 'en' },
  { label: 'Bahasa Melayu', value: 'bm' },
  { label: '中文', value: 'zh' },
] as const
const channelLabel: Record<string, string> = {
  jumbo_led: 'Venue screens',
  pa_announcement: 'PA announcement',
  mobile_push: 'Phone notification',
}
function copy(text: string) {
  navigator.clipboard.writeText(text)
  toast.add({ title: 'Copied', color: 'neutral', icon: 'i-lucide-check' })
}

const severityColor: Record<string, string> = {
  critical: STATUS_META.limited.color,
  high: STATUS_META.busy.color,
  medium: '#71717a',
}

const incentive = computed(() => run.value.framework_report.incentive_program)
const scenarioChanges = computed(() => run.value.framework_report.scenario_changes || [])
</script>

<template>
  <div class="space-y-8">
    <!-- Header -->
    <header class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div class="min-w-0">
        <UButton
          size="xs"
          color="neutral"
          variant="link"
          icon="i-lucide-arrow-left"
          label="New event"
          class="-ml-2 mb-2 px-2"
          @click="emit('new-event')"
        />
        <h1 class="text-2xl font-medium text-zinc-900 sm:text-3xl">
          {{ store.activeDemoTitle || run.venue_name }}
        </h1>
        <p class="mt-1 text-sm text-zinc-500">{{ meta.join(' · ') }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 print:hidden">
        <UButton v-if="store.whatIfPrompt" color="neutral" variant="ghost" icon="i-lucide-undo-2" label="Back to original plan" @click="store.restoreBaseRun()" />
        <UButton color="neutral" variant="outline" icon="i-lucide-flask-conical" label="Test a what-if" @click="store.showRefineModal = true" />
        <UButton color="neutral" variant="outline" icon="i-lucide-qr-code" label="Attendee QR" @click="store.showQrModal = true" />
        <UButton :href="pdfUrl" target="_blank" download color="neutral" icon="i-lucide-file-down" label="Export PDF" />
      </div>
    </header>

    <!-- AI summary, with the full reasoning and the real-night check one click away -->
    <section class="overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <div class="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12 lg:gap-8">
        <div class="lg:col-span-8">
          <h2 class="text-sm text-zinc-500">AI summary</h2>
          <p class="mt-2 max-w-2xl text-xl leading-snug text-zinc-900">{{ aiLead }}</p>
        </div>
        <div class="lg:col-span-4">
          <div class="flex items-baseline gap-2">
            <span class="font-mono text-4xl tabular-nums text-zinc-900">{{ hoursFmt(impact.saved) }}</span>
            <span class="whitespace-nowrap text-sm text-zinc-600">fewer hours of waiting</span>
          </div>
          <dl class="mt-3 space-y-1 text-sm text-zinc-500">
            <div class="flex justify-between gap-4"><dt>Without a plan</dt><dd class="whitespace-nowrap font-mono tabular-nums">{{ hoursFmt(impact.queueNone) }} h</dd></div>
            <div class="flex justify-between gap-4"><dt>With the plan</dt><dd class="whitespace-nowrap font-mono tabular-nums text-zinc-900">{{ hoursFmt(impact.queuePlan + impact.seated) }} h</dd></div>
          </dl>
          <p v-if="impact.seated > 50" class="mt-2 text-xs text-zinc-400">
            With the plan includes {{ hoursFmt(impact.seated) }} h spent seated inside while the exit is paced
          </p>
        </div>
      </div>

      <UAccordion
        type="multiple"
        :items="briefItems"
        :ui="{
          root: 'border-t border-zinc-200',
          item: 'border-b border-zinc-200 last:border-b-0',
          trigger: 'px-6 py-4 text-sm font-medium text-zinc-900 hover:bg-zinc-50 transition-colors duration-150',
          label: 'flex-1',
          body: 'px-6 pb-6 pt-0',
        }"
      >
        <template #default="{ item }">
          <span class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{{ item.label }}</span>
            <span v-if="item.hint" class="text-xs font-normal text-zinc-500">{{ item.hint }}</span>
          </span>
        </template>

        <template #reasoning-body>
          <div class="max-w-3xl space-y-3 text-base leading-relaxed text-zinc-700">
            <p v-for="(para, i) in aiSummary" :key="i">{{ para }}</p>
          </div>
        </template>

        <template #real-body>
          <div v-if="realCheck">
          <div class="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div class="lg:col-span-5">
              <div class="space-y-3 text-sm leading-relaxed text-zinc-700">
                <p>
                  {{ realCheck.attendance_note }}. {{ realCheck.end_note }}.
                </p>
                <p>
                  <span class="font-mono tabular-nums text-zinc-900">{{ nf.format(realCheck.rail_exits) }}</span> more train trips than a normal
                  {{ realCheck.weekday }} left the stations around the stadium:
                  <span class="text-zinc-900">{{ pct(realCheck.rail_share) }} of the crowd</span>. Before this check the model assumed
                  {{ pct(realCheck.model_rail_share_uncalibrated) }} would take the train, so “Without a plan” now uses the real numbers.
                </p>
                <p class="text-zinc-500">
                  How the other {{ pct(1 - realCheck.rail_share) }} left isn't in open data. Assumed: own cars and drop-off
                  {{ pct(realCheck.road_split_assumption.CAR_PARKS || 0) }}, Grab {{ pct(realCheck.road_split_assumption.BJ_GRAB_TPM || 0) }},
                  feeder bus {{ pct(realCheck.road_split_assumption.BJ_BUS_PUBLIC || 0) }}, OKU vans {{ pct(realCheck.road_split_assumption.BJ_VAN_OKU || 0) }}.
                  A plan can move train users between stations, not drivers onto trains.
                </p>
              </div>
              <ul class="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <li v-for="src in realCheck.sources" :key="src.url">
                  <a :href="src.url" target="_blank" rel="noopener" class="text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900">{{ src.label }}</a>
                </li>
                <li>
                  <a :href="realCheck.dataset" target="_blank" rel="noopener" class="text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900">Ridership dataset</a>
                </li>
              </ul>
            </div>

            <div class="lg:col-span-7">
              <table class="w-full text-sm">
                <thead>
                  <tr class="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th class="py-2 pr-2 font-normal">Where people boarded</th>
                    <th class="px-2 py-2 text-right font-normal">On the real night</th>
                    <th class="py-2 pl-2 text-right font-normal">With OrbitKL</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in realRows" :key="r.code" class="border-b border-zinc-100">
                    <td class="py-2.5 pr-2">
                      <div class="flex items-center gap-2 text-zinc-900">
                        <span v-if="r.num" class="font-mono text-xs text-zinc-400">{{ r.num }}</span>
                        {{ r.name }}
                      </div>
                      <div v-if="r.includes.length" class="text-xs text-zinc-500">with {{ r.includes.join(', ') }}</div>
                    </td>
                    <td class="px-2 py-2.5 text-right tabular-nums">
                      <div class="text-zinc-900">{{ nf.format(r.real) }}</div>
                      <div class="text-xs text-zinc-500">{{ pct(r.realShare) }}</div>
                    </td>
                    <td class="py-2.5 pl-2 text-right tabular-nums">
                      <div class="text-zinc-900">{{ nf.format(r.plan) }}</div>
                      <div class="text-xs text-zinc-500">{{ pct(r.planShare) }}</div>
                    </td>
                  </tr>
                  <tr>
                    <td class="py-2.5 pr-2 text-zinc-700">By road, buses and vans</td>
                    <td class="px-2 py-2.5 text-right tabular-nums">
                      <div class="text-zinc-700">{{ nf.format(Math.max(0, realCheck.attendance - realCheck.rail_exits)) }}</div>
                      <div class="text-xs text-zinc-500">not measured</div>
                    </td>
                    <td class="py-2.5 pl-2 text-right tabular-nums">
                      <div class="text-zinc-700">{{ nf.format(roadPlan) }}</div>
                      <div class="text-xs text-zinc-500">{{ pct(roadPlan / Math.max(1, crowd)) }}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
              <p class="mt-3 text-xs leading-relaxed text-zinc-500">
                Real-night numbers are trips above a normal day, so regular commuters are left out, and trips ending at Bukit Jalil
                (people arriving for the show) are not counted.
              </p>
            </div>
          </div>
          </div>
        </template>
      </UAccordion>
    </section>

    <!-- Map + run sheet -->
    <section ref="mapSection" class="grid scroll-mt-6 grid-cols-1 gap-6 xl:grid-cols-12">
      <div class="overflow-hidden rounded-xl border border-zinc-200 bg-white" :class="view === 'compare' ? 'xl:col-span-12' : 'xl:col-span-8'">
        <div class="flex flex-wrap items-center gap-3 border-b border-zinc-200 px-4 py-3">
          <div class="flex items-center rounded-lg border border-zinc-200 p-0.5" role="radiogroup" aria-label="Scenario">
            <button
              v-for="opt in [{ v: 'compare', l: 'Side by side' }, { v: 'plan', l: 'With plan' }, { v: 'none', l: 'Without plan' }] as const"
              :key="opt.v"
              type="button"
              role="radio"
              :aria-checked="view === opt.v"
              class="rounded-md px-3 py-1 text-sm transition-colors duration-150"
              :class="view === opt.v ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
              @click="view = opt.v"
            >
              {{ opt.l }}
            </button>
          </div>
          <USwitch v-if="view !== 'none'" v-model="showStaff" label="Staff posts" size="sm" />
          <div v-if="view !== 'compare'" class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-zinc-600">
            <span>Left the area <span class="font-mono text-zinc-900">{{ Math.round((snap.cleared / crowd) * 100) }}%</span></span>
            <span>Queuing <span class="font-mono text-zinc-900">{{ nf.format(snap.queued) }}</span></span>
            <span v-if="snap.held > 50">Seated inside <span class="font-mono text-zinc-900">{{ nf.format(snap.held) }}</span></span>
            <span class="flex items-center gap-1.5">
              <span>Walking <span class="font-mono text-zinc-900">{{ nf.format(walkingNow) }}</span></span>
              <span class="flex items-center gap-1.5">
                <span class="size-2 rounded-full" :style="{ backgroundColor: limitedCount ? STATUS_META.limited.color : STATUS_META.ok.color }" />
                {{ limitedCount ? `${limitedCount} limiting entry` : 'All stations coping' }}
              </span>
            </span>
          </div>
        </div>

        <div v-if="view === 'compare'" class="grid grid-cols-1 divide-zinc-200 md:grid-cols-2 md:divide-x">
          <div v-for="side in [{ sc: 'none', sn: snapNone, title: 'Without a plan' }, { sc: 'plan', sn: snapPlan, title: 'With OrbitKL' }] as const" :key="side.sc">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2 text-xs tabular-nums text-zinc-600">
              <span class="text-sm font-medium text-zinc-900">{{ side.title }}</span>
              <span class="flex flex-wrap gap-x-3">
                <span>Queuing <span class="font-mono text-zinc-900">{{ nf.format(side.sn.queued) }}</span></span>
                <span v-if="side.sn.held > 50">Seated <span class="font-mono text-zinc-900">{{ nf.format(side.sn.held) }}</span></span>
                <span :style="{ color: limitedOf(side.sn) ? STATUS_META.limited.color : undefined }">
                  {{ limitedOf(side.sn) ? `${limitedOf(side.sn)} limiting entry` : 'All coping' }}
                </span>
              </span>
            </div>
            <div class="h-[480px]">
              <ClientOnly>
                <ExitMap
                  :venue="venue"
                  :stations="stations"
                  :live="side.sn.stations"
                  :scenario="side.sc"
                  :posts="posts"
                  :show-staff="showStaff && side.sc === 'plan'"
                  :selected-code="selectedCode"
                  :selected-post-id="selectedPostId"
                  :is-playing="isPlaying"
                  :redirects="side.sn.redirects"
                  :held-in-venue="side.sn.held"
                  compact
                  @select-station="(c) => focusStation(c)"
                  @select-post="(id) => { selectedPostId = id; if (id) selectedCode = null }"
                />
              </ClientOnly>
            </div>
          </div>
        </div>
        <div v-else :class="useTwin ? 'h-[680px]' : 'h-[520px]'">
          <ClientOnly>
            <DigitalTwinMap
              v-if="useTwin"
              :run="run"
              :venue="venue"
              :stations="stations"
              :minute="minute"
              :scenario="scenario"
              :selected-code="selectedCode"
              :is-playing="isPlaying"
              @select-station="(c) => focusStation(c)"
              @unavailable="twinFailed = true"
            />
            <ExitMap
              v-else
              :venue="venue"
              :stations="stations"
              :live="snap.stations"
              :scenario="scenario"
              :posts="posts"
              :show-staff="showStaff"
              :selected-code="selectedCode"
              :selected-post-id="selectedPostId"
              :is-playing="isPlaying"
              :redirects="snap.redirects"
              :held-in-venue="snap.held"
              @select-station="(c) => focusStation(c)"
              @select-post="(id) => { selectedPostId = id; if (id) selectedCode = null }"
            />
          </ClientOnly>
        </div>

        <div class="border-t border-zinc-200 p-4">
          <ExitTimeline
            v-model:minute="minute"
            v-model:is-playing="isPlaying"
            v-model:speed="speed"
            :run="run"
            :duration="duration"
          />
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-6" :class="view === 'compare' ? 'xl:col-span-12' : 'xl:col-span-4'">
      <!-- Key numbers, above the run sheet -->
      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200"
        :class="view === 'compare' ? 'lg:grid-cols-4' : ''"
      >
        <div v-for="c in verdictCards" :key="c.label" class="min-w-0 bg-white p-4" :title="c.title || undefined">
          <div class="text-xs text-zinc-500">{{ c.label }}</div>
          <div class="mt-1.5 font-mono text-xl tabular-nums text-zinc-900">{{ c.value }}</div>
          <div class="mt-1 line-clamp-2 text-xs tabular-nums text-zinc-500">{{ c.sub }}</div>
        </div>
      </div>

      <!-- Run sheet -->
      <aside class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
        <div class="border-b border-zinc-200 px-4 py-3">
          <h2 class="text-base font-medium text-zinc-900">Run sheet</h2>
          <p class="text-xs text-zinc-500">What happens when. Pick a row to see it on the map.</p>
        </div>
        <ol class="max-h-[560px] flex-1 overflow-y-auto py-2">
          <li v-for="(item, i) in runSheet" :key="i">
            <button
              type="button"
              class="flex w-full gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-zinc-900"
              :class="itemState(item) === 'now' ? 'bg-zinc-50' : ''"
              @click="jumpToItem(item)"
            >
              <div class="w-14 shrink-0 pt-0.5 font-mono text-xs tabular-nums">
                <div :class="itemState(item) === 'past' ? 'text-zinc-400' : 'text-zinc-900'">{{ clockAt(endTime, item.offset) }}</div>
                <div class="text-zinc-400">{{ formatOffset(item.offset) }}</div>
              </div>
              <div class="relative min-w-0 border-l pl-3" :class="itemState(item) === 'now' ? 'border-zinc-900' : 'border-zinc-200'">
                <div class="flex items-center gap-1.5 text-xs font-medium" :class="itemState(item) === 'past' ? 'text-zinc-400' : 'text-zinc-900'">
                  <span v-if="item.kind === 'live'" class="size-1.5 rounded-full bg-blue-700" title="Decided live during the exit" />
                  {{ item.who }}
                </div>
                <p class="mt-0.5 text-sm leading-snug" :class="itemState(item) === 'past' ? 'text-zinc-400' : 'text-zinc-700'">{{ h(item.what) }}</p>
              </div>
            </button>
          </li>
        </ol>
      </aside>
      </div>
    </section>

    <!-- Stations -->
    <section class="space-y-3">
      <div>
        <h2 class="text-base font-medium text-zinc-900">Where people go</h2>
        <p class="text-sm text-zinc-500">
          Numbers match the map. Status is at {{ clockAt(endTime, minute) }} ({{ formatOffset(minute) }}) {{ scenario === 'plan' ? 'with the plan' : 'without a plan' }}.
        </p>
      </div>
      <div class="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
        <table class="w-full min-w-[880px] text-sm">
          <thead>
            <tr class="border-b border-zinc-200 text-left text-xs text-zinc-500">
              <th class="py-3 pl-4 pr-2 font-normal">#</th>
              <th class="px-2 py-3 font-normal">Station</th>
              <th class="px-2 py-3 font-normal">From</th>
              <th class="px-2 py-3 text-right font-normal">Planned</th>
              <th class="px-2 py-3 font-normal">Now</th>
              <th class="px-2 py-3 text-right font-normal">Busiest</th>
              <th class="px-2 py-3 text-right font-normal">Longest wait</th>
              <th class="py-3 pl-6 pr-4 font-normal">Without plan</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="s in stations"
              :key="s.code"
              class="cursor-pointer border-b border-zinc-100 transition-colors duration-150 last:border-0 hover:bg-zinc-50"
              :class="selectedCode === s.code ? 'bg-zinc-50' : ''"
              @click="focusStation(selectedCode === s.code ? null : s.code, true)"
            >
              <td class="py-3 pl-4 pr-2">
                <span
                  class="flex size-6 items-center justify-center rounded-full font-mono text-xs text-white"
                  :class="s.peak.plan.closed ? 'line-through' : ''"
                  :style="{ backgroundColor: STATUS_META[snap.stations[s.code]?.status || 'ok'].color }"
                >{{ s.num }}</span>
              </td>
              <td class="px-2 py-3">
                <div class="font-medium text-zinc-900">{{ s.name }}</div>
                <div class="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500">
                  <UIcon :name="modeIcon(s.mode)" class="size-3.5" />
                  {{ s.modeLabel }} · {{ s.walkMins }} min walk
                  <span v-if="s.rideTo">· then {{ s.rideTo.mins }} min ride to {{ s.rideTo.name }}</span>
                  <span v-if="s.voucherRm" class="text-zinc-700">· RM {{ s.voucherRm }} voucher</span>
                </div>
              </td>
              <td class="px-2 py-3 text-zinc-600">{{ s.gateName || '—' }}</td>
              <td class="px-2 py-3 text-right tabular-nums">
                <div class="text-zinc-900">{{ s.plannedPct.toFixed(0) }}%</div>
                <div class="text-xs text-zinc-500">{{ nf.format(s.plannedPeople) }}</div>
              </td>
              <td class="px-2 py-3 tabular-nums">
                <div class="flex items-center gap-1.5 text-zinc-900">
                  <span class="size-2 rounded-full" :style="{ backgroundColor: STATUS_META[snap.stations[s.code]?.status || 'ok'].color }" />
                  {{ STATUS_META[snap.stations[s.code]?.status || 'ok'].label }}
                </div>
                <div class="text-xs text-zinc-500">{{ nf.format(snap.stations[s.code]?.queue || 0) }} waiting</div>
              </td>
              <td class="px-2 py-3 text-right tabular-nums">
                <div class="text-zinc-900">{{ nf.format(s.peak.plan.queue) }}</div>
                <div class="text-xs text-zinc-500">at {{ clockAt(endTime, s.peak.plan.queueAt) }}</div>
              </td>
              <td class="px-2 py-3 text-right tabular-nums text-zinc-900">{{ s.peak.plan.closed ? '—' : formatWait(s.peak.plan.wait) }}</td>
              <td class="py-3 pl-6 pr-4 tabular-nums">
                <template v-if="s.peak.none.closed">
                  <div class="text-zinc-700">Out of service</div>
                </template>
                <template v-else>
                  <div class="text-zinc-700">{{ formatWait(s.peak.none.wait) }} wait · {{ s.defaultPct.toFixed(0) }}% go here</div>
                  <div v-if="s.peak.none.limitedAt !== null" class="text-xs" :style="{ color: STATUS_META.limited.color }">
                    Entry limited from {{ clockAt(endTime, s.peak.none.limitedAt) }}
                  </div>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Staff posts -->
    <section class="space-y-3">
      <div>
        <h2 class="text-base font-medium text-zinc-900">Where to put staff</h2>
        <p class="text-sm text-zinc-500">Every post is on the map. Pick one to find it.</p>
      </div>
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div v-for="g in staffGroups" :key="g.title" class="overflow-hidden rounded-xl border border-zinc-200 bg-white">
          <div class="flex items-baseline justify-between border-b border-zinc-200 px-4 py-3">
            <h3 class="text-sm font-medium text-zinc-900">{{ g.title }}</h3>
            <span class="font-mono text-xs tabular-nums text-zinc-500">
              {{ g.posts.reduce((n, p) => n + p.headcount, 0) }} {{ g.posts[0]?.unit }}
            </span>
          </div>
          <ul>
            <li v-for="p in g.posts" :key="p.id" class="border-b border-zinc-100 last:border-0">
              <button
                type="button"
                class="flex w-full items-start gap-4 px-4 py-3 text-left transition-colors duration-150 hover:bg-zinc-50"
                :class="selectedPostId === p.id ? 'bg-zinc-50' : ''"
                @click="focusPost(p, true)"
              >
                <div class="w-10 shrink-0 text-right font-mono text-sm tabular-nums text-zinc-900">{{ p.headcount }}</div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="text-sm font-medium text-zinc-900">{{ p.label }}</span>
                    <span class="shrink-0 font-mono text-xs tabular-nums text-zinc-500">from {{ clockAt(endTime, p.startOffset) }}</span>
                  </div>
                  <p class="mt-0.5 text-sm leading-snug text-zinc-600">{{ h(p.instruction) }}</p>
                </div>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- Contingencies + announcements -->
    <section class="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div class="space-y-3">
        <div>
          <h2 class="text-base font-medium text-zinc-900">If something goes wrong</h2>
          <p class="text-sm text-zinc-500">Each case was simulated against this plan.</p>
        </div>
        <div class="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white">
          <div v-for="c in run.framework_report.contingency_matrix" :key="c.id" class="p-4">
            <div class="flex items-start gap-2">
              <span class="mt-1.5 size-2 shrink-0 rounded-full" :style="{ backgroundColor: severityColor[c.severity] }" />
              <div class="min-w-0">
                <div class="text-sm font-medium text-zinc-900">{{ h(c.trigger_event) }}</div>
                <p class="mt-1 text-sm leading-snug text-zinc-700">{{ h(c.fallback_action) }}</p>
                <p class="mt-2 text-xs tabular-nums text-zinc-500">
                  Standby: {{ h(c.standby_fleet) }} · adds about {{ c.clearance_delta_mins }} min to clearing the venue
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="space-y-6">
        <div class="space-y-3">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 class="text-base font-medium text-zinc-900">Announcements</h2>
              <p class="text-sm text-zinc-500">Ready to read out or put on screen</p>
            </div>
            <div class="flex items-center rounded-lg border border-zinc-200 p-0.5" role="radiogroup" aria-label="Language">
              <button
                v-for="l in langs"
                :key="l.value"
                type="button"
                role="radio"
                :aria-checked="lang === l.value"
                class="rounded-md px-2 py-1 text-xs transition-colors duration-150"
                :class="lang === l.value ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
                @click="lang = l.value"
              >
                {{ l.label }}
              </button>
            </div>
          </div>
          <div class="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white">
            <div v-for="t in run.framework_report.signage_and_pa_kit" :key="t.channel" class="flex items-start gap-3 p-4">
              <div class="min-w-0 flex-1">
                <div class="text-xs text-zinc-500">{{ channelLabel[t.channel] || t.channel }}</div>
                <p class="mt-1 text-sm leading-relaxed text-zinc-800">{{ h(t[lang]) }}</p>
              </div>
              <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-copy" aria-label="Copy" @click="copy(h(t[lang]))" />
            </div>
          </div>
        </div>

        <div v-if="incentive?.enabled" class="space-y-3">
          <div>
            <h2 class="text-base font-medium text-zinc-900">Walk-further vouchers</h2>
            <p class="text-sm text-zinc-500">Paid to people who use a quieter station</p>
          </div>
          <div class="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200">
            <div class="bg-white p-4">
              <div class="text-xs text-zinc-500">Follow directions</div>
              <div class="mt-1 font-mono text-lg tabular-nums text-zinc-900">{{ incentive.compliance_boosted_pct }}%</div>
              <div class="text-xs tabular-nums text-zinc-500">{{ incentive.compliance_base_pct }}% without vouchers</div>
            </div>
            <div class="bg-white p-4">
              <div class="text-xs text-zinc-500">Expected claims</div>
              <div class="mt-1 font-mono text-lg tabular-nums text-zinc-900">{{ nf.format(incentive.estimated_redemptions) }}</div>
              <div class="text-xs tabular-nums text-zinc-500">up to RM {{ incentive.max_voucher_rm }} each</div>
            </div>
            <div class="bg-white p-4">
              <div class="text-xs text-zinc-500">Budget</div>
              <div class="mt-1 font-mono text-lg tabular-nums text-zinc-900">RM {{ nf.format(incentive.estimated_budget_rm) }}</div>
              <div class="text-xs text-zinc-500">estimated</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
