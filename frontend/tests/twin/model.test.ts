import { describe, expect, it } from 'vitest'
import { buildTwinModel, gateLabel, modeColor, routeId } from '~/utils/twin/model'
import { insideExtent } from '~/utils/twin/geo'
import { GATES, OSM_ORIGIN, station } from './fixtures'

const plan = [
  { gate_id: 'gate_n', gate_name: 'Gate North — Bukit Jalil LRT Plaza', target_node_code: 'SP31', target_node_name: '', split_pct: 30, corridor_focus: '', rationale: '' },
  { gate_id: 'gate_s', gate_name: 'Gate South', target_node_code: 'SP31', target_node_name: '', split_pct: 10, corridor_focus: '', rationale: '' },
]

describe('gateLabel', () => {
  it('reads both backend naming styles', () => {
    expect(gateLabel('Gate North — Bukit Jalil LRT Plaza')).toBe('Gate North')
    expect(gateLabel('North Gate (Stadium Nasional Bukit Jalil)')).toBe('Gate North')
    expect(gateLabel('Gate A')).toBe('Gate A')
  })
})

describe('buildTwinModel', () => {
  const stations = [
    station({ code: 'SP31', lat: 3.0585, lng: 101.6917 }),
    station({ code: 'GRAB', lat: 3.0445, lng: 101.6952, mode: 'ehailing' }),
    station({ code: 'FAR', lat: 3.08, lng: 101.69 }), // ~2.8 km north
  ]
  const m = buildTwinModel(stations, { exit_gates: GATES }, plan, OSM_ORIGIN)

  it('colours each station by its mode', () => {
    expect(m.stations[0]!.color).toBe(modeColor('lrt_mrt'))
    expect(m.stations[1]!.color).toBe(modeColor('ehailing'))
    expect(modeColor('nonsense')).toBe(modeColor('unknown'))
  })

  it('flags stations beyond the mapped area and pulls them to its edge', () => {
    const far = m.stations[2]!
    expect(far.offMap).toBe(true)
    expect(insideExtent(far.real)).toBe(false)
    expect(insideExtent(far.pos)).toBe(true)
    expect(m.stations[0]!.offMap).toBe(false)
    expect(m.stations[0]!.pos).toEqual(m.stations[0]!.real)
  })

  it('splits planned walkers by the gates in the plan, and evenly without it', () => {
    const sp = m.stations[0]!
    expect(sp.gateShare.plan.gate_n).toBeCloseTo(0.75)
    expect(sp.gateShare.plan.gate_s).toBeCloseTo(0.25)
    expect(sp.gateShare.none).toEqual({ gate_n: 0.5, gate_s: 0.5 })
    expect(m.stations[1]!.gateShare.plan).toEqual({ gate_n: 0.5, gate_s: 0.5 })
  })

  it('makes one walking route per gate and station pair in use', () => {
    expect(m.routes).toHaveLength(6)
    expect(m.routes.map((r) => r.id)).toContain(routeId('gate_s', 'FAR'))
  })

  it('places gates from the venue', () => {
    expect(m.gates.map((g) => g.label)).toEqual(['Gate North', 'Gate South'])
    expect(m.gates[0]!.pos[1]).toBeLessThan(0) // north is negative z
  })
})
