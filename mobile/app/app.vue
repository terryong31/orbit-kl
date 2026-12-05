<script setup lang="ts">
// On a desktop browser, show the app inside a phone frame. Inside the frame (and on phones) it renders as normal.
// The app is client-only (ssr: false), so this can be decided before the first render.
const embedded = window.self !== window.top
const desktop = window.matchMedia('(min-width: 768px) and (pointer: fine)')
const framed = !embedded && desktop.matches && new URLSearchParams(location.search).get('frame') !== '0'

if (embedded) {
  // Tell the frame which page is showing, so the desktop address bar follows along
  useRouter().afterEach((to) => window.parent.postMessage({ type: 'orbitkl:path', path: to.fullPath }, location.origin))
} else {
  // Switching between phone and desktop sizes reloads into the right mode
  desktop.addEventListener('change', () => location.reload())
}
</script>

<template>
  <UApp :toaster="{ position: 'top-center', duration: 3000 }">
    <PhoneFrame v-if="framed" />
    <NuxtPage v-else />
  </UApp>
</template>
