<script setup lang="ts">
import { useOrbitStore } from '~/stores/orbitStore'

const store = useOrbitStore()
const route = useRoute()
const router = useRouter()

// Real past events, checked against data.gov.my ridership for the night (backend/app/db/real_events.py)
const DEMOS: Record<string, { runId: string; title: string }> = {
  'coldplay-kl-2023': { runId: 'cccccccc-cccc-4ccc-8ccc-333333333333', title: 'Coldplay at Bukit Jalil, 22 Nov 2023' },
  'blackpink-kl-2023': { runId: 'dddddddd-dddd-4ddd-8ddd-444444444444', title: 'Blackpink at Bukit Jalil, 4 Mar 2023' },
}

async function syncRouteDemo() {
  const demo = typeof route.query.demo === 'string' ? route.query.demo : ''
  if (demo && DEMOS[demo]) {
    await store.loadGoldenDemo(DEMOS[demo].runId, DEMOS[demo].title)
  } else if (store.step !== 'results' && store.step !== 'simulating') {
    store.startSetup()
  }
}

function handleNewEvent() {
  store.backToSetup()
  if (route.query.demo) router.replace('/get-started')
}

onMounted(async () => {
  await store.loadInitialData()
  await syncRouteDemo()
})

watch(() => route.query.demo, syncRouteDemo)
</script>

<template>
  <div class="min-h-screen bg-zinc-50 text-zinc-900">
    <main class="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <UAlert
        v-if="store.errorMessage"
        color="error"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="store.errorMessage"
        class="mb-6"
      />

      <div v-if="store.step === 'setup'" class="mx-auto max-w-5xl">
        <IntakeForm />
      </div>

      <PlanBuilding v-else-if="store.step === 'simulating'" />

      <StrategyView
        v-else-if="store.step === 'results' && store.currentRun"
        @new-event="handleNewEvent()"
      />
    </main>

    <RefinePromptBar />
    <QrPublishModal />
  </div>
</template>
