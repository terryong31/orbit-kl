import { GATES } from '../utils/model'
import type { Option } from '~~/shared/types'

// Every way home from the stadium: which gate to leave by, which station, and how long it takes tonight
export default defineEventHandler((event) => {
  const q = getQuery(event) as { dest?: string; stand?: string; access?: string }
  const dest = destinations.find((d) => d.id === q.dest)
  if (!dest) throw createError({ statusCode: 400, statusMessage: 'Pick where you are going first' })
  const t = nightMinute()
  const stepFree = q.access === '1'
  // Walking inside the stadium to the exit gate, from where the person is sitting
  const SIDE: Record<string, string> = { north: 'A', east: 'B', south: 'C', west: 'D' }
  const ORDER = ['A', 'B', 'C', 'D']
  const insideMin = (gate: string) => {
    const from = SIDE[q.stand || '']
    if (!from) return 0
    const d = Math.abs(ORDER.indexOf(from) - ORDER.indexOf(gate))
    return [0, 4, 7, 4][d]!
  }

  const build = (id: Option['id'], s: (typeof STATIONS)[number], leaveAt = t): Option => {
    const inside = insideMin(s.gate)
    const arriveStation = leaveAt + inside + s.walkMin + (s.mode === 'shuttle' ? 10 : 0)
    let wait = waitFor(s, queueAt(s, arriveStation, false))
    if (id === 'stepfree') wait = Math.min(wait, 6)
    const r = ride(s, dest)
    const arrive = arriveStation + wait + r.rideMin
    const station = boardStation(s, t)
    return {
      id,
      title: { nearest: 'Nearest station', recommended: 'Recommended', quieter: 'Quieter', stay: 'Stay a little longer', stepfree: 'Step-free route' }[id],
      gate: s.gate,
      station,
      mode: s.mode,
      walkMin: s.walkMin + (s.mode === 'shuttle' ? 10 : 0),
      insideMin: inside,
      waitMin: wait,
      rideMin: r.rideMin,
      transfer: r.transfer,
      arriveMin: Math.round(arrive),
      arriveAt: clockAt(arrive),
      checkpoints: checkpointsFor(id, s, id === 'stay' ? Math.round(leaveAt) : undefined),
      route: routeFor(s),
      why: '',
      capacity: s.boardPerMin * 35,
    }
  }

  const sp17 = STATIONS[0]!
  const nearest = build('nearest', sp17)
  nearest.why = 'Closest to the stadium, so almost everyone heads here first.'

  // Every other station is a way round the crowd. The one that gets you home first is recommended.
  const others = [STATIONS[1]!, STATIONS[2]!]
    .map((s) => build('recommended', s))
    .sort((a, b) => a.arriveMin - b.arriveMin)
  others.forEach((o, i) => {
    if (i > 0) o.id = 'quieter'
    o.title = i === 0 ? 'Recommended' : 'Quieter'
    o.placesLeft = placesLeft(STATIONS.find((s) => s.code === o.station.code)!, t)
    o.voucher = { label: 'TnG voucher', value: i === 0 ? 'RM5' : 'RM3' }
    o.why =
      o.mode === 'shuttle'
        ? `A free shuttle from Gate C skips the crowd at Bukit Jalil. Bandar Tasik Selatan has KTM and LRT, and its platforms are quiet tonight. Scan the ${o.checkpoints.length} checkpoints on the way and we’ll email you an ${o.voucher.value} Touch ’n Go eWallet voucher.`
        : `A ${o.walkMin}-minute walk past the crowd. Sri Petaling is one stop down the same line, with a much shorter queue. Scan the ${o.checkpoints.length} checkpoints on the way and we’ll email you an ${o.voucher.value} Touch ’n Go eWallet voucher.`
  })
  const best = others[0]!

  let options: Option[]
  if (stepFree) {
    const sf = build('stepfree', sp17)
    sf.why = 'Lift at Gate A, then the priority lane at Bukit Jalil. Marshals keep it clear for wheelchairs, prams and anyone who can’t do stairs.'
    options = [sf, nearest]
  } else {
    // Soonest home first
    options = [...others, nearest].sort((a, b) => a.arriveMin - b.arriveMin)
    void best
  }
  if (t < 20) {
    const leaveAt = Math.max(t + 15, 25)
    const stay = build('stay', sp17, leaveAt)
    stay.stayUntil = clockAt(leaveAt)
    stay.voucher = { label: 'TnG voucher', value: 'RM3' }
    stay.why = `The rush at Bukit Jalil peaks in the first half hour. Leave at ${clockAt(leaveAt)} and walk straight on. Scan at Gate A and the station for an RM3 Touch ’n Go eWallet voucher.`
    options.push(stay)
  }
  return { clock: clockAt(t), minute: Math.round(t), dest, options, gates: GATES }
})
