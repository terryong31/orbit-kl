<script setup lang="ts">
defineProps<{ title?: string; back?: boolean | string }>()
const router = useRouter()
</script>

<template>
  <header class="pt-safe sticky top-0 z-20 bg-default/90 backdrop-blur supports-[backdrop-filter]:bg-default/75">
    <div class="flex h-12 items-center gap-2 px-2">
      <UButton
        v-if="back"
        icon="i-lucide-chevron-left"
        color="neutral"
        variant="ghost"
        size="lg"
        aria-label="Back"
        class="size-11 justify-center"
        @click="typeof back === 'string' ? navigateTo(back) : router.back()"
      />
      <div v-else-if="!title" class="pl-3 text-[15px] font-medium tracking-tight">OrbitKL</div>
      <div class="min-w-0 flex-1 truncate text-[15px] font-medium" :class="{ 'pl-3': !back }">{{ title }}</div>
    </div>
  </header>
</template>
