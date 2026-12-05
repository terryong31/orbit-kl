// Stations near the stadium right now, ranked for where the person is going
export default defineEventHandler((event) => {
  const { dest: destId } = getQuery(event) as { dest?: string }
  const dest = destinations.find((d) => d.id === destId)
  const t = nightMinute()
  const stations = STATIONS.map((s) => {
    const b = boardStation(s, t)
    const r = dest ? ride(s, dest) : { rideMin: 0 }
    const homeIn = s.walkMin + (s.mode === 'shuttle' ? 10 : 0) + b.waitMin + r.rideMin
    return { ...b, mode: s.mode, rideMin: r.rideMin, transfer: r.transfer, homeIn, homeAt: clockAt(t + homeIn), capacity: s.boardPerMin * 35 }
  }).sort((a, b) => a.homeIn - b.homeIn)
  return { clock: clockAt(t), minute: Math.round(t), event: EVENT, dest, stations, updatedAt: Date.now() }
})
