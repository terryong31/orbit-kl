<script setup lang="ts">
import QRCode from 'qrcode'
import { useOrbitStore } from '~/stores/orbitStore'

const store = useOrbitStore()
const toast = useToast()
const qrSvg = ref('')
const isPublishing = ref(false)
const alertMode = ref<'normal' | 'shutter' | 'storm'>('normal')

const attendeeUrl = computed(() => {
  if (!store.currentRun) return ''
  if (import.meta.client) {
    return `${window.location.origin}/go/${store.currentRun.id}`
  }
  return `/go/${store.currentRun.id}`
})

async function renderQr() {
  if (!attendeeUrl.value) return
  qrSvg.value = await QRCode.toString(attendeeUrl.value, {
    type: 'svg',
    margin: 2,
    width: 200,
    color: { dark: '#0f172a', light: '#ffffff' },
  })
}

async function handlePublish(mode?: 'normal' | 'shutter' | 'storm') {
  if (!store.currentRun) return
  if (mode) alertMode.value = mode
  isPublishing.value = true
  try {
    const primary = store.currentRunVenue?.nodes?.[0]
    const alt = store.currentRunVenue?.nodes?.[2] || store.currentRunVenue?.nodes?.[1]
    let customAlert = undefined
    if (alertMode.value === 'shutter') {
      customAlert = {
        severity: 'critical' as const,
        title_en: `Service disruption at ${primary?.name || 'the nearest station'}`,
        title_bm: `Gangguan perkhidmatan di ${primary?.name || 'stesen terdekat'}`,
        title_zh: `${primary?.name || '最近车站'} 服务中断`,
        message_en: `Trains are not running from ${primary?.name || 'this station'}. Walk to ${alt?.name || 'the next station'} or the shuttle bays.`,
        message_bm: `Tren tidak bergerak dari ${primary?.name || 'stesen ini'}. Sila ke ${alt?.name || 'stesen berikutnya'} atau zon bas pengantara.`,
        message_zh: `${primary?.name || '本站'} 列车暂停服务，请步行前往 ${alt?.name || '下一个车站'} 或接驳巴士区。`,
      }
    } else if (alertMode.value === 'storm') {
      customAlert = {
        severity: 'warning' as const,
        title_en: 'Weather Alert: Heavy Rain — Use Covered Walkways',
        title_bm: 'Amaran Cuaca: Hujan Lebat — Guna Laluan Berbumbung',
        title_zh: '天气警报：暴雨来袭 — 请使用有盖行人天桥',
        message_en: 'Priority OKU/Family vans ready at Outer Zone. Walk carefully.',
        message_bm: 'Van khas OKU/Keluarga sedia di Zon Luar.',
        message_zh: '外围无障碍及家庭专车已就位，雨天请慢行。',
      }
    }
    await store.publishRun(customAlert)
    await renderQr()
  } finally {
    isPublishing.value = false
  }
}

function copyLink() {
  if (!attendeeUrl.value) return
  navigator.clipboard.writeText(attendeeUrl.value)
  toast.add({
    title: 'Attendee link copied',
    color: 'success',
    icon: 'i-lucide-check',
  })
}

watch(
  () => store.showQrModal,
  async (open) => {
    if (open && store.currentRun) {
      if (!store.currentRun.is_published) {
        await handlePublish('normal')
      } else {
        await renderQr()
      }
    }
  },
)
</script>

<template>
  <UModal v-model:open="store.showQrModal" title="Attendee Mobile Pass & Voucher QR">
    <template #body>
      <div v-if="store.currentRun" class="space-y-4">
        <div class="flex flex-col items-center rounded-xl border border-zinc-200 bg-zinc-50 p-5">
          <div class="rounded-lg border border-zinc-200 bg-white p-2.5 shadow-xs" v-html="qrSvg" />
          <p class="mt-3 text-center text-xs text-zinc-600">
            Attendees scan this QR at exit gates to see their fastest route &amp; unlock merchant vouchers.
          </p>
          <div class="mt-3 flex w-full items-center gap-2">
            <UInput :model-value="attendeeUrl" size="sm" readonly class="flex-1 font-mono text-xs" />
            <UButton size="sm" color="neutral" variant="outline" label="Copy" @click="copyLink" />
            <UButton
              size="sm"
              color="primary"
              :to="`/go/${store.currentRun.id}`"
              target="_blank"
              icon="i-lucide-external-link"
              label="Open"
            />
          </div>
        </div>

        <div class="rounded-xl border border-zinc-200 bg-white p-3.5">
          <p class="mb-2 text-xs font-medium text-zinc-700">
            Live Alert Banner on Attendee Phones (BM / EN / ZH)
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              size="xs"
              :color="alertMode === 'normal' ? 'primary' : 'neutral'"
              variant="soft"
              :loading="isPublishing"
              @click="handlePublish('normal')"
            >
              Normal Routing
            </UButton>
            <UButton
              size="xs"
              :color="alertMode === 'shutter' ? 'error' : 'neutral'"
              variant="soft"
              :loading="isPublishing"
              @click="handlePublish('shutter')"
            >
              Train fault alert
            </UButton>
            <UButton
              size="xs"
              :color="alertMode === 'storm' ? 'warning' : 'neutral'"
              variant="soft"
              :loading="isPublishing"
              @click="handlePublish('storm')"
            >
              Heavy Rain Alert
            </UButton>
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
