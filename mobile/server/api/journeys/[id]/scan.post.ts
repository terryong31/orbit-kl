// A checkpoint scan: right route, right order, and not faster than people can walk
export default defineEventHandler(async (event) => {
  const j = requireJourney(event)
  const { code, relaxed } = await readBody<{ code: string; relaxed?: boolean }>(event)
  if (j.status !== 'active') throw createError({ statusCode: 409, statusMessage: 'This route is already finished.' })

  const id = readCheckpointCode(code || '', j.option.checkpoints.map((c) => c.id))
  if (!id) throw createError({ statusCode: 400, statusMessage: 'That isn’t an OrbitKL checkpoint code.' })

  const cps = j.option.checkpoints
  const idx = cps.findIndex((c) => c.id === id)
  if (idx === -1) throw createError({ statusCode: 422, statusMessage: 'This checkpoint isn’t on your route.' })
  if (j.scans.some((s) => s.checkpointId === id)) return { journey: publicJourney(j), already: true }

  const next = j.scans.length
  if (idx > next) throw createError({ statusCode: 422, statusMessage: `Scan ${cps[next]!.label} first.` })

  const cp = cps[idx]!
  const now = Date.now()
  if (useRuntimeConfig().strictCheckpoints && !relaxed) {
    if (cp.notBefore !== undefined && nightMinute() < cp.notBefore - 1) {
      throw createError({ statusCode: 422, statusMessage: `This checkpoint opens at ${clockAt(cp.notBefore)}.` })
    }
    const last = j.scans[j.scans.length - 1]
    // At least 40% of a normal walking time between checkpoints
    if (last && (now - last.at) / 60000 < cp.legMin * 0.4) {
      throw createError({ statusCode: 422, statusMessage: 'Too quick since your last checkpoint. Walk the route, then scan again.' })
    }
  }

  j.scans.push({ checkpointId: id, at: now, clock: clockAt(nightMinute()) })
  if (j.scans.length === cps.length) j.status = 'complete'
  return { journey: publicJourney(j), scanned: cp }
})
