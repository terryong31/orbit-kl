<script setup lang="ts">
import QRCode from 'qrcode'
import type { AlertBanner, SmartExitCard } from '~/types/orbit'

const route = useRoute()
const config = useRuntimeConfig()
const apiBase = config.public.apiBase
const runId = computed(() => String(route.params.runId || ''))

type Lang = 'en' | 'bm' | 'zh'
const lang = ref<Lang>('en')
const needsAccessibility = ref(false)
const selectedCorridor = ref<string | null>(null)
const isLoading = ref(true)
const isAssigning = ref(false)
const errorMsg = ref<string | null>(null)
const exitCard = ref<SmartExitCard | null>(null)
const voucherClaimed = ref(false)
const voucherQrSvg = ref('')

const contextData = ref<{
  run_id: string
  venue_name: string
  corridors: { id: string; weight: number; labels: Record<string, string> }[]
  active_alert: AlertBanner
} | null>(null)

const langs: { label: string; value: Lang }[] = [
  { label: 'BM', value: 'bm' },
  { label: 'EN', value: 'en' },
  { label: '中文', value: 'zh' },
]

const copy = {
  en: {
    where: 'Where are you heading?',
    tap: 'Pick your direction and we will send you to the quickest station',
    oku: 'I need a shorter walk',
    okuHint: 'OKU, wheelchair, stroller or elderly',
    goTo: 'Go to',
    leaveBy: 'Leave by',
    thenRide: (to: string, n: number) => `Then the event shuttle to ${to}, about ${n} min`,
    walk: 'walk',
    wait: 'queue',
    toBoard: 'to board',
    closest: 'Closest station',
    quicker: (n: number) => `About ${n} min quicker than the closest station`,
    route: 'How to get there',
    voucherFor: (brand: string, spot: string) => `${brand} at ${spot}`,
    voucherNote: 'Unlocks when you reach the station',
    claim: "I'm at the station, show my voucher",
    claimedSub: 'Show this at the counter',
    change: 'Change direction',
    loading: 'Loading your exit route',
    min: 'min',
  },
  bm: {
    where: 'Anda hendak ke mana?',
    tap: 'Pilih arah anda dan kami tunjukkan stesen paling cepat',
    oku: 'Saya perlu laluan lebih dekat',
    okuHint: 'OKU, kerusi roda, kereta sorong atau warga emas',
    goTo: 'Pergi ke',
    leaveBy: 'Keluar ikut',
    thenRide: (to: string, n: number) => `Kemudian bas pengantara ke ${to}, kira-kira ${n} min`,
    walk: 'jalan',
    wait: 'beratur',
    toBoard: 'untuk naik',
    closest: 'Stesen terdekat',
    quicker: (n: number) => `Kira-kira ${n} min lebih cepat daripada stesen terdekat`,
    route: 'Cara ke sana',
    voucherFor: (brand: string, spot: string) => `${brand} di ${spot}`,
    voucherNote: 'Dibuka apabila anda sampai di stesen',
    claim: 'Saya sudah sampai, tunjuk baucar',
    claimedSub: 'Tunjukkan di kaunter',
    change: 'Tukar arah',
    loading: 'Memuatkan laluan keluar anda',
    min: 'min',
  },
  zh: {
    where: '您要往哪个方向？',
    tap: '选择方向，我们为您推荐最快的车站',
    oku: '我需要较短的步行路线',
    okuHint: '残障人士、轮椅、婴儿车或年长者',
    goTo: '前往',
    leaveBy: '出口',
    thenRide: (to: string, n: number) => `然后乘坐接驳巴士前往 ${to}，约 ${n} 分钟`,
    walk: '步行',
    wait: '排队',
    toBoard: '即可上车',
    closest: '最近的车站',
    quicker: (n: number) => `比最近的车站约快 ${n} 分钟`,
    route: '怎么走',
    voucherFor: (brand: string, spot: string) => `${brand}，${spot}`,
    voucherNote: '到达车站后即可领取',
    claim: '我已到站，显示礼券',
    claimedSub: '请在柜台出示',
    change: '更换方向',
    loading: '正在加载您的离场路线',
    min: '分钟',
  },
}

