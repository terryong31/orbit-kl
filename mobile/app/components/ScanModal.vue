<script setup lang="ts">
// Scans checkpoint QR codes inside the page, so the scan stays in the browser that holds the route
const open = defineModel<boolean>('open', { default: false })
import QRCode from 'qrcode'

interface DemoTarget {
  code: string
  short: string
  label: string
  place: string
  link: string
}
const props = defineProps<{ expecting?: string; demo?: boolean; demoTarget?: DemoTarget | null }>()
const emit = defineEmits<{ code: [code: string] }>()

// Demo: a pretend camera pointed at the checkpoint's printed sign, which reads the QR after a moment
const demoQr = ref('')
const demoPhase = ref<'aiming' | 'reading' | 'done'>('aiming')
let demoTimers: ReturnType<typeof setTimeout>[] = []
const useRealCamera = ref(false)
const isDemoCamera = computed(() => !!props.demo && !!props.demoTarget && !useRealCamera.value)

async function startDemoCamera() {
  demoTimers.forEach(clearTimeout)
  demoPhase.value = 'aiming'
  demoQr.value = await QRCode.toDataURL(props.demoTarget!.link, { margin: 1, width: 320, color: { dark: '#09090b', light: '#ffffff' } })
  demoTimers = [
    setTimeout(() => (demoPhase.value = 'reading'), 900),
    setTimeout(() => {
      demoPhase.value = 'done'
      navigator.vibrate?.(40)
      emit('code', props.demoTarget!.code)
    }, 1900),
  ]
}

const video = ref<HTMLVideoElement>()
const supported = ref(true)
const cameraError = ref('')
const typing = ref(false)
const typed = ref<string[]>([])
let stream: MediaStream | null = null
let loop: ReturnType<typeof setTimeout> | undefined

// Reads one camera frame: the browser's own QR reader where there is one (Android Chrome),
// otherwise jsQR on a scaled-down copy of the frame (iPhone Safari and Chrome, Firefox)
type Decoder = (v: HTMLVideoElement) => Promise<string | null>
let decode: Decoder | null = null
const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null

async function makeDecoder(): Promise<Decoder> {
  if ('BarcodeDetector' in window) {
    try {
      const formats: string[] = await (window as any).BarcodeDetector.getSupportedFormats?.()
      if (!formats || formats.includes('qr_code')) {
        const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] })
        return async (v) => (await detector.detect(v))?.[0]?.rawValue || null
      }
    } catch {}
  }
  const { default: jsQR } = await import('~/vendor/jsqr.js')
  const ctx = canvas!.getContext('2d', { willReadFrequently: true })!
  return async (v) => {
    if (!v.videoWidth) return null
    const scale = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight))
    const w = Math.round(v.videoWidth * scale)
    const h = Math.round(v.videoHeight * scale)
    canvas!.width = w
    canvas!.height = h
    ctx.drawImage(v, 0, 0, w, h)
    const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
    return found?.data || null
  }
}

async function startCamera() {
  cameraError.value = ''
  if (isDemoCamera.value) return startDemoCamera()
  supported.value = !!navigator.mediaDevices?.getUserMedia
  if (!window.isSecureContext || !supported.value) {
    cameraError.value = 'The camera needs a secure (https) link. Type the code under the QR instead.'
    typing.value = true
    return
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    if (video.value) {
      video.value.srcObject = stream
      await video.value.play()
    }
    decode = await makeDecoder()
    scanLoop()
  } catch {
    cameraError.value = 'Camera not available. Allow camera access in your browser settings, or type the code under the QR.'
    typing.value = true
  }
}

async function scanLoop() {
  if (!open.value || !decode || !video.value || !stream) return
  try {
    const text = await decode(video.value)
    if (text) {
      navigator.vibrate?.(40)
      emit('code', text)
      return
    }
  } catch {}
  loop = setTimeout(scanLoop, 200)
}

function backToCamera() {
  typing.value = false
  typed.value = []
  nextTick(startCamera)
}

function switchToRealCamera() {
  useRealCamera.value = true
  stopCamera()
  nextTick(startCamera)
}

function stopCamera() {
  demoTimers.forEach(clearTimeout)
  clearTimeout(loop)
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
}

watch(open, (v) => {
  if (v) {
    typing.value = false
    typed.value = []
    if (!props.demo || props.demoTarget) nextTick(startCamera)
  } else stopCamera()
})
// The demo target arrives a moment after the scanner opens
watch(
  () => props.demoTarget,
  (t) => {
    if (open.value && t && !typing.value) nextTick(startCamera)
  },
)
onBeforeUnmount(stopCamera)

/** The parent calls this after a failed scan so the camera keeps looking */
function resume() {
  typed.value = []
  if (isDemoCamera.value) return
  if (decode && stream) scanLoop()
}
defineExpose({ resume })

