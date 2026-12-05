<script setup lang="ts">
// For organisers and demos: print the checkpoint codes and move the night clock
const { data, refresh } = await useFetch<any>('/api/dev/checkpoints')
const minute = ref(6)
watchEffect(() => data.value && (minute.value = data.value.minute))
const printPage = () => window.print()
async function setClock(m: number, speed = 1) {
  await $fetch('/api/dev/clock', { method: 'POST', body: { minute: m, speed } })
  refresh()
}
</script>

<template>
  <div class="min-h-dvh bg-white text-zinc-900 print:bg-white">
    <main class="mx-auto max-w-3xl px-6 py-8">
      <div class="print:hidden">
        <h1 class="text-xl font-medium">Checkpoints and demo clock</h1>
        <p class="mt-1 text-sm text-zinc-500">Night clock: <span class="">{{ data?.clock }}</span> ({{ data?.minute }} min after the show)</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <UButton v-for="m in [-10, 0, 6, 15, 30, 45, 70]" :key="m" color="neutral" variant="outline" :label="m < 0 ? `${-m} min before end` : `+${m} min`" @click="setClock(m)" />
          <UButton color="neutral" variant="outline" label="Fast (5×)" @click="setClock(data?.minute ?? 0, 5)" />
          <UButton color="neutral" variant="outline" label="Print" icon="i-lucide-printer" @click="printPage" />
        </div>
      </div>

      <div class="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3">
        <figure v-for="c in data?.checkpoints" :key="c.id" class="break-inside-avoid rounded-xl border border-zinc-200 p-4 text-center">
          <img :src="c.qr" :alt="`QR for ${c.label}`" class="mx-auto w-full max-w-48">
          <figcaption class="mt-3">
            <div class="text-sm font-medium">{{ c.label }}</div>
            <div class="text-xs text-zinc-500">{{ c.place }}</div>
            <div class="mt-2 text-lg tracking-widest">{{ c.short }}</div>
          </figcaption>
        </figure>
      </div>
    </main>
  </div>
</template>
