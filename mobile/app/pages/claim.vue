<script setup lang="ts">
const toast = useToast()
const { journey, load, claim, forget } = useJourney()
onMounted(async () => {
  const j = await load()
  if (!j) navigateTo('/', { replace: true })
  else if (j.status === 'active') navigateTo('/journey', { replace: true })
})

const option = computed(() => journey.value?.option)
const email = ref('')
const sending = ref(false)
async function copy(text: string) {
  await navigator.clipboard?.writeText(text).catch(() => {})
  toast.add({ title: 'Code copied', icon: 'i-lucide-check', color: 'success' })
}

async function send() {
  sending.value = true
  try {
    await claim(email.value)
  } catch (e) {
    toast.add({ title: errorText(e), color: 'error' })
  } finally {
    sending.value = false
  }
}

function done() {
  forget()
  navigateTo('/')
}
</script>

<template>
  <div v-if="journey && option" class="min-h-dvh pb-12">
    <ScreenHeader :title="journey.status === 'claimed' ? 'Voucher sent' : 'Route done'" />

    <main class="mx-auto max-w-md px-4 pt-2">
      <p class="text-[15px] leading-relaxed text-toned">
        <template v-if="journey.status === 'claimed'">It’s in your inbox at {{ journey.email }}. The code is below too.</template>
        <template v-else>
          You walked the whole route to {{ option.station.name }}. Thanks for keeping Bukit Jalil moving.
        </template>
      </p>

      <!-- The voucher, styled like one in the Touch 'n Go eWallet app -->
      <div class="mt-6 overflow-hidden rounded-2xl bg-white shadow-lg shadow-zinc-900/10 ring-1 ring-zinc-900/5">
        <div class="relative overflow-hidden px-5 pb-6 pt-5 text-white" style="background: linear-gradient(160deg, #0a5fd8 0%, #0047b3 100%)">
          <!-- Card texture: two soft rings, like the eWallet's cards -->
          <span class="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full border-[28px] border-white/[0.07]" />
          <span class="pointer-events-none absolute -bottom-24 right-10 size-40 rounded-full border-[20px] border-white/[0.05]" />

          <div class="relative flex items-center justify-between">
            <span class="text-sm font-medium">Touch ’n Go eWallet</span>
            <span class="rounded-full bg-[#ffd400] px-2.5 py-1 text-xs font-medium text-[#0a2a66]">Voucher</span>
          </div>
          <div class="relative mt-6 flex items-baseline gap-1.5">
            <span class="text-xl font-medium text-[#ffd400]">RM</span>
            <span class="text-6xl font-semibold leading-none tabular-nums tracking-tight">{{ (option.voucher?.value || 'RM5').replace('RM', '') }}</span>
          </div>
          <div class="relative mt-5 flex items-center gap-1.5 text-sm text-white/85">
            <span>Gate {{ option.gate }}</span>
            <UIcon name="i-lucide-arrow-right" class="size-3.5" />
            <span>{{ option.station.name }}</span>
            <span class="ml-auto text-xs text-white/70">{{ new Date(journey.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) }}</span>
          </div>
        </div>

        <div class="px-5 py-4 text-zinc-900">
          <div v-if="journey.voucherCode" class="flex items-center justify-between gap-3">
            <div>
              <div class="text-xs text-zinc-500">Voucher code</div>
              <div class="mt-0.5 select-all text-lg tracking-wider tabular-nums">{{ journey.voucherCode }}</div>
            </div>
            <UButton color="neutral" variant="soft" size="md" icon="i-lucide-copy" label="Copy" class="rounded-full" @click="copy(journey.voucherCode!)" />
          </div>
          <div v-else class="flex items-center gap-2 text-sm text-zinc-600">
            <UIcon name="i-lucide-mail" class="size-4 text-zinc-400" />
            Add your email below to get the code
          </div>
          <div class="mt-3 flex items-center gap-1.5 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
            <UIcon name="i-lucide-circle-check" class="size-3.5 text-emerald-600" />
            {{ option.checkpoints.length }} checkpoints scanned<template v-if="journey.scans.length">, {{ journey.scans[0]?.clock }} to {{ journey.scans[journey.scans.length - 1]?.clock }}</template>
          </div>
        </div>
      </div>

      <UForm v-if="journey.status !== 'claimed'" :state="{ email }" class="mt-8" @submit="send">
        <UFormField label="Where should we send it?" name="email" :ui="{ label: 'text-sm text-toned' }">
          <UInput
            v-model="email"
            type="email"
            inputmode="email"
            autocomplete="email"
            placeholder="you@example.com"
            size="xl"
            class="w-full"
            :ui="{ base: 'h-13 rounded-xl' }"
          />
        </UFormField>
        <p class="mt-3 text-xs leading-relaxed text-dimmed">
          We only use this email to send tonight’s voucher, under the Personal Data Protection Act 2010. One voucher per email per event.
        </p>
        <UButton type="submit" block size="xl" color="primary" label="Send my voucher" :loading="sending" :disabled="!email" class="mt-5 h-13 rounded-xl text-base" />
      </UForm>

      <UButton v-else block size="xl" color="neutral" variant="soft" label="Done" class="mt-8 h-13 rounded-xl" @click="done" />
    </main>
  </div>
</template>
