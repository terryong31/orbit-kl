import { fileURLToPath } from 'node:url'

// OrbitKL for attendees: which gate and station gets you home first after the show
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  modules: ['@nuxt/ui'],
  ssr: false,

  app: {
    head: {
      title: 'OrbitKL · Getting home from Bukit Jalil',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'theme-color', content: '#fafafa' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      ],
      link: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600&display=swap',
        },
      ],
    },
  },

  css: ['~/assets/css/main.css', 'maplibre-gl/dist/maplibre-gl.css'],

  // Light mode only
  colorMode: { preference: 'light', fallback: 'light', storageKey: 'orbitkl-color-mode-light' },

  runtimeConfig: {
    // Signs the checkpoint QR codes so a code can't be made up
    checkpointSecret: 'orbitkl-poc-checkpoint-secret',
    // Off for demos: any checkpoint on the route can be scanned straight after the last one.
    // Turn on (NUXT_STRICT_CHECKPOINTS=true) to require walking time between scans.
    strictCheckpoints: false,
  },

  // http://localhost:3001 on this Mac. For a phone, also run `bun run dev:phone`, which serves the
  // same app over https on port 3443 with the certificate in .certs/ (cameras and GPS need https).
  devServer: { host: '0.0.0.0', port: 3001 },

  vite: {
    // node_modules is shared with the operator app for now, so keep this app's Vite cache apart
    cacheDir: fileURLToPath(new URL('./.vite', import.meta.url)),
    optimizeDeps: { include: ['maplibre-gl', 'qrcode'] },
  },
})
