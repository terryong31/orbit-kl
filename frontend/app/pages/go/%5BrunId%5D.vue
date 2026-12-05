<script setup lang="ts">
import QRCode from 'qrcode'
import type { ToggleGroupItem } from '@nuxt/ui'
import type { AlertBanner, SmartExitCard } from '~/types/orbit'

const route = useRoute()
const config = useRuntimeConfig()
const apiBase = config.public.apiBase
const runId = computed(() => String(route.params.runId || ''))

const lang = ref<'en' | 'bm' | 'zh'>('en')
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

const langItems: ToggleGroupItem[] = [
  { label: 'BM', value: 'bm' },
  { label: 'EN', value: 'en' },
  { label: '中文', value: 'zh' },
]

const copy = {
  en: {
    subtitle: 'Smart Exit & Reward Pass',
    where: 'Where are you heading tonight?',
    tap: 'Pick your direction to get the fastest path and unlock a merchant voucher',
    oku: 'Need shorter walk / OKU / Stroller priority',
    avoid: 'Crowded Nearest Station (Avoid)',
    recommended: 'Suggested Path',
    walk: 'walk',
    wait: 'wait',
    save: 'Save ~',
    minsFaster: 'min',
    gate: 'Exit Gate',
    route: 'Walking Directions',
    claimBtn: 'I Reached the Station — Claim Voucher',
    claimedTitle: 'Voucher Unlocked!',
    claimedSub: 'Show this QR code at the counter before boarding',
    switch: 'Change Destination',
  },
  bm: {
    subtitle: 'Pas Keluar & Ganjaran Pintar',
    where: 'Ke manakah arah tujuan anda malam ini?',
    tap: 'Pilih arah untuk laluan terpantas dan tebus baucar rakan niaga',
    oku: 'Perlu laluan dekat / OKU / Kereta Sorong',
    avoid: 'Stesen Terdekat Sesak (Elak)',
    recommended: 'Laluan Disyorkan',
    walk: 'jalan',
    wait: 'tunggu',
    save: 'Jimat ~',
    minsFaster: 'min',
    gate: 'Pintu Keluar',
    route: 'Panduan Berjalan',
    claimBtn: 'Saya Sudah Sampai — Tebus Baucar',
    claimedTitle: 'Baucar Dibuka!',
    claimedSub: 'Tunjukkan kod QR ini di kaunter sebelum menaiki tren',
    switch: 'Tukar Destinasi',
  },
  zh: {
    subtitle: '智能离场与商家礼券通行证',
    where: '您今晚前往哪个方向？',
    tap: '选择您的目的地以获取最快路线并解锁商家饮品礼券',
    oku: '需要较短步行 / 乐龄人士 / 婴儿车通道',
    avoid: '最近站点严重拥堵（建议避开）',
    recommended: '为您推荐路线',
    walk: '步行',
    wait: '等候',
    save: '约省 ',
    minsFaster: '分钟',
    gate: '建议出口',
    route: '步行指引',
    claimBtn: '我已到达该站点 — 立即领取礼券',
    claimedTitle: '礼券已解锁！',
    claimedSub: '上车前向柜台出示此二维码即可兑换',
    switch: '更换目的地',
  },
}

const t = computed(() => copy[lang.value])
const activeAlert = computed(() => exitCard.value?.active_alert || contextData.value?.active_alert)

async function loadContext() {
  isLoading.value = true
  errorMsg.value = null
  try {
    contextData.value = await $fetch(`${apiBase}/api/attendee/${runId.value}`)
  } catch (err: any) {
    errorMsg.value = err?.message || 'Unable to load event dispersal plan.'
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
      body: {
        destination_corridor: corridorId,
        needs_accessibility: needsAccessibility.value,
      },
    })
  } catch (err: any) {
    errorMsg.value = err?.message || 'Could not assign exit route.'
  } finally {
    isAssigning.value = false
  }
}

async function claimVoucher() {
  if (!exitCard.value?.voucher_reward) return
  voucherClaimed.value = true
  voucherQrSvg.value = await QRCode.toString(exitCard.value.voucher_reward.voucher_code, {
    type: 'svg',
    margin: 1,
    width: 150,
    color: { dark: '#0f172a', light: '#ffffff' },
  })
}

watch(needsAccessibility, () => {
  if (selectedCorridor.value) {
    selectCorridor(selectedCorridor.value)
  }
})

