<script setup lang="ts">
import type { SimulationRunRecord } from '~/types/orbit'
import { clockAt, formatOffset, nf } from '~/composables/usePlanModel'

const props = defineProps<{
  run: SimulationRunRecord
  minute: number
  duration: number
  isPlaying: boolean
  speed: number
}>()

const emit = defineEmits<{
  'update:minute': [value: number]
  'update:isPlaying': [value: boolean]
  'update:speed': [value: number]
}>()

const GRID_LEFT = 52
const GRID_RIGHT = 12

const speeds = [
  { label: 'Real time', value: 1 / 60 },
  { label: '1 min/s', value: 1 },
  { label: '5 min/s', value: 5 },
]

const endTime = computed(() => props.run.event_intake.event_end_time)

const option = computed(() => {
  const plan = props.run.optimized_playback.frames
  const none = props.run.baseline_playback.frames
  const toPts = (frames: typeof plan) => frames.map((f) => [f.minute, f.queued_total])
  return {
    animation: false,
    grid: { left: GRID_LEFT, right: GRID_RIGHT, top: 12, bottom: 24 },
    tooltip: {
      trigger: 'axis',
      valueFormatter: (v: number) => `${nf.format(Math.round(v))} queuing`,
      axisPointer: { type: 'none' },
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: props.duration,
      interval: 15,
      axisLabel: {
        color: '#71717a',
        fontSize: 11,
        fontFamily: 'JetBrains Mono',
        formatter: (v: number) => clockAt(endTime.value, v) || `+${v}`,
      },
      axisLine: { lineStyle: { color: '#e4e4e7' } },
      axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      splitNumber: 3,
      axisLabel: {
        color: '#71717a',
        fontSize: 11,
        fontFamily: 'JetBrains Mono',
        formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`),
      },
      splitLine: { lineStyle: { color: '#f4f4f5' } },
    },
    series: [
      {
        name: 'Without plan',
        type: 'line',
        data: toPts(none),
        showSymbol: false,
        smooth: 0.3,
        lineStyle: { color: '#a1a1aa', width: 1.5, type: [4, 4] },
      },
      {
        name: 'With plan',
        type: 'line',
        data: toPts(plan),
        showSymbol: false,
        smooth: 0.3,
        lineStyle: { color: '#0f766e', width: 2 },
        areaStyle: { color: 'rgba(15, 118, 110, 0.08)' },
      },
    ],
  }
})

const cursorStyle = computed(() => {
  const pct = Math.max(0, Math.min(1, props.minute / props.duration))
  return { left: `calc(${GRID_LEFT}px + (100% - ${GRID_LEFT + GRID_RIGHT}px) * ${pct})` }
})

const scrubEl = ref<HTMLDivElement | null>(null)
let scrubbing = false

function seekFromEvent(e: PointerEvent) {
  const el = scrubEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const x = e.clientX - rect.left - GRID_LEFT
  const w = rect.width - GRID_LEFT - GRID_RIGHT
  emit('update:minute', Math.max(0, Math.min(props.duration, (x / w) * props.duration)))
}

function onDown(e: PointerEvent) {
  scrubbing = true
  ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  emit('update:isPlaying', false)
  seekFromEvent(e)
}
function onMove(e: PointerEvent) {
  if (scrubbing) seekFromEvent(e)
}
function onUp() {
  scrubbing = false
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowRight') emit('update:minute', Math.min(props.duration, props.minute + 1))
  if (e.key === 'ArrowLeft') emit('update:minute', Math.max(0, props.minute - 1))
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-3">
      <UButton
        size="sm"
        color="neutral"
        :variant="isPlaying ? 'outline' : 'solid'"
        :icon="isPlaying ? 'i-lucide-pause' : 'i-lucide-play'"
        :label="isPlaying ? 'Pause' : 'Play'"
        @click="emit('update:isPlaying', !isPlaying)"
      />
      <div class="flex items-center rounded-lg border border-zinc-200 p-0.5" role="radiogroup" aria-label="Playback speed">
        <button
          v-for="s in speeds"
          :key="s.label"
          type="button"
          role="radio"
          :aria-checked="speed === s.value"
          class="rounded-md px-2 py-1 text-xs transition-colors duration-150"
          :class="speed === s.value ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
          @click="emit('update:speed', s.value)"
        >
          {{ s.label }}
        </button>
      </div>
      <div class="ml-auto font-mono text-sm tabular-nums text-zinc-900">
        {{ clockAt(endTime, minute) }}
        <span class="text-zinc-500">· {{ formatOffset(minute) }}</span>
      </div>
    </div>

    <div class="relative">
      <ClientOnly>
        <VChart :option="option" :autoresize="{ throttle: 200 }" style="width: 100%; height: 148px; display: block" />
      </ClientOnly>
      <div
        ref="scrubEl"
        class="absolute inset-0 cursor-ew-resize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
        role="slider"
        tabindex="0"
        :aria-valuemin="0"
        :aria-valuemax="duration"
        :aria-valuenow="Math.round(minute)"
        aria-label="Time after the event ends"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="onUp"
        @pointercancel="onUp"
        @keydown="onKey"
      >
        <div class="pointer-events-none absolute bottom-6 top-3 w-px bg-zinc-900" :style="cursorStyle">
          <div class="absolute -left-1 -top-1 size-2 rounded-full bg-zinc-900" />
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-zinc-500">
      <span class="flex items-center gap-1.5"><span class="h-0.5 w-4 bg-teal-700" />With plan</span>
      <span class="flex items-center gap-1.5"><span class="h-0 w-4 border-t border-dashed border-zinc-400" />Without plan</span>
      <span>People queuing at all stations. Drag across the chart to move through the exit.</span>
    </div>
  </div>
</template>
