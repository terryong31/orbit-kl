// Demo helper: the next checkpoint on a route and what its printed QR holds, so the scanner can show it
export default defineEventHandler((event) => {
  const { id } = getQuery(event) as { id: string }
  const j = journeys.get(id)
  if (!j) throw createError({ statusCode: 404 })
  const next = j.option.checkpoints[j.scans.length]
  if (!next) return { code: null }
  const code = signCheckpoint(next.id)
  return {
    code,
    short: shortCode(next.id),
    label: next.label,
    place: next.place,
    link: `${getRequestURL(event).origin}/scan?c=${encodeURIComponent(code)}`,
  }
})
