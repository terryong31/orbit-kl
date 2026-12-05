<script setup lang="ts">
import { useOrbitStore } from '~/stores/orbitStore'
import { modeIcon, shortName } from '~/composables/usePlanModel'

const store = useOrbitStore()
const promptText = ref('')

// Structured choices, so a what-if never depends on the wording being understood
const outOfService = ref<string[]>([])
const trainCapacity = ref(1)
const radiusKm = ref<number | null>(null)
const rain = ref(false)

const capacityOptions = [
  { label: 'Normal', value: 1 },
  { label: '+30%', value: 1.3 },
  { label: 'Double', value: 2 },
]
const radiusOptions = [
  { label: 'As now', value: null },
  { label: '3 km', value: 3 },
  { label: '4 km', value: 4 },
  { label: '5 km', value: 5 },
]

const stations = computed(() => {
  const run = store.currentRun
  if (!run) return []
  const nodes = run.framework_report.network_nodes?.length ? run.framework_report.network_nodes : store.currentRunVenue?.nodes || []
  return [...nodes]
    .filter((n) => n.code && n.name)
    .sort((a, b) => (a.walking_minutes_from_center ?? 99) - (b.walking_minutes_from_center ?? 99))
    .map((n) => ({ code: n.code!, name: shortName(n.name!), mode: n.mode || 'unknown' }))
})

const RAIL = ['lrt_mrt', 'monorail', 'ktm_brt']
const BUS = ['shuttle_bus', 'public_bus']

function toggleStation(code: string) {
  outOfService.value = outOfService.value.includes(code)
    ? outOfService.value.filter((c) => c !== code)
    : [...outOfService.value, code]
}

function selectGroup(modes: string[]) {
  const codes = stations.value.filter((s) => modes.includes(s.mode)).map((s) => s.code)
  const allOn = codes.every((c) => outOfService.value.includes(c))
  outOfService.value = allOn
    ? outOfService.value.filter((c) => !codes.includes(c))
    : [...new Set([...outOfService.value, ...codes])]
}

const summary = computed(() => {
  const parts: string[] = []
  if (outOfService.value.length) {
    const off = (modes: string[]) => {
      const codes = stations.value.filter((s) => modes.includes(s.mode)).map((s) => s.code)
      return codes.length > 0 && codes.every((c) => outOfService.value.includes(c))
    }
    const covered = new Set<string>()
    const groupParts: string[] = []
    if (off([...RAIL, ...BUS])) {
      groupParts.push('all public transport')
      stations.value.filter((s) => [...RAIL, ...BUS].includes(s.mode)).forEach((s) => covered.add(s.code))
    } else {
      if (off(RAIL)) {
        groupParts.push('all trains')
        stations.value.filter((s) => RAIL.includes(s.mode)).forEach((s) => covered.add(s.code))
      }
      if (off(BUS)) {
        groupParts.push('all buses')
        stations.value.filter((s) => BUS.includes(s.mode)).forEach((s) => covered.add(s.code))
      }
    }
    const rest = stations.value.filter((s) => outOfService.value.includes(s.code) && !covered.has(s.code)).map((s) => s.name)
    parts.push(`${[...groupParts, ...rest].join(', ')} not running`)
  }
  if (trainCapacity.value !== 1) parts.push(trainCapacity.value === 2 ? 'double the trains' : '30% more trains')
  if (radiusKm.value) parts.push(`stations within ${radiusKm.value} km`)
  if (rain.value) parts.push('heavy rain')
  return parts.join(', ')
})

const hasChoices = computed(() => Boolean(summary.value))
const canRun = computed(() => hasChoices.value || promptText.value.trim().length > 1)

function reset() {
  promptText.value = ''
  outOfService.value = []
  trainCapacity.value = 1
  radiusKm.value = null
  rain.value = false
}

