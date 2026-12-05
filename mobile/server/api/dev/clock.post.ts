// Move the night clock during a demo
export default defineEventHandler(async (event) => {
  const { minute, speed } = await readBody<{ minute: number; speed?: number }>(event)
  setNightMinute(Number(minute) || 0, speed ?? 1)
  return { clock: clockAt(nightMinute()), minute: Math.round(nightMinute()) }
})
