<script setup lang="ts">
// Reached when someone scans a checkpoint with the phone's own camera instead of in the app
const route = useRoute()
const { load, scan } = useJourney()
const state = ref<'checking' | 'no-route' | 'error'>('checking')
const message = ref('')

onMounted(async () => {
  const j = await load()
  if (!j || j.status !== 'active' || !j.locked) {
    state.value = 'no-route'
    return
  }
  try {
    const res = await scan(String(route.query.c || ''))
    navigateTo(res.journey.status === 'complete' ? '/claim' : '/journey', { replace: true })
  } catch (e) {
    message.value = errorText(e)
    state.value = 'error'
  }
})
</script>

<template>
  <div class="min-h-dvh">
    <ScreenHeader title="Checkpoint" />
    <main class="mx-auto max-w-md px-4 pt-8">
      <p v-if="state === 'checking'" class="text-muted">Checking in…</p>
      <template v-else-if="state === 'no-route'">
        <h1 class="text-xl font-medium">Open this where you started your route</h1>
        <p class="mt-2 text-[15px] leading-relaxed text-muted">
          This browser doesn’t have a route. If you started one, go back to that page and use its Scan button. Otherwise, plan your way home first.
        </p>
        <UButton to="/" block size="xl" color="neutral" label="Plan my way home" class="mt-6 h-13 rounded-xl" />
      </template>
      <template v-else>
        <h1 class="text-xl font-medium">That didn’t check in</h1>
        <p class="mt-2 text-[15px] text-muted">{{ message }}</p>
        <UButton to="/journey" block size="xl" color="neutral" label="Back to my route" class="mt-6 h-13 rounded-xl" />
      </template>
    </main>
  </div>
</template>
