import { STADIUM_OUTLINE } from '../utils/model'
export default defineEventHandler(() => {
  const t = nightMinute()
  return {
    clock: clockAt(t),
    ...crowdPaths(t),
    stations: STATIONS.map((s) => boardStation(s, t)),
    checkpoints: allCheckpoints(),
    center: EVENT.center,
    stadium: STADIUM_OUTLINE,
  }
})