watch(typed, (v) => {
  if (v.join('').length === 4) emit('code', v.join(''))
})
</script>

<template>
  <UModal v-model:open="open" fullscreen :ui="{ content: 'bg-black' }">
    <template #content>
      <div class="relative flex h-full flex-col">
        <video v-show="!typing && !isDemoCamera" ref="video" class="absolute inset-0 h-full w-full object-cover" muted playsinline />

        <!-- Demo camera: the checkpoint sign as the camera would see it -->
        <div v-if="isDemoCamera && !typing" class="absolute inset-0 overflow-hidden bg-zinc-800">
          <div class="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(63_63_70)_0%,rgb(24_24_27)_70%)]" />
          <div class="absolute inset-0 flex items-center justify-center">
            <div
              class="w-60 rounded-2xl bg-white p-4 text-center text-zinc-900 shadow-2xl shadow-black/60 transition-transform duration-1000 ease-[cubic-bezier(0.22,1,0.36,1)]"
              :class="demoPhase === 'aiming' ? 'rotate-[-4deg] scale-90' : 'rotate-0 scale-100'"
            >
              <div class="text-[11px] text-zinc-500">OrbitKL checkpoint</div>
              <div class="mt-0.5 text-base font-medium">{{ demoTarget?.label }}</div>
              <img v-if="demoQr" :src="demoQr" alt="" class="mx-auto mt-3 size-44">
              <div class="mt-2 text-lg tracking-[0.3em]">{{ demoTarget?.short }}</div>
            </div>
          </div>
        </div>

        <div class="pt-safe relative z-10 flex items-center justify-between px-2">
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="lg" aria-label="Close" class="size-11 justify-center text-white" @click="open = false" />
          <span class="text-[15px] font-medium text-white">Scan checkpoint</span>
          <span class="size-11" />
        </div>

        <div v-if="!typing" class="relative z-10 flex flex-1 flex-col items-center justify-center px-8">
          <!-- Viewfinder -->
          <div class="relative size-64 overflow-hidden">
            <span
              v-for="c in ['left-0 top-0 border-l-2 border-t-2 rounded-tl-xl', 'right-0 top-0 border-r-2 border-t-2 rounded-tr-xl', 'left-0 bottom-0 border-l-2 border-b-2 rounded-bl-xl', 'right-0 bottom-0 border-r-2 border-b-2 rounded-br-xl']"
              :key="c"
              class="absolute size-10 transition-colors duration-200"
              :class="[c, isDemoCamera && demoPhase !== 'aiming' ? 'border-teal-400' : 'border-white']"
            />
            <!-- Scan line while reading -->
            <span v-if="isDemoCamera && demoPhase === 'reading'" class="scan-line absolute inset-x-3 h-0.5 rounded-full bg-teal-400/90" />
          </div>

        </div>

        <div v-else class="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
          <UIcon name="i-lucide-keyboard" class="size-8 text-zinc-500" />
          <p class="mt-4 text-base text-zinc-100">Type the 4-character code printed under the QR</p>
          <p v-if="cameraError" class="mt-2 max-w-xs text-sm text-zinc-400">
            {{ cameraError }}
          </p>
          <UPinInput v-model="typed" :length="4" type="text" size="xl" otp class="mt-6" :ui="{ base: 'uppercase size-14 text-xl' }" />
          <UButton
            v-if="!cameraError"
            color="neutral"
            variant="ghost"
            size="lg"
            icon="i-lucide-camera"
            label="Use the camera"
            class="mt-6 text-zinc-300"
            @click="backToCamera"
          />
        </div>

        <div class="pb-safe relative z-10 flex flex-col gap-2 px-4">
          <p v-if="!typing" class="mx-auto mb-2 rounded-full bg-black/60 px-4 py-2 text-center text-sm text-white">
            <template v-if="isDemoCamera && demoPhase === 'reading'">Reading the code…</template>
            <template v-else-if="isDemoCamera && demoPhase === 'done'">Got it</template>
            <template v-else>{{ expecting ? `Point at the QR at ${expecting}` : 'Point at the checkpoint QR' }}</template>
          </p>
          <UButton
            v-if="!typing"
            color="neutral"
            variant="soft"
            size="lg"
            block
            label="Type the code instead"
            class="h-12 rounded-xl"
            @click="(typing = true), stopCamera()"
          />
          <UButton
            v-if="isDemoCamera"
            color="neutral"
            variant="ghost"
            size="lg"
            block
            label="Use the real camera"
            class="h-12 text-zinc-400"
            @click="switchToRealCamera"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<style scoped>
.scan-line {
  animation: scan 1s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
@keyframes scan {
  from {
    transform: translateY(16px);
  }
  to {
    transform: translateY(240px);
  }
}
</style>