const t = computed(() => copy[lang.value])
const activeAlert = computed(() => {
  const alert = exitCard.value?.active_alert || contextData.value?.active_alert
  // Once someone has their own route, a routine notice pointing elsewhere only confuses; keep real warnings
  if (exitCard.value && alert?.severity === 'info') return null
  return alert
})

function pick<T extends Record<string, any>>(obj: T, base: string): string {
  return obj[`${base}_${lang.value}`] || obj[`${base}_en`] || ''
}

/** Drop internal station codes like "(KB04_SHUTTLE)" from text written for attendees */
function clean(text?: string | null) {
  return (text || '').replace(/\s*\([A-Z][A-Z0-9_]{2,}\)/g, '').trim()
}

function shortGate(name: string) {
  return name.split('—')[0]?.trim() || name
}

async function loadContext() {
  isLoading.value = true
  errorMsg.value = null
  try {
    contextData.value = await $fetch(`${apiBase}/api/attendee/${runId.value}`)
  } catch (err: any) {
    errorMsg.value = err?.message || 'This exit pass could not be loaded'
  } finally {
    isLoading.value = false
  }
}

async function selectCorridor(corridorId: string) {
  selectedCorridor.value = corridorId
  isAssigning.value = true
  voucherClaimed.value = false
  voucherQrSvg.value = ''
  errorMsg.value = null
  try {
    exitCard.value = await $fetch<SmartExitCard>(`${apiBase}/api/attendee/${runId.value}/assign`, {
      method: 'POST',
      body: { destination_corridor: corridorId, needs_accessibility: needsAccessibility.value },
    })
  } catch (err: any) {
    errorMsg.value = err?.message || 'Could not find a route'
  } finally {
    isAssigning.value = false
  }
}

async function claimVoucher() {
  if (!exitCard.value?.voucher_reward) return
  voucherClaimed.value = true
  voucherQrSvg.value = await QRCode.toString(exitCard.value.voucher_reward.voucher_code, {
    type: 'svg',
    margin: 0,
    width: 160,
    color: { dark: '#18181b', light: '#ffffff' },
  })
}

watch(needsAccessibility, () => {
  if (selectedCorridor.value && exitCard.value) selectCorridor(selectedCorridor.value)
})

const routeSvg = computed(() => {
  const path = exitCard.value?.walking_path || []
  if (path.length < 2) return null
  const lngs = path.map((p) => p[0])
  const lats = path.map((p) => p[1])
  const minLng = Math.min(...lngs)
  const minLat = Math.min(...lats)
  const dx = Math.max(0.0005, Math.max(...lngs) - minLng)
  const dy = Math.max(0.0005, Math.max(...lats) - minLat)
  // Keep the real aspect ratio of the walk so the shape matches the street
  const scale = Math.min(280 / dx, 120 / dy)
  const offX = (320 - dx * scale) / 2
  const offY = (150 - dy * scale) / 2
  const pts = path.map(([lng, lat]) => [offX + (lng - minLng) * scale, 150 - offY - (lat - minLat) * scale] as const)
  return {
    points: pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
    start: pts[0]!,
    end: pts[pts.length - 1]!,
  }
})

const minutesSaved = computed(() => {
  const c = exitCard.value
  if (!c) return 0
  return Math.max(0, Math.round(c.default_comparison.total_mins - c.total_mins))
})

onMounted(loadContext)
</script>

