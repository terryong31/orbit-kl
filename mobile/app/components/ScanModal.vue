<script setup lang="ts">
// Scans checkpoint QR codes inside the page, so the scan stays in the browser that holds the route
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ expecting?: string; demo?: boolean }>()
const emit = defineEmits<{ code: [code: string]; demo: [] }>()

const video = ref<HTMLVideoElement>()
const supported = ref(true)
const cameraError = ref('')
const typing = ref(false)
const typed = ref<string[]>([])
let stream: MediaStream | null = null
let loop: ReturnType<typeof setTimeout> | undefined
let detector: any = null

async function startCamera() {
  cameraError.value = ''
  supported.value = 'BarcodeDetector' in window
  if (!supported.value) {
    typing.value = true
    return
  }
  if (!window.isSecureContext) {
    cameraError.value = 'The camera needs a secure (https) link. Type the code under the QR instead.'
    typing.value = true
    return
  }
  try {
    detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] })
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    if (video.value) {
      video.value.srcObject = stream
      await video.value.play()
    }
    scanLoop()
  } catch {
    cameraError.value = 'Camera not available. Allow camera access, or type the code under the QR.'
    typing.value = true
  }
}

async function scanLoop() {
  if (!open.value || !detector || !video.value) return
  try {
    const found = await detector.detect(video.value)
    if (found?.[0]?.rawValue) {
      navigator.vibrate?.(40)
      emit('code', found[0].rawValue)
      return
    }
  } catch {}
  loop = setTimeout(scanLoop, 250)
}

function stopCamera() {
  clearTimeout(loop)
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
}

watch(open, (v) => {
  if (v) {
    typing.value = false
    typed.value = []
    nextTick(startCamera)
  } else stopCamera()
})
onBeforeUnmount(stopCamera)

/** The parent calls this after a failed scan so the camera keeps looking */
function resume() {
  typed.value = []
  if (detector && stream) scanLoop()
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
        <video v-show="!typing" ref="video" class="absolute inset-0 h-full w-full object-cover" muted playsinline />

        <div class="pt-safe relative z-10 flex items-center justify-between px-2">
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="lg" aria-label="Close" class="size-11 justify-center text-white" @click="open = false" />
          <span class="text-[15px] font-medium text-white">Scan checkpoint</span>
          <span class="size-11" />
        </div>

        <div v-if="!typing" class="relative z-10 flex flex-1 flex-col items-center justify-center px-8">
          <!-- Viewfinder -->
          <div class="relative size-64">
            <span v-for="c in ['left-0 top-0 border-l-2 border-t-2 rounded-tl-xl', 'right-0 top-0 border-r-2 border-t-2 rounded-tr-xl', 'left-0 bottom-0 border-l-2 border-b-2 rounded-bl-xl', 'right-0 bottom-0 border-r-2 border-b-2 rounded-br-xl']" :key="c" class="absolute size-10 border-white" :class="c" />
          </div>
          <p class="mt-6 rounded-full bg-black/60 px-4 py-2 text-center text-sm text-white">
            {{ expecting ? `Point at the QR at ${expecting}` : 'Point at the checkpoint QR' }}
          </p>
        </div>

        <div v-else class="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
          <UIcon name="i-lucide-keyboard" class="size-8 text-zinc-500" />
          <p class="mt-4 text-base text-zinc-100">Type the 4-character code printed under the QR</p>
          <p v-if="cameraError || !supported" class="mt-2 max-w-xs text-sm text-zinc-400">
            {{ cameraError || 'This browser can’t read QR codes from the camera yet.' }}
          </p>
          <UPinInput v-model="typed" :length="4" type="text" size="xl" otp class="mt-6" :ui="{ base: 'uppercase size-14 text-xl' }" />
        </div>

        <div class="pb-safe relative z-10 flex flex-col gap-2 px-4">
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
          <UButton v-if="demo" color="neutral" variant="ghost" size="lg" block label="Demo: scan the next checkpoint" class="h-12 text-zinc-400" @click="emit('demo')" />
        </div>
      </div>
    </template>
  </UModal>
</template>
