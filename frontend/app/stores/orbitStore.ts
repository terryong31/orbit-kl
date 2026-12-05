import { defineStore } from 'pinia'
import { markRaw, shallowRef } from 'vue'
import type {
  AlertBanner,
  DraftExtractionResponse,
  EventIntake,
  EventIntakeForm,
  PlaceCandidate,
  SimulationRunRecord,
  StepperLogItem,
  Venue,
} from '~/types/orbit'

function createEmptyIntake(): EventIntakeForm {
  return {
    venue_id: '',
    venue_name: null,
    venue_lat: null,
    venue_lng: null,
    crowd_size: null,
    event_type: undefined,
    event_end_time: '',
    weather: undefined,
    demographics: {
      youth_pct: 60,
      families_pct: 25,
      elderly_oku_pct: 15,
    },
    origin_corridors: {
      pj_subang_kj: 0.4,
      kepong_putrajaya_py: 0.3,
      kl_sentral_hub: 0.2,
      ehailing_local: 0.1,
    },
    incentive_enabled: false,
    voucher_budget_rm: 5,
    partner_brands: [],
    custom_prompt: null,
  }
}

function freezePlaybackPayloads(run: SimulationRunRecord): SimulationRunRecord {
  if (run.baseline_playback) {
    run.baseline_playback = markRaw(run.baseline_playback)
  }
  if (run.optimized_playback) {
    run.optimized_playback = markRaw(run.optimized_playback)
  }
  return markRaw(run)
}

