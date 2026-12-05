<script setup lang="ts">
import { useOrbitStore } from '~/stores/orbitStore'
import type { PlaceCandidate } from '~/types/orbit'

const store = useOrbitStore()

const uploadedFile = ref<File | null>(null)
const pastedNotes = ref('')
const uploadError = ref<string | null>(null)
const showMore = ref(false)

const quickPlaces: PlaceCandidate[] = [
  { name: 'The Exchange TRX, Kuala Lumpur', lat: 3.1425, lng: 101.7181, category: 'Commercial & Event Plaza' },
  { name: 'Merdeka 118 Precinct, Kuala Lumpur', lat: 3.1416, lng: 101.7007, category: 'Stadium & National Landmark' },
  { name: 'KLCC Park & Esplanade, Kuala Lumpur', lat: 3.1557, lng: 101.7147, category: 'Mega-Event & Countdown Hub' },
  { name: 'Stadium Nasional Bukit Jalil', lat: 3.0546, lng: 101.6914, category: 'National Stadium (85k+)' },
  { name: 'Sunway Pyramid, Bandar Sunway', lat: 3.0725, lng: 101.6065, category: 'Entertainment & BRT Hub' },
]

const eventTypes = [
  { label: 'Concert', value: 'concert' },
  { label: 'Countdown', value: 'countdown' },
  { label: 'Rally', value: 'rally' },
  { label: 'Street festival', value: 'festival' },
]

const weatherOptions = [
  { label: 'Clear', value: 'clear' },
  { label: 'Light rain', value: 'light_rain' },
  { label: 'Storm', value: 'heavy_rain' },
  { label: 'Very hot', value: 'extreme_heat' },
] as const

const voucherValues = [3, 5, 8, 10]
const availableBrands = ['ZUS Coffee', 'Starbucks', 'FamilyMart', 'Tealive', "Touch 'n Go"]

const showDropdown = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null

function onSearchInput(val: string) {
  store.placeQuery = val
  if (store.selectedPlace && val !== store.selectedPlace.name) store.clearSelectedPlace()
  showDropdown.value = true
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => store.searchPlaces(val), 280)
}

function hideDropdownSoon() {
  setTimeout(() => (showDropdown.value = false), 150)
}

async function pickPlace(place: PlaceCandidate) {
  showDropdown.value = false
  await store.selectPlace(place)
}

function toggleBrand(brand: string) {
  const list = [...store.intake.partner_brands]
  const idx = list.indexOf(brand)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(brand)
  store.intake.partner_brands = list
}

const canSubmit = computed(() =>
  Boolean(
    store.intake.venue_id
      && store.intake.crowd_size != null
      && store.intake.crowd_size >= 1000
      && store.intake.event_type
      && store.intake.event_end_time.trim()
      && store.intake.weather,
  ),
)

const nearbyStations = computed(() =>
  [...(store.previewVenue?.nodes || [])]
    .filter((n) => ['lrt_mrt', 'monorail', 'ktm_brt', 'public_bus'].includes(n.mode))
    .sort((a, b) => (a.walking_minutes_from_center ?? 99) - (b.walking_minutes_from_center ?? 99)),
)

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function onFileReject(files: File[]) {
  uploadError.value = `${files.map((f) => f.name).join(', ')} can't be read. Use a PDF, Word, text or image file.`
}

async function handleExtractSubmit() {
  uploadError.value = null
  if (!uploadedFile.value && !pastedNotes.value.trim()) return
  await store.extractDraftFromDocument(uploadedFile.value, pastedNotes.value)
}

const customPrompt = computed({
  get: () => store.intake.custom_prompt ?? '',
  set: (val: string) => {
    store.intake.custom_prompt = val.trim() ? val : null
  },
})

const sourceLabel: Record<string, string> = { extracted: 'From the file', inferred: 'Worked out', default: 'Default' }
</script>

