import { createHmac, randomBytes } from 'node:crypto'
import type { Journey } from '~~/shared/types'

// In memory is enough for a proof of concept
export const journeys = new Map<string, Journey & { token: string }>()
export const emailsUsed = new Set<string>()

export const newId = (n = 6) => randomBytes(n).toString('base64url')

function secret() {
  return useRuntimeConfig().checkpointSecret as string
}

/** What a checkpoint QR code holds: the checkpoint id and a short signature */
export function signCheckpoint(id: string) {
  const sig = createHmac('sha256', secret()).update(id).digest('base64url').slice(0, 10)
  return `${id}.${sig}`
}

/** The short code printed under each QR, for typing in when the camera can't read it */
export function shortCode(id: string) {
  return createHmac('sha256', secret()).update(`short:${id}`).digest('hex').slice(0, 4).toUpperCase()
}

export function readCheckpointCode(code: string, routeIds: string[] = []): string | null {
  const typed = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (typed.length === 4) return routeIds.find((id) => shortCode(id) === typed) || null
  // Accept the raw code or a link that carries it as ?c=
  let raw = code.trim()
  try {
    const url = new URL(raw)
    raw = url.searchParams.get('c') || raw
  } catch {}
  const dot = raw.lastIndexOf('.')
  if (dot < 1) return null
  const id = raw.slice(0, dot)
  return signCheckpoint(id) === raw ? id : null
}

export function publicJourney(j: Journey & { token: string }): Journey {
  const { token: _t, ...rest } = j
  return rest
}

export function requireJourney(event: any) {
  const id = getRouterParam(event, 'id')!
  const j = journeys.get(id)
  if (!j) throw createError({ statusCode: 404, statusMessage: 'Route not found. Start again from the home screen.' })
  const token = getHeader(event, 'x-journey-token')
  if (token !== j.token) throw createError({ statusCode: 403, statusMessage: 'This route was started on another phone.' })
  return j
}
