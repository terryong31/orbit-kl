import type { RouteStep } from '~~/shared/types'

type LngLat = [number, number]

export function meters(a: LngLat, b: LngLat) {
  if (!a || !b) return 0
  const R = 6371000
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function bearing(a: LngLat, b: LngLat) {
  if (!a || !b) return 0
  const y = Math.sin(((b[0] - a[0]) * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180)
  const x =
    Math.cos((a[1] * Math.PI) / 180) * Math.sin((b[1] * Math.PI) / 180) -
    Math.sin((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * Math.cos(((b[0] - a[0]) * Math.PI) / 180)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export function nearestIndex(coords: LngLat[], p: LngLat) {
  if (!p || !coords?.length) return { index: 0, distance: 0 }
  let best = 0
  let bestD = Infinity
  coords.forEach((c, i) => {
    const d = meters(c, p)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return { index: best, distance: bestD }
}

const TURN: Record<string, string> = {
  left: 'Turn left',
  right: 'Turn right',
  'slight left': 'Bear left',
  'slight right': 'Bear right',
  'sharp left': 'Turn sharp left',
  'sharp right': 'Turn sharp right',
  straight: 'Go straight',
  uturn: 'Turn around',
}

export function instruction(step: RouteStep, isShuttle: boolean, destName: string) {
  if (step.type === 'arrive') return { text: isShuttle ? `Get off at ${destName}` : `Arrive at ${destName}`, icon: 'i-lucide-flag' }
  if (step.type === 'depart') return { text: isShuttle ? 'Board the shuttle' : 'Head out', icon: isShuttle ? 'i-lucide-bus' : 'i-lucide-navigation' }
  const verb = TURN[step.text] || 'Continue'
  const icon = step.text.includes('left') ? 'i-lucide-corner-up-left' : step.text.includes('right') ? 'i-lucide-corner-up-right' : 'i-lucide-arrow-up'
  return { text: `${verb}${step.name ? ` onto ${step.name}` : ''}`, icon }
}

/** Distance along the route from one point index to another */
export function alongRoute(coords: LngLat[], from: number, to: number) {
  let d = 0
  for (let i = from; i < to && i < coords.length - 1; i++) d += meters(coords[i]!, coords[i + 1]!)
  return d
}

export const fmtDistance = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`)