<template>
  <div class="mx-auto w-full max-w-3xl py-4">
    <!-- Choose how to start -->
    <template v-if="store.setupMode === 'choose'">
      <h1 class="text-2xl font-medium text-zinc-900 sm:text-3xl">Plan an event exit</h1>
      <p class="mt-2 text-sm text-zinc-600">Start from a document you already have, or enter the details yourself.</p>

      <div class="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <button
          type="button"
          class="group flex flex-col rounded-xl border border-zinc-200 bg-white p-6 text-left transition-colors duration-150 hover:border-zinc-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
          @click="store.setupMode = 'upload'"
        >
          <UIcon name="i-lucide-file-up" class="size-5 text-zinc-500" />
          <span class="mt-4 text-base font-medium text-zinc-900">Upload a brief</span>
          <span class="mt-1 text-sm leading-relaxed text-zinc-600">
            An operations plan, Word brief, flyer or notes. The venue, crowd size, end time and weather are read from it, and you check them before anything runs.
          </span>
          <span class="mt-6 flex items-center gap-2 text-sm text-zinc-900">
            Upload
            <UIcon name="i-lucide-arrow-right" class="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </span>
        </button>

        <button
          type="button"
          class="group flex flex-col rounded-xl border border-zinc-200 bg-white p-6 text-left transition-colors duration-150 hover:border-zinc-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
          @click="store.openManualSetup()"
        >
          <UIcon name="i-lucide-pen-line" class="size-5 text-zinc-500" />
          <span class="mt-4 text-base font-medium text-zinc-900">Enter details</span>
          <span class="mt-1 text-sm leading-relaxed text-zinc-600">
            Pick a venue anywhere in Malaysia, then set the crowd, end time and weather. Nearby stations are found for you.
          </span>
          <span class="mt-6 flex items-center gap-2 text-sm text-zinc-900">
            Start
            <UIcon name="i-lucide-arrow-right" class="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </span>
        </button>
      </div>
    </template>

    <!-- Upload -->
    <template v-else-if="store.setupMode === 'upload'">
      <UButton size="sm" color="neutral" variant="link" icon="i-lucide-arrow-left" label="Back" class="-ml-2 mb-4 px-2" @click="store.setupMode = 'choose'" />

      <h1 class="text-2xl font-medium text-zinc-900 sm:text-3xl">Upload a brief</h1>
      <p class="mt-2 text-sm text-zinc-600">You'll check every detail before the plan is built.</p>

      <div class="mt-8 space-y-6">
        <UAlert v-if="uploadError" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="uploadError" />

        <div v-if="!uploadedFile" class="space-y-3">
          <UFileUpload
            v-model="uploadedFile"
            accept=".pdf,.doc,.docx,.txt,.md,.csv,.json,image/*"
            variant="area"
            :file-image="false"
            :preview="false"
            color="neutral"
            icon="i-lucide-upload"
            label="Drop a file here or click to choose"
            description="PDF, Word, text or image, up to 10 MB"
            class="w-full"
            :ui="{ base: 'min-h-48 bg-white' }"
            @update:model-value="uploadError = null"
            @reject="onFileReject"
          />
          <div class="flex items-center gap-2 text-sm text-zinc-500">
            No brief to hand?
            <UButton
              size="sm"
              color="neutral"
              variant="link"
              class="px-0"
              label="Use the Merdeka 118 sample"
              :loading="store.isExtractingDraft"
              @click="store.loadSampleBriefAndExtract()"
            />
          </div>
        </div>

        <div v-else>
          <div class="mb-2 text-sm text-zinc-500">File</div>
          <div class="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3">
            <UIcon name="i-lucide-file-text" class="size-5 shrink-0 text-zinc-500" />
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm text-zinc-900">{{ uploadedFile.name }}</div>
              <div class="font-mono text-xs tabular-nums text-zinc-500">{{ formatSize(uploadedFile.size) }}</div>
            </div>
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Remove file" @click="uploadedFile = null" />
          </div>
        </div>

        <UFormField label="Anything the file doesn't say" hint="Optional">
          <UTextarea
            v-model="pastedNotes"
            :rows="3"
            placeholder="Road closures, voucher partners, a different end time"
            class="w-full"
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-6">
          <UButton color="neutral" variant="ghost" label="Enter details instead" @click="store.openManualSetup()" />
          <UButton
            color="neutral"
            trailing-icon="i-lucide-arrow-right"
            label="Read the brief"
            :loading="store.isExtractingDraft"
            :disabled="!uploadedFile && !pastedNotes.trim()"
            @click="handleExtractSubmit()"
          />
        </div>
      </div>
    </template>

    <!-- Details (draft review or manual) -->
    <template v-else>
      <UButton
        size="sm"
        color="neutral"
        variant="link"
        icon="i-lucide-arrow-left"
        :label="store.setupMode === 'draft' ? 'Use a different file' : 'Back'"
        class="-ml-2 mb-4 px-2"
        @click="store.setupMode = store.setupMode === 'draft' ? 'upload' : 'choose'"
      />

      <h1 class="text-2xl font-medium text-zinc-900 sm:text-3xl">
        {{ store.setupMode === 'draft' ? 'Check the event details' : 'Event details' }}
      </h1>
      <p v-if="store.setupMode === 'draft' && store.draftMeta" class="mt-2 text-sm text-zinc-600">
        Read from <span class="text-zinc-900">{{ store.draftMeta.source_filename }}</span>. Change anything that's wrong.
      </p>

      <!-- What was read from the file -->
      <section v-if="store.setupMode === 'draft' && store.draftMeta" class="mt-8 border-y border-zinc-200 py-6">
        <p class="text-sm leading-relaxed text-zinc-700">{{ store.draftMeta.extraction_summary }}</p>
        <dl class="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
          <div v-for="item in store.draftMeta.highlights" :key="item.field" class="flex items-baseline justify-between gap-4 text-sm">
            <dt class="text-zinc-500">{{ item.field }}</dt>
            <dd class="min-w-0 truncate text-right text-zinc-900">
              {{ item.value }}
              <span class="ml-1 text-xs text-zinc-400">{{ sourceLabel[item.source] }}</span>
            </dd>
          </div>
        </dl>
        <div v-if="store.draftMeta.assumptions.length" class="mt-4 text-sm">
          <div class="text-zinc-900">Check these</div>
          <ul class="mt-1 list-disc space-y-1 pl-5 text-zinc-600">
            <li v-for="a in store.draftMeta.assumptions" :key="a">{{ a }}</li>
          </ul>
        </div>
      </section>

      <div class="mt-8 space-y-10">
        <!-- Venue -->
        <section class="space-y-3">
          <h2 class="text-base font-medium text-zinc-900">Venue</h2>
          <div class="relative">
            <UInput
              :model-value="store.placeQuery"
              icon="i-lucide-map-pin"
              size="lg"
              placeholder="Search a venue or address"
              aria-label="Venue"
              :loading="store.isSearchingPlaces"
              class="w-full"
              @update:model-value="(v) => onSearchInput(String(v))"
              @focus="showDropdown = true"
              @blur="hideDropdownSoon()"
            />
            <div
              v-if="showDropdown && store.placeResults.length"
              class="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-zinc-200 bg-white p-1 shadow-md"
            >
              <button
                v-for="p in store.placeResults"
                :key="`${p.lat}-${p.lng}-${p.name}`"
                type="button"
                class="flex w-full flex-col rounded-md px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-zinc-50"
                @mousedown.prevent="pickPlace(p)"
              >
                <span class="text-zinc-900">{{ p.name }}</span>
                <span class="text-xs text-zinc-500">{{ p.category }}</span>
              </button>
            </div>
          </div>

          <div v-if="!store.selectedPlace" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span class="text-zinc-500">Try</span>
            <button
              v-for="qp in quickPlaces"
              :key="qp.name"
              type="button"
              class="text-zinc-700 underline decoration-zinc-300 underline-offset-4 transition-colors duration-150 hover:text-zinc-900 hover:decoration-zinc-900"
              @click="pickPlace(qp)"
            >
              {{ qp.name.split(',')[0] }}
            </button>
          </div>

          <div v-if="store.isPreviewLoading" class="text-sm text-zinc-500">Finding stations nearby</div>
          <div v-else-if="nearbyStations.length" class="text-sm">
            <div class="text-zinc-500">{{ nearbyStations.length }} stations within walking distance</div>
            <ul class="mt-2 divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">
              <li v-for="st in nearbyStations" :key="st.code" class="flex items-center justify-between px-4 py-2">
                <span class="text-zinc-900">{{ st.name }}</span>
                <span class="font-mono text-xs tabular-nums text-zinc-500">{{ st.walking_minutes_from_center }} min walk</span>
              </li>
            </ul>
          </div>
        </section>

        <!-- Crowd and timing -->
        <section class="space-y-4">
          <h2 class="text-base font-medium text-zinc-900">Crowd and timing</h2>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <UFormField label="Expected crowd">
              <UInputNumber
                v-model="store.intake.crowd_size"
                color="neutral"
                :increment="{ color: 'neutral' }"
                :decrement="{ color: 'neutral' }"
                :min="1000"
                :max="150000"
                :step="5000"
                :format-options="{ useGrouping: true }"
                placeholder="45,000"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Event type">
              <USelect v-model="store.intake.event_type" :items="eventTypes" placeholder="Choose" class="w-full" />
            </UFormField>
            <UFormField label="Event ends at">
              <UInput v-model="store.intake.event_end_time" placeholder="23:30" class="w-full font-mono" />
            </UFormField>
          </div>

          <UFormField label="Weather">
            <div class="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-white p-0.5" role="radiogroup" aria-label="Weather">
              <button
                v-for="w in weatherOptions"
                :key="w.value"
                type="button"
                role="radio"
                :aria-checked="store.intake.weather === w.value"
                class="rounded-md px-3 py-1.5 text-sm transition-colors duration-150"
                :class="store.intake.weather === w.value ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
                @click="store.intake.weather = w.value"
              >
                {{ w.label }}
              </button>
            </div>
          </UFormField>
        </section>

        <!-- Vouchers -->
        <section class="space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-base font-medium text-zinc-900">Walk-further vouchers</h2>
              <p class="mt-1 text-sm text-zinc-600">Give people a voucher for using a quieter station instead of the closest one.</p>
            </div>
            <USwitch v-model="store.intake.incentive_enabled" aria-label="Offer vouchers" />
          </div>

          <div v-if="store.intake.incentive_enabled" class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <UFormField label="Voucher value">
              <div class="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5" role="radiogroup" aria-label="Voucher value">
                <button
                  v-for="v in voucherValues"
                  :key="v"
                  type="button"
                  role="radio"
                  :aria-checked="store.intake.voucher_budget_rm === v"
                  class="rounded-md px-3 py-1.5 font-mono text-sm tabular-nums transition-colors duration-150"
                  :class="store.intake.voucher_budget_rm === v ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
                  @click="store.intake.voucher_budget_rm = v"
                >
                  RM {{ v }}
                </button>
              </div>
            </UFormField>
            <UFormField label="Partner merchants">
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="b in availableBrands"
                  :key="b"
                  type="button"
                  :aria-pressed="store.intake.partner_brands.includes(b)"
                  class="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors duration-150"
                  :class="store.intake.partner_brands.includes(b) ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'"
                  @click="toggleBrand(b)"
                >
                  <UIcon v-if="store.intake.partner_brands.includes(b)" name="i-lucide-check" class="size-3.5" />
                  {{ b }}
                </button>
              </div>
            </UFormField>
          </div>
        </section>

        <!-- More options -->
        <section>
          <button
            type="button"
            class="flex items-center gap-2 text-sm text-zinc-700 transition-colors duration-150 hover:text-zinc-900"
            :aria-expanded="showMore"
            @click="showMore = !showMore"
          >
            <UIcon name="i-lucide-chevron-right" class="size-4 transition-transform duration-150" :class="showMore ? 'rotate-90' : ''" />
            Who is coming, and special instructions
          </button>
          <div v-if="showMore" class="mt-4 space-y-4 pl-6">
            <div class="grid grid-cols-3 gap-4">
              <UFormField label="Young adults %">
                <UInputNumber v-model="store.intake.demographics.youth_pct" :min="0" :max="100" class="w-full" />
              </UFormField>
              <UFormField label="Families %">
                <UInputNumber v-model="store.intake.demographics.families_pct" :min="0" :max="100" class="w-full" />
              </UFormField>
              <UFormField label="Elderly / OKU %">
                <UInputNumber v-model="store.intake.demographics.elderly_oku_pct" :min="0" :max="100" class="w-full" />
              </UFormField>
            </div>
            <UFormField label="Special instructions">
              <UTextarea v-model="customPrompt" :rows="2" placeholder="Stage 12 extra buses, or keep Gate A closed" class="w-full" />
            </UFormField>
          </div>
        </section>

        <div class="flex items-center justify-end gap-3 border-t border-zinc-200 pt-6">
          <span v-if="!canSubmit" class="text-sm text-zinc-500">Add the venue, crowd, type, end time and weather</span>
          <UButton
            size="lg"
            color="neutral"
            trailing-icon="i-lucide-arrow-right"
            label="Build exit plan"
            :loading="store.isOptimizing"
            :disabled="!canSubmit"
            @click="store.runOptimization()"
          />
        </div>
      </div>
    </template>
  </div>
</template>
