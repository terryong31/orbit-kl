<script setup lang="ts">
// Gate exits and nearby stations now live on one screen
const route = useRoute()
navigateTo({ path: '/nearby', query: route.query }, { replace: true })
</script>

<template>
  <div />
</template>
