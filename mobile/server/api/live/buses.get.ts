import type { Bus } from '~~/shared/types'

// Real Rapid KL bus positions from data.gov.my (updated every 30 s), with a mock fallback at night
const FEEDS = [
  'https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana/?category=rapid-bus-kl',
  'https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana/?category=rapid-bus-mrtfeeder',
]
const RADIUS_KM = 3.5
let cache: { at: number; buses: Bus[]; source: 'live' | 'mock' } | null = null

const near = (lat: number, lng: number) => {
  const c = EVENT.center
  const dx = (lng - c.lng) * 111 * Math.cos((c.lat * Math.PI) / 180)
  const dy = (lat - c.lat) * 111
  return Math.hypot(dx, dy) <= RADIUS_KM
}

function mockBuses(): Bus[] {
  // Feeder buses looping around the stadium
  const loops = [
    { route: 'T563', r: 0.012, phase: 0 },
    { route: 'T563', r: 0.012, phase: Math.PI },
    { route: '600', r: 0.02, phase: 1.2 },
    { route: 'T564', r: 0.016, phase: 2.5 },
  ]
  const t = Date.now() / 60000
  return loops.map((l, i) => {
    const a = l.phase + t * 0.6
    return {
      id: `mock-${i}`,
      route: l.route,
      lat: EVENT.center.lat + Math.sin(a) * l.r,
      lng: EVENT.center.lng + Math.cos(a) * l.r,
      bearing: ((-a * 180) / Math.PI + 360) % 360,
    }
  })
}

export default defineEventHandler(async () => {
  if (cache?.source === 'live' && Date.now() - cache.at < 30000) return cache
  // When the feed had nothing, try it again once a minute and keep the mock moving meanwhile
  if (cache?.source === 'mock' && Date.now() - cache.at < 60000) return { ...cache, buses: mockBuses() }
  const buses: Bus[] = []
  for (const url of FEEDS) {
    try {
      const buf = await $fetch<ArrayBuffer>(url, { responseType: 'arrayBuffer', timeout: 6000 })
      for (const b of readVehiclePositions(new Uint8Array(buf))) {
        if (near(b.lat, b.lng)) buses.push(b)
      }
    } catch {
      // Feed down or slow: fall through to the mock
    }
  }
  cache = buses.length ? { at: Date.now(), buses, source: 'live' } : { at: Date.now(), buses: mockBuses(), source: 'mock' }
  return cache
})