async function submit() {
  if (!canRun.value || store.isRefining || store.isOptimizing) return
  const text = [summary.value, promptText.value.trim()].filter(Boolean).join('; ')
  const overrides = hasChoices.value
    ? {
        closed_nodes: outOfService.value,
        rail_capacity_multiplier: trainCapacity.value !== 1 ? trainCapacity.value : null,
        search_radius_km: radiusKm.value,
        rain: rain.value,
      }
    : undefined
  store.showRefineModal = false
  reset()
  await store.runRefinement(text.charAt(0).toUpperCase() + text.slice(1), overrides)
}

const segBtn = (active: boolean) =>
  active ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'
</script>

<template>
  <UModal
    v-model:open="store.showRefineModal"
    title="Test a what-if"
    description="Change the conditions and the exit is simulated again. Your current plan is kept."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="space-y-6">
        <!-- Out of service -->
        <section>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="text-sm font-medium text-zinc-900">Not running</h3>
            <div class="flex gap-3 text-xs">
              <button type="button" class="text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900" @click="selectGroup(RAIL)">All trains</button>
              <button type="button" class="text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900" @click="selectGroup(BUS)">All buses</button>
              <button type="button" class="text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900" @click="selectGroup([...RAIL, ...BUS])">All public transport</button>
            </div>
          </div>
          <div class="mt-2 flex flex-wrap gap-2">
            <button
              v-for="s in stations"
              :key="s.code"
              type="button"
              :aria-pressed="outOfService.includes(s.code)"
              class="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors duration-150"
              :class="outOfService.includes(s.code) ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 text-zinc-700 hover:border-zinc-400'"
              @click="toggleStation(s.code)"
            >
              <UIcon :name="outOfService.includes(s.code) ? 'i-lucide-x' : modeIcon(s.mode)" class="size-3.5" />
              {{ s.name }}
            </button>
          </div>
        </section>

        <div class="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <section>
            <h3 class="text-sm font-medium text-zinc-900">Train capacity</h3>
            <p class="text-xs text-zinc-500">Extra trains or shorter gaps between them</p>
            <div class="mt-2 inline-flex rounded-lg border border-zinc-200 p-0.5" role="radiogroup" aria-label="Train capacity">
              <button
                v-for="o in capacityOptions"
                :key="o.label"
                type="button"
                role="radio"
                :aria-checked="trainCapacity === o.value"
                class="rounded-md px-3 py-1 text-sm transition-colors duration-150"
                :class="segBtn(trainCapacity === o.value)"
                @click="trainCapacity = o.value"
              >
                {{ o.label }}
              </button>
            </div>
          </section>

          <section>
            <h3 class="text-sm font-medium text-zinc-900">Look for stations within</h3>
            <p class="text-xs text-zinc-500">Adds rail stations further from the venue</p>
            <div class="mt-2 inline-flex rounded-lg border border-zinc-200 p-0.5" role="radiogroup" aria-label="Search radius">
              <button
                v-for="o in radiusOptions"
                :key="o.label"
                type="button"
                role="radio"
                :aria-checked="radiusKm === o.value"
                class="rounded-md px-3 py-1 text-sm transition-colors duration-150"
                :class="segBtn(radiusKm === o.value)"
                @click="radiusKm = o.value"
              >
                {{ o.label }}
              </button>
            </div>
          </section>
        </div>

        <label class="flex cursor-pointer items-center justify-between gap-4">
          <span>
            <span class="block text-sm font-medium text-zinc-900">Heavy rain</span>
            <span class="block text-xs text-zinc-500">People walk about a quarter slower</span>
          </span>
          <USwitch v-model="rain" aria-label="Heavy rain" />
        </label>

        <UFormField label="Or describe it" hint="Optional">
          <UTextarea
            v-model="promptText"
            :rows="2"
            placeholder="Sri Petaling LRT breaks down, add 8 shuttle buses"
            class="w-full"
            @keydown.meta.enter="submit()"
          />
        </UFormField>

        <div class="flex items-center justify-between gap-3 border-t border-zinc-200 pt-4">
          <p class="min-w-0 truncate text-sm text-zinc-600">{{ summary ? `Testing: ${summary}` : '' }}</p>
          <UButton color="neutral" label="Run what-if" :disabled="!canRun" @click="submit()" />
        </div>
      </div>
    </template>
  </UModal>
</template>
