<script setup lang="ts">
import type { SimulationRunRecord } from '~/types/orbit'
import { nf } from '~/composables/usePlanModel'

const config = useRuntimeConfig()

// Real past events at Stadium Nasional Bukit Jalil, seeded by backend/app/db/seed_golden_runs.py
const events = [
  { key: 'coldplay-kl-2023', runId: 'cccccccc-cccc-4ccc-8ccc-333333333333', name: 'Coldplay', tour: 'Music of the Spheres World Tour' },
  { key: 'blackpink-kl-2023', runId: 'dddddddd-dddd-4ddd-8ddd-444444444444', name: 'Blackpink', tour: 'Born Pink World Tour' },
]

const runs = ref<Record<string, SimulationRunRecord | null>>({})
const loading = ref(true)

onMounted(async () => {
  const results = await Promise.all(
    events.map((e) => $fetch<SimulationRunRecord>(`${config.public.apiBase}/api/runs/${e.runId}`).catch(() => null)),
  )
  runs.value = Object.fromEntries(events.map((e, i) => [e.key, results[i] ?? null]))
  loading.value = false
})

/** How the crowd actually left that night, and what the plan gave back, from the stored run */
function story(key: string) {
  const run = runs.value[key]
  const rc = run?.framework_report.real_check
  if (!run || !rc) return null
  const crowd = run.event_intake.crowd_size
  const bj = rc.stations.find((s) => s.code === 'SP17')?.extra_trips || 0
  const otherRail = Math.max(0, rc.rail_exits - bj)
  const road = Math.max(0, crowd - rc.rail_exits)
  const hours = (frames: { queued_total: number; held_in_venue?: number }[], held = false) =>
    (frames.reduce((n, f) => n + f.queued_total + (held ? f.held_in_venue || 0 : 0), 0) * 2) / 60
  const saved = Math.max(0, hours(run.baseline_playback.frames) - hours(run.optimized_playback.frames, true))
  return {
    date: new Date(`${rc.date}T00:00:00`).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    crowd,
    end: run.event_intake.event_end_time,
    weather: rc.weather_note,
    normal: rc.stations.find((s) => s.code === 'SP17')?.trips_normal_day || 0,
    parts: [
      { label: 'Bukit Jalil LRT', value: bj, tone: 'bg-zinc-900' },
      { label: 'Other stations', value: otherRail, tone: 'bg-zinc-500' },
      { label: 'By road', value: road, tone: 'bg-zinc-200', note: 'not measured' },
    ].filter((p) => p.value > 0),
    savedHours: Math.round(saved / 100) * 100,
    perPerson: Math.round((saved * 60) / Math.max(1, crowd)),
    sources: [...rc.sources, { label: 'data.gov.my ridership', url: rc.dataset }],
  }
}
</script>

<template>
  <div class="min-h-screen bg-zinc-50 text-zinc-900">
    <main class="mx-auto max-w-5xl px-4 py-10 sm:px-8 sm:py-14">
      <UButton to="/" size="sm" color="neutral" variant="link" icon="i-lucide-arrow-left" label="Back" class="-ml-2 mb-6 px-2" />

      <h1 class="text-2xl font-medium sm:text-3xl">Real past events</h1>
      <p class="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600">
        Two sold-out concerts at Stadium Nasional Bukit Jalil. “Without a plan” is what actually happened that night,
        from Rapid Rail ridership on data.gov.my. OrbitKL then plans the same night.
      </p>

      <div class="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
        <article v-for="e in events" :key="e.key" class="flex flex-col rounded-xl border border-zinc-200 bg-white">
          <div class="flex-1 p-6">
            <div class="text-sm text-zinc-500">{{ e.tour }}</div>
            <h2 class="mt-1 text-xl font-medium">{{ e.name }} at Bukit Jalil</h2>

            <template v-if="story(e.key)">
              <p class="mt-1 font-mono text-xs tabular-nums text-zinc-500">
                {{ story(e.key)!.date }} · {{ nf.format(story(e.key)!.crowd) }} people · ended about {{ story(e.key)!.end }}
              </p>

              <!-- How the crowd left that night -->
              <div class="mt-6">
                <div class="text-xs text-zinc-500">How the crowd left that night</div>
                <div class="mt-2 flex h-3 overflow-hidden rounded-full bg-zinc-100" role="img" :aria-label="story(e.key)!.parts.map((p) => `${p.label} ${nf.format(p.value)}`).join(', ')">
                  <div
                    v-for="p in story(e.key)!.parts"
                    :key="p.label"
                    class="h-full"
                    :class="p.tone"
                    :style="{ width: `${(p.value / story(e.key)!.crowd) * 100}%` }"
                  />
                </div>
                <dl class="mt-3 space-y-1.5 text-sm">
                  <div v-for="p in story(e.key)!.parts" :key="p.label" class="flex items-center gap-2">
                    <span class="size-2.5 shrink-0 rounded-sm" :class="p.tone" />
                    <dt class="flex-1 text-zinc-600">
                      {{ p.label }}<span v-if="p.note" class="text-zinc-400"> · {{ p.note }}</span>
                    </dt>
                    <dd class="font-mono tabular-nums text-zinc-900">{{ nf.format(p.value) }}</dd>
                  </div>
                </dl>
                <p class="mt-3 text-xs text-zinc-500">
                  Bukit Jalil LRT normally handles {{ nf.format(story(e.key)!.normal) }} trips a day. {{ story(e.key)!.weather }}.
                </p>
              </div>

              <!-- What the plan changes -->
              <div class="mt-6 border-t border-zinc-100 pt-5">
                <div class="text-xs text-zinc-500">With OrbitKL's plan</div>
                <div class="mt-1 flex items-baseline gap-2">
                  <span class="font-mono text-2xl tabular-nums">{{ nf.format(story(e.key)!.savedHours) }}</span>
                  <span class="text-sm text-zinc-600">fewer hours of waiting, about {{ story(e.key)!.perPerson }} min each</span>
                </div>
              </div>
            </template>
            <p v-else-if="loading" class="mt-6 text-sm text-zinc-500">Loading the real-night data</p>
            <p v-else class="mt-6 text-sm text-zinc-500">This event hasn't been simulated yet. Run the seed script in the backend.</p>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 px-6 py-4">
            <p v-if="story(e.key)" class="min-w-0 text-xs text-zinc-500">
              Sources:
              <template v-for="(src, i) in story(e.key)!.sources" :key="src.url">
                <a :href="src.url" target="_blank" rel="noopener" class="underline decoration-zinc-300 underline-offset-2 transition-colors duration-150 hover:text-zinc-900">{{ src.label.split(':')[0] }}</a><span v-if="i < story(e.key)!.sources.length - 1"> · </span>
              </template>
            </p>
            <UButton :to="`/get-started?demo=${e.key}`" color="neutral" trailing-icon="i-lucide-arrow-right" label="Open the plan" :disabled="!runs[e.key]" class="ml-auto" />
          </div>
        </article>
      </div>
    </main>
  </div>
</template>
