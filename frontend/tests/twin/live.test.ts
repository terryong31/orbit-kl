import { describe, expect, it } from 'vitest'
import { snapshotAt } from '~/composables/usePlanModel'
import { buildTwinModel, routeId } from '~/utils/twin/model'
import { CLOUD_DOTS, densityLoad, dotsFor, frameAt, liveScene, playbackFor } from '~/utils/twin/live'
import { GATES, OSM_ORIGIN, frame, playback, station } from './fixtures'

const stations = [station({ code: 'A', lat: 3.0585, lng: 101.6917, capacity: 1000 }), station({ code: 'B', lat: 3.05, lng: 101.69 })]
const plan = [{ gate_id: 'gate_n', gate_name: 'Gate North', target_node_code: 'A', target_node_name: '', split_pct: 20, corridor_focus: '', rationale: '' }]
const model = buildTwinModel(stations, { exit_gates: GATES }, plan, OSM_ORIGIN)
const node = (code: string, q: number, walking: number, status: 'green' | 'closed' | 'controlled' = 'green') => ({
  code, lat: 0, lng: 0, queue_count: q, wait_mins: 3, status, walking,
})
const pb = playback([
  frame(0, { nodes: [node('A', 0, 0), node('B', 0, 0)] }),
  frame(2, {
    cleared_total: 1000, queued_total: 500, held_in_venue: 300,
    nodes: [node('A', 500, 2000), node('B', 0, 400, 'closed')],
    edges: [{ path: [[101.69, 3.05], [101.691, 3.051]], density_level: 'red' }, { path: [[101.69, 3.05], [101.692, 3.05]], density_level: 'green' }],
  }),
])

describe('dotsFor', () => {
  it('turns people into dots and caps them', () => {
    expect(dotsFor(0, CLOUD_DOTS)).toBe(0)
    expect(dotsFor(-5, CLOUD_DOTS)).toBe(0)
    expect(dotsFor(500, CLOUD_DOTS)).toBe(20)
    expect(dotsFor(1e6, CLOUD_DOTS)).toBe(CLOUD_DOTS)
  })
})

describe('liveScene', () => {
  const snap = snapshotAt(pb, stations, 2)
  const live = liveScene(snap, model, 'plan', 10000, frameAt(pb, 2))

  it('sizes queue clouds and empties closed stations', () => {
    expect(live.cloudDots.A).toBe(20)
    expect(live.closed.B).toBe(true)
    expect(live.cloudDots.B).toBe(0)
  })

  it('sends planned walkers through the planned gate only', () => {
    expect(live.routePeople[routeId('gate_n', 'A')]).toBe(2000)
    expect(live.routePeople[routeId('gate_s', 'A')]).toBeUndefined()
    expect(live.gatePeople.gate_n).toBe(2000)
  })

  it('spreads walkers over every gate without a plan', () => {
    const none = liveScene(snap, model, 'none', 10000, frameAt(pb, 2))
    expect(none.routePeople[routeId('gate_n', 'A')]).toBe(1000)
    expect(none.routePeople[routeId('gate_s', 'A')]).toBe(1000)
  })

  it('counts everyone not gone, queueing or walking as still inside', () => {
    // 10,000 - 1,000 cleared - 500 queued - 2,400 walking
    expect(live.inside).toBe(6100)
    expect(live.insideShare).toBeCloseTo(0.61)
    expect(live.held).toBe(300)
  })

  it('reads corridor density per station, and draws nothing on an idle corridor', () => {
    expect(live.corridors.map((c) => [c.code, c.load])).toEqual([['A', densityLoad('red')], ['B', densityLoad('green')]])
    expect(densityLoad(undefined)).toBe(0)
    const idle = playback([frame(0, { nodes: [node('A', 0, 0)], edges: [{ path: [[101.69, 3.05], [101.691, 3.051]], density_level: 'green' }] })])
    expect(liveScene(snapshotAt(idle, stations, 0), model, 'plan', 10000, frameAt(idle, 0)).corridors[0]!.load).toBe(0)
  })

  it('has nobody inside once everyone has left', () => {
    const empty = liveScene(snapshotAt(pb, stations, 0), model, 'plan', 0, null)
    expect(empty.insideShare).toBe(0)
  })
})

describe('playbackFor and frameAt', () => {
  it('picks the playback for the scenario', () => {
    const run = { optimized_playback: pb, baseline_playback: playback([]) }
    expect(playbackFor(run, 'plan')).toBe(pb)
    expect(playbackFor(run, 'none')).toBe(run.baseline_playback)
  })

  it('returns the nearest frame, clamped', () => {
    expect(frameAt(pb, 0.9)!.minute).toBe(0)
    expect(frameAt(pb, 1.1)!.minute).toBe(2)
    expect(frameAt(pb, 99)!.minute).toBe(2)
    expect(frameAt(playback([]), 3)).toBeNull()
  })
})
