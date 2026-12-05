<script setup lang="ts">
// Desktop preview: the app runs inside a phone-sized screen. The screen is an iframe of the app
// itself, so fixed bars, sheets and dialogs stay inside the phone like they would on a real one.
// The app always lays out on an iPhone-sized screen (390 × 844, about 9:19.5), then the whole screen is scaled to fit the window.
const route = useRoute()
const src = ref(route.fullPath)

const SCREEN_W = 390
const SCREEN_H = 844
const scale = ref(1)
function fit() {
  scale.value = Math.min((window.innerHeight - 88) / SCREEN_H, (window.innerWidth - 64) / SCREEN_W, 1.2)
}

// Keep the address bar in step with the page shown on the phone
function onMessage(e: MessageEvent) {
  if (e.origin !== location.origin || e.data?.type !== 'orbitkl:path') return
  history.replaceState(history.state, '', e.data.path)
}
onMounted(() => {
  fit()
  window.addEventListener('resize', fit)
  window.addEventListener('message', onMessage)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', fit)
  window.removeEventListener('message', onMessage)
})
</script>

<template>
  <div class="flex h-dvh items-center justify-center bg-zinc-100 p-8">
    <div class="shrink-0 rounded-[56px] bg-zinc-900 p-3 shadow-2xl shadow-zinc-900/25 ring-1 ring-black/10">
      <div
        class="relative overflow-hidden rounded-[44px] bg-white"
        :style="{ width: `${SCREEN_W * scale}px`, height: `${SCREEN_H * scale}px` }"
      >
        <iframe
          :src="src"
          title="OrbitKL on a phone"
          class="absolute left-0 top-0 origin-top-left border-0"
          :style="{ width: `${SCREEN_W}px`, height: `${SCREEN_H}px`, transform: `scale(${scale})` }"
          allow="camera; geolocation; clipboard-write"
        />
      </div>
    </div>
  </div>
</template>