const svgPolylinePoints = computed(() => {
  const path = exitCard.value?.walking_path || []
  if (path.length < 2) return ''
  const lngs = path.map((p) => p[0])
  const lats = path.map((p) => p[1])
  const minLng = Math.min(...lngs)
  const maxLng = Math.max(...lngs)
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const dx = Math.max(0.0005, maxLng - minLng)
  const dy = Math.max(0.0005, maxLat - minLat)

  return path
    .map(([lng, lat]) => {
      const x = 18 + ((lng - minLng) / dx) * 264
      const y = 92 - ((lat - minLat) / dy) * 74
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
})

onMounted(loadContext)
</script>

<template>
  <div class="min-h-screen bg-slate-50 px-4 py-6 text-slate-900">
    <div class="mx-auto max-w-md space-y-4">
      <!-- Top Bar -->
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2.5">
          <div class="flex size-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <UIcon name="i-lucide-orbit" class="size-4" />
          </div>
          <div>
            <div class="text-sm font-bold text-slate-900">OrbitKL Go</div>
            <div class="text-[11px] text-slate-500">{{ t.subtitle }}</div>
          </div>
        </div>

        <UToggleGroup
          :model-value="lang"
          :items="langItems"
          attached
          size="xs"
          variant="outline"
          active-color="primary"
          active-variant="soft"
          @update:model-value="(v) => { if (v) lang = v as any }"
        />
      </div>

      <!-- Live Alert Banner -->
      <UAlert
        v-if="activeAlert"
        :color="activeAlert.severity === 'critical' ? 'error' : activeAlert.severity === 'warning' ? 'warning' : 'primary'"
        variant="subtle"
        icon="i-lucide-megaphone"
        :title="lang === 'bm' ? activeAlert.title_bm : lang === 'zh' ? activeAlert.title_zh : activeAlert.title_en"
        :description="lang === 'bm' ? activeAlert.message_bm : lang === 'zh' ? activeAlert.message_zh : activeAlert.message_en"
      />

      <UAlert v-if="errorMsg" color="error" variant="subtle" :title="errorMsg" />

      <div v-if="isLoading" class="py-12 text-center text-xs text-slate-500">
        Loading your exit pass...
      </div>

      <template v-else-if="contextData">
        <UCard class="bg-white shadow-xs ring-1 ring-slate-200" :ui="{ body: 'p-3.5' }">
          <div class="flex items-center justify-between">
            <span class="text-xs font-medium text-slate-700">{{ t.oku }}</span>
            <USwitch v-model="needsAccessibility" />
          </div>
        </UCard>

        <!-- Step A: Choose Direction -->
        <UCard v-if="!exitCard" class="bg-white shadow-sm ring-1 ring-slate-200">
          <template #header>
            <div>
              <p class="text-xs font-semibold text-emerald-700">{{ contextData.venue_name }}</p>
              <h2 class="mt-0.5 text-lg font-bold text-slate-900">{{ t.where }}</h2>
              <p class="text-xs text-slate-500">{{ t.tap }}</p>
            </div>
          </template>

          <div class="space-y-2.5">
            <UButton
              v-for="c in contextData.corridors"
              :key="c.id"
              block
              size="lg"
              color="neutral"
              variant="outline"
              trailing-icon="i-lucide-chevron-right"
              class="justify-between bg-white"
              :loading="isAssigning && selectedCorridor === c.id"
              @click="selectCorridor(c.id)"
            >
              {{ c.labels[lang] || c.labels.en }}
            </UButton>
          </div>
        </UCard>

        <!-- Step B: Suggested Path + Merchant Voucher Reward -->
        <div v-else class="space-y-4">
          <UCard class="bg-white shadow-sm ring-1 ring-slate-200" :ui="{ body: 'p-4 space-y-3' }">
            <!-- Overloaded Nearest Station -->
            <div class="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/80 p-3">
              <div>
                <UBadge color="error" variant="subtle" size="xs">{{ t.avoid }}</UBadge>
                <div class="mt-1 text-sm font-semibold text-slate-900">
                  {{ exitCard.default_comparison.node_name }} ({{ exitCard.default_comparison.node_code }})
                </div>
                <div class="mt-0.5 font-mono text-xs text-slate-600 tabular-nums">
                  {{ exitCard.default_comparison.walk_mins }}m {{ t.walk }} + {{ exitCard.default_comparison.wait_mins }}m {{ t.wait }}
                </div>
              </div>
              <span class="font-mono text-base font-bold text-rose-600 tabular-nums">
                {{ Math.round(exitCard.default_comparison.total_mins) }}m
              </span>
            </div>

            <!-- Recommended Path -->
            <div class="rounded-xl border-2 border-emerald-500 bg-emerald-50/70 p-4">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <UBadge color="primary" variant="solid" size="xs">{{ t.recommended }}</UBadge>
                  <h3 class="mt-1.5 text-base font-bold text-slate-900">
                    {{ exitCard.recommended_node_name }} ({{ exitCard.recommended_node_code }})
                  </h3>
                  <p class="mt-0.5 font-mono text-xs text-slate-700 tabular-nums">
                    {{ exitCard.walk_mins }}m {{ t.walk }} + {{ exitCard.wait_mins }}m {{ t.wait }}
                  </p>
                </div>
                <div class="text-right">
                  <UBadge color="success" variant="solid" size="md" class="font-mono tabular-nums">
                    {{ t.save }}{{ exitCard.time_saved_mins }}{{ t.minsFaster }}
                  </UBadge>
                  <div class="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                    Total {{ Math.round(exitCard.total_mins) }}m
                  </div>
                </div>
              </div>

              <!-- Merchant Voucher Perk Banner -->
              <div
                v-if="exitCard.voucher_reward"
                class="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <UIcon name="i-lucide-coffee" class="size-4 text-amber-600 shrink-0" />
                    <span class="text-xs font-bold text-amber-950">
                      RM {{ exitCard.voucher_reward.amount_rm }} {{ exitCard.voucher_reward.brand }} Voucher
                    </span>
                  </div>
                  <UBadge color="warning" variant="solid" size="xs">Reward</UBadge>
                </div>
                <p class="mt-1 text-xs text-amber-900">
                  {{
                    lang === 'bm'
                      ? exitCard.voucher_reward.headline_bm
                      : lang === 'zh'
                        ? exitCard.voucher_reward.headline_zh
                        : exitCard.voucher_reward.headline_en
                  }}
                </p>
              </div>
            </div>
          </UCard>

          <!-- Walking Path & Interactive Voucher Claim -->
          <UCard class="bg-white shadow-sm ring-1 ring-slate-200">
            <template #header>
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-slate-500">{{ t.gate }}</span>
                <UBadge color="primary" variant="subtle">{{ exitCard.recommended_gate }}</UBadge>
              </div>
            </template>

            <div class="space-y-3">
              <svg v-if="svgPolylinePoints" viewBox="0 0 300 110" class="h-28 w-full rounded-lg border border-slate-200 bg-slate-50">
                <polyline
                  :points="svgPolylinePoints"
                  fill="none"
                  stroke="#059669"
                  stroke-width="3.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-dasharray="6 4"
                />
                <circle
                  :cx="svgPolylinePoints.split(' ')[0]?.split(',')[0]"
                  :cy="svgPolylinePoints.split(' ')[0]?.split(',')[1]"
                  r="5"
                  fill="#0284c7"
                />
                <circle
                  :cx="svgPolylinePoints.split(' ').slice(-1)[0]?.split(',')[0]"
                  :cy="svgPolylinePoints.split(' ').slice(-1)[0]?.split(',')[1]"
                  r="6"
                  fill="#059669"
                />
              </svg>

              <p class="text-xs leading-relaxed text-slate-600">
                {{ exitCard.walking_instructions[lang] || exitCard.walking_instructions.en }}
              </p>

              <!-- Interactive Claim Voucher Card -->
              <template v-if="exitCard.voucher_reward">
                <UButton
                  v-if="!voucherClaimed"
                  block
                  size="lg"
                  color="warning"
                  icon="i-lucide-ticket-percent"
                  :label="t.claimBtn"
                  @click="claimVoucher()"
                />

                <div
                  v-else
                  class="flex flex-col items-center rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/70 p-4 text-center"
                >
                  <UBadge color="warning" variant="solid" size="sm">{{ t.claimedTitle }}</UBadge>
                  <div class="mt-2 text-base font-bold text-slate-900">
                    RM {{ exitCard.voucher_reward.amount_rm }} OFF · {{ exitCard.voucher_reward.brand }}
                  </div>
                  <div class="text-xs text-slate-600">{{ exitCard.voucher_reward.spot_name }}</div>
                  <div class="my-3 rounded-lg border border-slate-200 bg-white p-2" v-html="voucherQrSvg" />
                  <div class="rounded bg-white px-3 py-1 font-mono text-xs font-bold tracking-wider text-slate-900 ring-1 ring-slate-200">
                    {{ exitCard.voucher_reward.voucher_code }}
                  </div>
                  <p class="mt-1.5 text-[11px] text-slate-500">{{ t.claimedSub }}</p>
                </div>
              </template>

              <UButton block color="neutral" variant="outline" :label="t.switch" @click="exitCard = null" />
            </div>
          </UCard>
        </div>
      </template>
    </div>
  </div>
</template>
