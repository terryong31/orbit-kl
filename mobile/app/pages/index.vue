<script setup lang="ts">
import type { Destination } from '~~/shared/types'

const { journey, load } = useJourney()
const { data } = await useFetch<{ destinations: Destination[]; popular: string[] }>('/api/destinations')
const { data: board } = await useFetch<{ clock: string; event: { venue: string; showEnds: string } }>('/api/board')

onMounted(load)

const searching = ref(false)
const popular = computed(() =>
  (data.value?.popular || []).map((id) => data.value!.destinations.find((d) => d.id === id)).filter(Boolean) as Destination[],
)

const groups = computed(() => [
  {
    id: 'stations',
    label: 'Stations',
    items: (data.value?.destinations || []).map((d) => ({ label: d.name, id: d.id, lines: d.lines })),
  },
])

function pick(id: string) {
  searching.value = false
  navigateTo({ path: '/nearby', query: { dest: id } })
}

const inProgress = computed(() => journey.value && journey.value.status !== 'released' && journey.value.status !== 'claimed')
</script>

<template>
  <div class="min-h-dvh">
    <ScreenHeader />

    <main class="mx-auto max-w-md px-4 pb-12 pt-6">
      <NuxtLink
        v-if="inProgress"
        to="/journey"
        class="mb-6 flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 transition-colors duration-150 active:bg-primary/10"
      >
        <span class="flex-1 text-sm">
          <span class="block font-medium">Your route to {{ journey!.dest.name }}</span>
          <span class="text-muted">{{ journey!.status === 'complete' ? 'All checkpoints done, claim your voucher' : 'In progress, tap to continue' }}</span>
        </span>
        <UIcon name="i-lucide-chevron-right" class="size-5 text-dimmed" />
      </NuxtLink>

      <p class="text-sm text-muted">
        {{ board?.event.venue }} · show ends {{ board?.event.showEnds }}
      </p>
      <h1 class="mt-2 text-[28px] font-medium leading-tight tracking-tight">Where are you heading after the show?</h1>

      <button
        type="button"
        class="mt-6 flex h-14 w-full items-center gap-3 rounded-xl border border-default bg-muted px-4 text-left text-base text-muted transition-colors duration-150 active:bg-accented"
        @click="searching = true"
      >
        <UIcon name="i-lucide-search" class="size-5 text-dimmed" />
        Search any station
      </button>

      <section class="mt-8">
        <h2 class="text-sm text-muted">Where most people are going tonight</h2>
        <ul class="mt-2 divide-y divide-default overflow-hidden rounded-xl border border-default bg-muted">
          <li v-for="d in popular" :key="d.id">
            <button
              type="button"
              class="flex h-14 w-full items-center gap-3 px-4 text-left transition-colors duration-150 active:bg-elevated"
              @click="pick(d.id)"
            >
              <span class="flex-1 text-[15px]">{{ d.name }}</span>
              <span class="flex gap-1">
                <LinePill v-for="l in d.lines" :key="l" :line="l" />
              </span>
              <UIcon name="i-lucide-chevron-right" class="size-4 text-dimmed" />
            </button>
          </li>
        </ul>
      </section>

      <p class="mt-8 text-xs leading-relaxed text-dimmed">
        Queues and waits are estimates from the event plan, updated as people scan checkpoints along the routes.
      </p>
    </main>

    <UModal v-model:open="searching" fullscreen :ui="{ content: 'bg-default' }">
      <template #content>
        <div class="pt-safe flex h-full flex-col">
          <UCommandPalette
            :groups="groups"
            placeholder="Station name"
            close
            :fuse="{ resultLimit: 40, fuseOptions: { threshold: 0.3 } }"
            :ui="{ root: 'h-full', input: '[&_input]:h-14', item: 'py-3' }"
            @update:open="searching = $event"
            @update:model-value="(item: any) => item && pick(item.id)"
          >
            <template #item-trailing="{ item }">
              <span class="flex gap-1">
                <LinePill v-for="l in (item as any).lines" :key="l" :line="l" />
              </span>
            </template>
          </UCommandPalette>
        </div>
      </template>
    </UModal>
  </div>
</template>
