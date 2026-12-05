// Demo helper: the code of the next checkpoint on a route, for testing without walking
export default defineEventHandler((event) => {
  const { id } = getQuery(event) as { id: string }
  const j = journeys.get(id)
  if (!j) throw createError({ statusCode: 404 })
  const next = j.option.checkpoints[j.scans.length]
  return { code: next ? signCheckpoint(next.id) : null }
})
