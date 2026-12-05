<script setup lang="ts">
onMounted(() => {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('dark')
  }
  try {
    localStorage.removeItem('nuxt-color-mode')
  } catch {
    // ignore storage errors
  }
})
</script>

<template>
  <UApp>
    <NuxtPage />
  </UApp>
</template>