<template>
  <div class="min-h-screen bg-zinc-50 text-zinc-900">
    <div class="mx-auto max-w-md px-4 pb-12 pt-4">
      <!-- Top bar -->
      <header class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <span class="size-2.5 rotate-45 bg-zinc-900" aria-hidden="true" />
          <span class="text-sm font-medium">OrbitKL</span>
        </div>
        <div class="flex rounded-lg border border-zinc-200 bg-white p-0.5" role="radiogroup" aria-label="Language">
          <button
            v-for="l in langs"
            :key="l.value"
            type="button"
            role="radio"
            :aria-checked="lang === l.value"
            class="min-w-10 rounded-md px-2 py-1 text-xs transition-colors duration-150"
            :class="lang === l.value ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'"
            @click="lang = l.value"
          >
            {{ l.label }}
          </button>
        </div>
      </header>

      <!-- Live notice from the organisers -->
      <div v-if="activeAlert" class="mt-4 flex gap-3 rounded-xl border border-zinc-200 bg-white p-4">
        <span
          class="mt-1.5 size-2 shrink-0 rounded-full"
          :class="activeAlert.severity === 'critical' ? 'bg-red-700' : activeAlert.severity === 'warning' ? 'bg-amber-600' : 'bg-teal-700'"
        />
        <div class="min-w-0">
          <div class="text-sm font-medium">{{ clean(pick(activeAlert, 'title')) }}</div>
          <p class="mt-1 text-sm leading-relaxed text-zinc-600">{{ clean(pick(activeAlert, 'message')) }}</p>
        </div>
      </div>

      <UAlert v-if="errorMsg" color="error" variant="subtle" :title="errorMsg" class="mt-4" />

      <div v-if="isLoading" class="py-16 text-center text-sm text-zinc-500">{{ t.loading }}</div>

      <template v-else-if="contextData">
        <!-- Step 1: pick a direction -->
        <section v-if="!exitCard" class="mt-8">
          <p class="text-sm text-zinc-500">{{ contextData.venue_name }}</p>
          <h1 class="mt-1 text-2xl font-medium">{{ t.where }}</h1>
          <p class="mt-2 text-sm text-zinc-600">{{ t.tap }}</p>

          <ul class="mt-6 divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200 bg-white">
            <li v-for="c in contextData.corridors" :key="c.id">
              <button
                type="button"
                class="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-60"
                :disabled="isAssigning"
                @click="selectCorridor(c.id)"
              >
                <span class="text-base">{{ c.labels[lang] || c.labels.en }}</span>
                <UIcon
                  :name="isAssigning && selectedCorridor === c.id ? 'i-lucide-loader-circle' : 'i-lucide-chevron-right'"
                  class="size-5 shrink-0 text-zinc-400"
                  :class="isAssigning && selectedCorridor === c.id ? 'animate-spin' : ''"
                />
              </button>
            </li>
          </ul>

          <label class="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white px-4 py-3">
            <span>
              <span class="block text-sm">{{ t.oku }}</span>
              <span class="block text-xs text-zinc-500">{{ t.okuHint }}</span>
            </span>
            <USwitch v-model="needsAccessibility" :aria-label="t.oku" />
          </label>
        </section>

        <!-- Step 2: the route -->
        <section v-else class="mt-8 space-y-4">
          <div class="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div class="p-5">
              <p class="text-sm text-zinc-500">{{ t.goTo }}</p>
              <h1 class="mt-1 text-2xl font-medium leading-tight">{{ clean(exitCard.recommended_node_name) }}</h1>
              <p class="mt-2 text-sm text-zinc-600">
                {{ t.leaveBy }} <span class="text-zinc-900">{{ shortGate(exitCard.recommended_gate) }}</span>
              </p>
              <p v-if="exitCard.ride_to_name && exitCard.ride_mins" class="mt-1 flex items-center gap-1.5 text-sm text-teal-800">
                <UIcon name="i-lucide-bus" class="size-4 shrink-0" />
                {{ t.thenRide(clean(exitCard.ride_to_name), exitCard.ride_mins) }}
              </p>

              <div class="mt-5 flex items-baseline gap-2">
                <span class="font-mono text-4xl tabular-nums">{{ Math.round(exitCard.total_mins) }}</span>
                <span class="text-sm text-zinc-600">{{ t.min }} {{ t.toBoard }}</span>
              </div>
              <p class="mt-1 font-mono text-xs tabular-nums text-zinc-500">
                {{ exitCard.walk_mins }} {{ t.min }} {{ t.walk }} + {{ Math.round(exitCard.wait_mins) }} {{ t.min }} {{ t.wait }}
              </p>
            </div>

            <div class="flex items-center justify-between gap-3 border-t border-zinc-100 bg-zinc-50 px-5 py-3 text-sm">
              <span class="min-w-0 text-zinc-600">
                {{ t.closest }}: <span class="text-zinc-900">{{ clean(exitCard.default_comparison.node_name) }}</span>
              </span>
              <span class="shrink-0 font-mono tabular-nums text-zinc-500 line-through decoration-zinc-400">
                {{ Math.round(exitCard.default_comparison.total_mins) }} {{ t.min }}
              </span>
            </div>
            <p v-if="minutesSaved >= 3" class="border-t border-zinc-100 px-5 py-3 text-sm text-teal-800">
              {{ t.quicker(minutesSaved) }}
            </p>
          </div>

          <!-- Walking route -->
          <div class="rounded-2xl border border-zinc-200 bg-white p-5">
            <h2 class="text-sm font-medium">{{ t.route }}</h2>
            <svg v-if="routeSvg" viewBox="0 0 320 150" class="mt-3 h-36 w-full" role="img" :aria-label="t.route">
              <polyline :points="routeSvg.points" fill="none" stroke="#e4e4e7" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" />
              <polyline :points="routeSvg.points" fill="none" stroke="#0f766e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
              <rect :x="routeSvg.start[0] - 6" :y="routeSvg.start[1] - 6" width="12" height="12" fill="#18181b" :transform="`rotate(45 ${routeSvg.start[0]} ${routeSvg.start[1]})`" />
              <circle :cx="routeSvg.end[0]" :cy="routeSvg.end[1]" r="7" fill="#ffffff" stroke="#0f766e" stroke-width="3" />
            </svg>
            <p class="mt-3 text-sm leading-relaxed text-zinc-700">
              {{ clean(exitCard.walking_instructions[lang] || exitCard.walking_instructions.en) }}
            </p>
          </div>

          <!-- Voucher ticket -->
          <div v-if="exitCard.voucher_reward" class="relative">
            <div class="flex overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
              <div class="flex w-24 shrink-0 flex-col items-center justify-center bg-zinc-900 px-2 py-5 text-white">
                <span class="text-xs text-zinc-400">RM</span>
                <span class="font-mono text-3xl tabular-nums">{{ exitCard.voucher_reward.amount_rm }}</span>
              </div>
              <div class="relative min-w-0 flex-1 border-l border-dashed border-zinc-300 p-4">
                <span class="absolute -left-2.5 -top-2.5 size-5 rounded-full border border-zinc-200 bg-zinc-50" aria-hidden="true" />
                <span class="absolute -bottom-2.5 -left-2.5 size-5 rounded-full border border-zinc-200 bg-zinc-50" aria-hidden="true" />
                <div class="text-sm font-medium">{{ exitCard.voucher_reward.brand }}</div>
                <p class="mt-0.5 text-xs leading-relaxed text-zinc-600">{{ clean(exitCard.voucher_reward.spot_name) }}</p>
                <p v-if="!voucherClaimed" class="mt-2 text-xs text-zinc-500">{{ t.voucherNote }}</p>
              </div>
            </div>

            <div v-if="voucherClaimed" class="mt-3 flex flex-col items-center rounded-2xl border border-zinc-200 bg-white p-5">
              <div class="size-40" v-html="voucherQrSvg" />
              <div class="mt-3 font-mono text-sm tabular-nums">{{ exitCard.voucher_reward.voucher_code }}</div>
              <p class="mt-1 text-xs text-zinc-500">{{ t.claimedSub }}</p>
            </div>
            <UButton v-else block size="lg" color="neutral" class="mt-3 min-h-12" :label="t.claim" @click="claimVoucher()" />
          </div>

          <label class="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white px-4 py-3">
            <span>
              <span class="block text-sm">{{ t.oku }}</span>
              <span class="block text-xs text-zinc-500">{{ t.okuHint }}</span>
            </span>
            <USwitch v-model="needsAccessibility" :aria-label="t.oku" />
          </label>

          <UButton block size="lg" color="neutral" variant="ghost" icon="i-lucide-arrow-left" :label="t.change" @click="exitCard = null" />
        </section>
      </template>
    </div>
  </div>
</template>
