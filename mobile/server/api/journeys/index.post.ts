import type { Option } from '~~/shared/types'

// Locking a route. The phone keeps the id and token, so there is no sign-in.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ dest: string; option: Option }>(event)
  const dest = destinations.find((d) => d.id === body?.dest)
  if (!dest || !body.option) throw createError({ statusCode: 400, statusMessage: 'Missing route' })
  const locked = body.option.checkpoints.length > 0
  const j = {
    id: newId(),
    token: newId(16),
    dest,
    option: body.option,
    locked,
    status: 'active' as const,
    scans: [],
    createdAt: Date.now(),
  }
  journeys.set(j.id, j)
  if (locked) commits[body.option.station.code] = (commits[body.option.station.code] || 0) + 1
  return { ...publicJourney(j), token: j.token }
})
