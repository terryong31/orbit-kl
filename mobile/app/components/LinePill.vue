<script setup lang="ts">
import type { LineCode } from '~~/shared/types'

// The signature detail: station codes set like the badges on Rapid KL signs
const props = defineProps<{ line: LineCode; code?: string; size?: 'sm' | 'md' }>()
const meta = computed(() => LINES[props.line])
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-[4px] font-medium leading-none tabular-nums"
    :class="size === 'md' ? 'h-6 min-w-10 px-1.5 text-xs' : 'h-5 min-w-8 px-1 text-[11px]'"
    :style="{ backgroundColor: meta.bg, color: meta.fg }"
    :title="meta.name"
  >{{ code || line }}</span>
</template>
