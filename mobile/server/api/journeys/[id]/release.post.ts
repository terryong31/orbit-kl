// "I need help": unlocks the route, without the voucher
export default defineEventHandler(async (event) => {
  const j = requireJourney(event)
  const { reason } = await readBody<{ reason?: string }>(event)
  if (j.status === 'active') {
    j.status = 'released'
    const code = j.option.station.code
    if (j.locked && commits[code]) commits[code]--
  }
  console.log(`[help] journey ${j.id}: ${reason || 'no reason'}`)
  return publicJourney(j)
})
