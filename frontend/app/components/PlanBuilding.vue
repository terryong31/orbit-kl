<script setup lang="ts">
import { useOrbitStore } from '~/stores/orbitStore'
import type { StepperLogItem } from '~/types/orbit'

const store = useOrbitStore()

interface Stage {
  id: string
  title: string
  explain: string
  match: (log: StepperLogItem) => boolean
}

const stages: Stage[] = [
  {
    id: 'read',
    title: 'Read the event',
    explain: 'Finds every station, bus bay and pickup zone you can walk to from the venue, and the walking routes to each.',
    match: (l) => ['init', 'refine_init', 'resolve_corridors', 'ml_predict'].includes(l.step || ''),
  },
  {
    id: 'forecast',
    title: 'Forecast the crowd',
    explain: 'Estimates how fast people leave, how fast they walk in this weather, and how many will follow marshals.',
    match: (l) => l.step === 'ml_done',
  },
  {
    id: 'baseline',
    title: 'Simulate leaving with no plan',
    explain: 'Everyone heads for the closest station. Shows where queues grow and which stations have to hold people outside.',
    match: (l) => l.step === 'baseline_sim' || l.step === 'baseline_done',
  },
  {
    id: 'optimize',
    title: 'Try different splits',
    explain: 'Moves people from the closest stations to ones with spare room, then simulates again until waits stop improving.',
    match: (l) => l.type === 'iteration' || (l.step || '').startsWith('eval') || (l.step || '').startsWith('iteration'),
  },
  {
    id: 'orders',
    title: 'Test what can go wrong and write orders',
    explain: 'Replays a station closure, a storm and people ignoring signs, then writes the gate, marshal and PDRM orders.',
    match: (l) => l.step === 'stress_test' || l.step === 'report_gen',
  },
]

const stageState = computed(() => {
  const logs = store.stepperLogs
  let lastReached = -1
  const latest: Record<string, StepperLogItem | undefined> = {}
  logs.forEach((log) => {
    const idx = stages.findIndex((s) => s.match(log))
    if (idx >= 0) {
      lastReached = Math.max(lastReached, idx)
      latest[stages[idx]!.id] = log
    }
  })
  return stages.map((s, i) => ({
    ...s,
    status: i < lastReached ? 'done' : i === lastReached ? 'active' : 'pending',
    log: latest[s.id],
  }))
})

const title = computed(() => {
  if (store.isRefining) return 'Testing your what-if'
  const crowd = store.intake.crowd_size
  const venue = store.intake.venue_name || store.intake.venue_id
  return crowd ? `Planning the exit for ${crowd.toLocaleString('en-MY')} people at ${venue}` : 'Planning the exit'
})

const prompt = computed(() => (store.isRefining ? store.stepperLogs[0]?.detail : null))
</script>

<template>
  <div class="mx-auto max-w-2xl py-8">
    <h1 class="text-2xl font-medium text-zinc-900">{{ title }}</h1>
    <p v-if="prompt" class="mt-2 text-sm text-zinc-600">{{ prompt }}</p>
    <p v-else class="mt-2 text-sm text-zinc-600">
      This usually takes under a minute. Here is what happens.
    </p>

    <ol class="mt-8">
      <li v-for="(s, i) in stageState" :key="s.id" class="relative flex gap-4 pb-8 last:pb-0">
        <div
          v-if="i < stageState.length - 1"
          class="absolute left-[13px] top-8 bottom-0 w-px"
          :class="s.status === 'done' ? 'bg-zinc-900' : 'bg-zinc-200'"
        />
        <div
          class="relative flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs"
          :class="
            s.status === 'done'
              ? 'border-zinc-900 bg-zinc-900 text-white'
              : s.status === 'active'
                ? 'border-zinc-900 bg-white text-zinc-900'
                : 'border-zinc-200 bg-white text-zinc-400'
          "
        >
          <UIcon v-if="s.status === 'done'" name="i-lucide-check" class="size-4" />
          <UIcon v-else-if="s.status === 'active'" name="i-lucide-loader-circle" class="size-4 animate-spin" />
          <span v-else>{{ i + 1 }}</span>
        </div>
        <div class="min-w-0 pt-0.5">
          <div class="text-sm font-medium" :class="s.status === 'pending' ? 'text-zinc-400' : 'text-zinc-900'">
            {{ s.title }}
          </div>
          <p class="mt-1 text-sm leading-relaxed" :class="s.status === 'pending' ? 'text-zinc-400' : 'text-zinc-600'">
            {{ s.explain }}
          </p>
          <p v-if="s.log?.detail && s.status !== 'pending'" class="mt-2 break-words font-mono text-xs leading-relaxed text-zinc-500">
            {{ s.log.detail }}
          </p>
        </div>
      </li>
    </ol>
  </div>
</template>