export const useOrbitStore = defineStore('orbit', () => {
  const config = useRuntimeConfig()
  const apiBase = config.public.apiBase

  // Strictly sequential flow inside /get-started: setup -> simulating -> results
  const step = ref<'setup' | 'simulating' | 'results'>('setup')
  const activeDemoTitle = ref<string | null>(null)
  // Step 1 interview flow: choose -> upload -> draft | manual
  const setupMode = ref<'choose' | 'upload' | 'draft' | 'manual'>('choose')
  const draftMeta = shallowRef<DraftExtractionResponse | null>(null)
  const isExtractingDraft = ref(false)

  // Dynamic place search & preview on Step 1
  const placeQuery = ref('')
  const placeResults = shallowRef<PlaceCandidate[]>([])
  const selectedPlace = ref<PlaceCandidate | null>(null)
  const previewVenue = shallowRef<Venue | null>(null)
  const isSearchingPlaces = ref(false)
  const isPreviewLoading = ref(false)

  const goldenRuns = shallowRef<any[]>([])
  const isOptimizing = ref(false)
  const isRefining = ref(false)
  const errorMessage = ref<string | null>(null)
  const stepperLogs = ref<StepperLogItem[]>([])
  const currentRun = shallowRef<SimulationRunRecord | null>(null)
  const currentRunVenue = shallowRef<Venue | null>(null)
  const previousRefinementDelta = ref<{ avg_wait_mins: number; clearance_time_mins: number } | null>(null)
  // What-if runs are separate runs; keep the plan they started from so the operator can go back
  const baseRun = shallowRef<SimulationRunRecord | null>(null)
  const whatIfPrompt = ref<string | null>(null)

  const showQrModal = ref(false)
  const showRefineModal = ref(false)

  const mapVariant = ref<'optimized' | 'baseline' | 'split'>('optimized')
  const isPlaying = ref(false)
  const playbackSpeed = ref<1 | 5 | 20>(5)

  const intake = ref<EventIntakeForm>(createEmptyIntake())

  function resetIntake() {
    placeQuery.value = ''
    selectedPlace.value = null
    previewVenue.value = null
    draftMeta.value = null
    errorMessage.value = null
    intake.value = createEmptyIntake()
  }

  function openManualSetup() {
    resetIntake()
    setupMode.value = 'manual'
  }

  function clearSelectedPlace() {
    selectedPlace.value = null
    previewVenue.value = null
    intake.value.venue_id = ''
    intake.value.venue_name = null
    intake.value.venue_lat = null
    intake.value.venue_lng = null
  }

  async function loadInitialData() {
    try {
      const [placesRes, gRes] = await Promise.all([
        $fetch<PlaceCandidate[]>(`${apiBase}/api/places/search`),
        $fetch<any[]>(`${apiBase}/api/runs?golden_only=true`),
      ])
      placeResults.value = placesRes || []
      goldenRuns.value = gRes || []
      if (selectedPlace.value) {
        await fetchPlacePreview(selectedPlace.value)
      }
    } catch (err: any) {
      errorMessage.value = err?.message || 'Unable to reach OrbitKL API.'
    }
  }

  async function searchPlaces(query: string) {
    isSearchingPlaces.value = true
    try {
      const res = await $fetch<PlaceCandidate[]>(`${apiBase}/api/places/search`, {
        query: { q: query },
      })
      placeResults.value = res || []
    } catch {
      // keep existing results
    } finally {
      isSearchingPlaces.value = false
    }
  }

  async function fetchPlacePreview(place: PlaceCandidate) {
    isPreviewLoading.value = true
    try {
      const res = await $fetch<{ venue: Venue }>(`${apiBase}/api/places/preview`, {
        query: { lat: place.lat, lng: place.lng, name: place.name },
      })
      previewVenue.value = markRaw(res.venue)
    } catch {
      previewVenue.value = null
    } finally {
      isPreviewLoading.value = false
    }
  }

  async function selectPlace(place: PlaceCandidate) {
    selectedPlace.value = place
    placeQuery.value = place.name
    intake.value.venue_id = place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)
    intake.value.venue_name = place.name
    intake.value.venue_lat = place.lat
    intake.value.venue_lng = place.lng
    await fetchPlacePreview(place)
  }

  async function loadGoldenDemo(runIdOrSlug: string, customTitle?: string) {
    errorMessage.value = null
    previousRefinementDelta.value = null
    isPlaying.value = false
    if (!goldenRuns.value.length) {
      await loadInitialData()
    }
    const match =
      goldenRuns.value.find((r) => r.id === runIdOrSlug) ||
      goldenRuns.value.find((r) => r.venue_slug === runIdOrSlug) ||
      goldenRuns.value[0]
    if (!match) return
    try {
      const [fullRun, venueRes] = await Promise.all([
        $fetch<SimulationRunRecord>(`${apiBase}/api/runs/${match.id}`),
        $fetch<Venue>(`${apiBase}/api/venues/${match.venue_slug}`),
      ])
      currentRun.value = freezePlaybackPayloads(fullRun)
      currentRunVenue.value = markRaw(venueRes)
      baseRun.value = null
      whatIfPrompt.value = null
      activeDemoTitle.value = customTitle || null
      step.value = 'results'
    } catch (err: any) {
      errorMessage.value = err?.message || 'Failed to load preset simulation.'
    }
  }

  async function _consumeSse(url: string, body: unknown, onComplete: (data: any) => Promise<void> | void) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status}: ${await resp.text()}`)
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let completed = false

    const processChunk = async (chunk: string) => {
      const lines = chunk.split('\n')
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, '')
        if (!line.startsWith('data:')) continue
        const jsonStr = line.slice(5).trim()
        if (!jsonStr) continue
        try {
          const payload = JSON.parse(jsonStr)
          if (payload.type === 'complete') {
            completed = true
            await onComplete(payload)
          } else if (payload.type === 'error') {
            throw new Error(payload.message || 'Optimization stream error')
          } else {
            stepperLogs.value.push({
              id: `${Date.now()}-${Math.random()}`,
              type: payload.type || 'step',
              step: payload.step || (payload.type === 'iteration' ? `iteration_${payload.iteration}` : undefined),
              title: payload.title || 'Processing',
              detail: payload.detail || '',
              model: payload.model,
              timestamp: new Date().toLocaleTimeString(),
            })
          }
        } catch (e) {
          if (e instanceof SyntaxError) continue
          throw e
        }
      }
    }

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() || ''

      for (const chunk of chunks) {
        if (chunk.trim()) {
          await processChunk(chunk)
        }
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, '\n')
    if (buffer.trim()) {
      await processChunk(buffer)
    }

    if (!completed) {
      throw new Error('Simulation stream ended before completion. Please try again.')
    }
  }

  async function runOptimization() {
    if (
      !intake.value.venue_id ||
      intake.value.crowd_size == null ||
      intake.value.crowd_size < 1000 ||
      !intake.value.event_type ||
      !intake.value.event_end_time.trim() ||
      !intake.value.weather
    ) {
      errorMessage.value = 'Please fill in the event location, crowd size, event type, exit time, and weather forecast.'
      return
    }

    const payloadIntake: EventIntake = {
      ...intake.value,
      crowd_size: intake.value.crowd_size,
      event_type: intake.value.event_type,
      event_end_time: intake.value.event_end_time.trim(),
      weather: intake.value.weather,
    }

    errorMessage.value = null
    previousRefinementDelta.value = null
    isOptimizing.value = true
    isPlaying.value = false
    currentRun.value = null
    baseRun.value = null
    whatIfPrompt.value = null
    step.value = 'simulating'
    stepperLogs.value = [
      {
        id: 'init',
        type: 'step',
        step: 'init',
        title: 'Discovering Nearby Transit & Building Scenario',
        detail: `Mapping rail stations, shuttle zones, and ${payloadIntake.incentive_enabled ? `RM ${payloadIntake.voucher_budget_rm} merchant voucher perks` : 'standard dispersal'} for ${payloadIntake.crowd_size.toLocaleString()} pax at ${payloadIntake.venue_name || payloadIntake.venue_id}.`,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]

    try {
      await _consumeSse(`${apiBase}/api/runs/optimize/stream`, payloadIntake, async (payload) => {
        const run = payload.run as SimulationRunRecord
        currentRun.value = freezePlaybackPayloads(run)
        try {
          const v = await $fetch<Venue>(`${apiBase}/api/venues/${run.venue_slug}`)
          currentRunVenue.value = markRaw(v)
        } catch {
          currentRunVenue.value = previewVenue.value
        }
        step.value = 'results'
      })
    } catch (err: any) {
      errorMessage.value = err?.message || 'Simulation failed.'
      step.value = 'setup'
    } finally {
      isOptimizing.value = false
    }
  }

  async function runRefinement(prompt: string, overrides?: Record<string, unknown>) {
    if (!currentRun.value || !prompt.trim()) return
    errorMessage.value = null
    isRefining.value = true
    isPlaying.value = false
    step.value = 'simulating'
    stepperLogs.value = [
      {
        id: 'refine-start',
        type: 'step',
        step: 'refine_init',
        title: 'Re-simulating What-If Scenario',
        detail: prompt,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]
    const startedFrom = baseRun.value || currentRun.value
    try {
      await _consumeSse(
        `${apiBase}/api/runs/${currentRun.value.id}/refine/stream`,
        { prompt, overrides: overrides || null },
        (payload) => {
          previousRefinementDelta.value = payload.previous_optimized_metrics || null
          baseRun.value = startedFrom
          whatIfPrompt.value = whatIfPrompt.value ? `${whatIfPrompt.value}; ${prompt}` : prompt
          currentRun.value = freezePlaybackPayloads(payload.run as SimulationRunRecord)
          step.value = 'results'
        },
      )
    } catch (err: any) {
      errorMessage.value = err?.message || 'Refinement failed.'
      step.value = 'results'
    } finally {
      isRefining.value = false
    }
  }

  async function publishRun(activeAlert?: AlertBanner) {
    if (!currentRun.value) return null
    const res = await $fetch<any>(`${apiBase}/api/runs/${currentRun.value.id}/publish`, {
      method: 'POST',
      body: activeAlert ? { active_alert: activeAlert } : {},
    })
    const updated = { ...currentRun.value, is_published: true }
    if (res?.active_alert) {
      updated.active_alert = res.active_alert
    }
    currentRun.value = freezePlaybackPayloads(updated)
    return res
  }

  function restoreBaseRun() {
    if (!baseRun.value) return
    currentRun.value = baseRun.value
    baseRun.value = null
    whatIfPrompt.value = null
    previousRefinementDelta.value = null
  }

  function startSetup() {
    isPlaying.value = false
    activeDemoTitle.value = null
    setupMode.value = 'choose'
    step.value = 'setup'
  }

  function backToSetup() {
    isPlaying.value = false
    setupMode.value = 'choose'
    draftMeta.value = null
    activeDemoTitle.value = null
    step.value = 'setup'
  }

  async function extractDraftFromDocument(file: File | null, notes?: string) {
    errorMessage.value = null
    isExtractingDraft.value = true
    try {
      const formData = new FormData()
      if (file) {
        formData.append('file', file)
      }
      if (notes && notes.trim()) {
        formData.append('notes', notes.trim())
      }
      const res = await $fetch<DraftExtractionResponse>(`${apiBase}/api/intake/extract`, {
        method: 'POST',
        body: formData,
      })
      intake.value = {
        ...res.intake,
        venue_name: res.intake.venue_name ?? null,
        venue_lat: res.intake.venue_lat ?? null,
        venue_lng: res.intake.venue_lng ?? null,
      }
      placeQuery.value = res.intake.venue_name || res.intake.venue_id
      if (res.intake.venue_lat != null && res.intake.venue_lng != null) {
        selectedPlace.value = {
          name: res.intake.venue_name || res.intake.venue_id,
          lat: res.intake.venue_lat,
          lng: res.intake.venue_lng,
          category: 'Extracted Venue',
        }
      }
      previewVenue.value = markRaw(res.preview_venue)
      draftMeta.value = markRaw(res)
      setupMode.value = 'draft'
    } catch (err: any) {
      errorMessage.value = err?.data?.detail || err?.message || 'Could not extract event brief.'
    } finally {
      isExtractingDraft.value = false
    }
  }

  async function loadSampleBriefAndExtract() {
    errorMessage.value = null
    isExtractingDraft.value = true
    try {
      const sample = await $fetch<{ filename: string; text: string }>(`${apiBase}/api/intake/sample-brief`)
      const file = new File([sample.text], sample.filename, { type: 'text/plain' })
      await extractDraftFromDocument(file, '')
    } catch (err: any) {
      errorMessage.value = err?.data?.detail || err?.message || 'Could not load sample brief.'
      isExtractingDraft.value = false
    }
  }

  return {
    step,
    activeDemoTitle,
    setupMode,
    draftMeta,
    isExtractingDraft,
    placeQuery,
    placeResults,
    selectedPlace,
    previewVenue,
    isSearchingPlaces,
    isPreviewLoading,
    goldenRuns,
    intake,
    isOptimizing,
    isRefining,
    errorMessage,
    stepperLogs,
    currentRun,
    currentRunVenue,
    previousRefinementDelta,
    baseRun,
    whatIfPrompt,
    restoreBaseRun,
    showQrModal,
    showRefineModal,
    mapVariant,
    isPlaying,
    playbackSpeed,
    loadInitialData,
    searchPlaces,
    selectPlace,
    clearSelectedPlace,
    resetIntake,
    openManualSetup,
    extractDraftFromDocument,
    loadSampleBriefAndExtract,
    loadGoldenDemo,
    startSetup,
    runOptimization,
    runRefinement,
    publishRun,
    backToSetup,
  }
})
