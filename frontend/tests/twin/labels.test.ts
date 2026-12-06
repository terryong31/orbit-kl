import { describe, expect, it } from 'vitest'
import { buildTwinModel, routeId } from '~/utils/twin/model'
import { esc, gateTag, loadWord, placeOptions, stationTag, viewChips } from '~/utils/twin/labels'
import { isTyping, mapKeysActive } from '~/utils/twin/keys'
import { makeSky } from '~/utils/twin/sky'
import { GATES, OSM_ORIGIN, station } from './fixtures'

const stations = [
  station({ code: 'A', num: 1, name: 'Bukit <b>Jalil</b>', lat: 3.0585, lng: 101.6917 }),
  station({ code: 'B', num: 2, name: 'Sri Petaling', lat: 3.0617, lng: 101.6869 }),
  station({ code: 'C', num: 3, name: 'Grab zone', lat: 3.0445, lng: 101.6952, mode: 'ehailing' }),
  station({ code: 'FAR', num: 4, name: 'Far', lat: 3.09, lng: 101.69 }),
]
const model = buildTwinModel(stations, { exit_gates: GATES }, [], OSM_ORIGIN)
const lv = (load: number, status: 'ok' | 'busy' | 'limited' | 'closed' = 'ok') => ({ queue: load * 1000, wait: 7, load, status, walking: 300 })

describe('loadWord', () => {
  it('names every load band', () => {
    expect(loadWord(lv(0.2)).label).toBe('Flowing')
    expect(loadWord(lv(0.6, 'busy')).label).toBe('Busy')
    expect(loadWord(lv(0.9, 'busy')).label).toBe('Near capacity')
    expect(loadWord(lv(0.9, 'limited')).label).toBe('Entry limited')
    expect(loadWord(lv(0, 'closed')).label).toBe('Out of service')
    expect(loadWord(undefined).label).toBe('No data')
  })
})

describe('stationTag', () => {
  it('shows load now and in 15 minutes for a busy station, with the name escaped', () => {
    const t = stationTag(model.stations[0]!, lv(0.9, 'busy'), lv(1.2, 'limited'))
    expect(t.full).toContain('Load now · Near capacity')
    expect(t.full).toContain('<b>120%</b>')
    expect(t.full).toContain('900 queueing · 7 min wait · 300 on the way')
    expect(t.full).toContain('Bukit &lt;b&gt;Jalil&lt;/b&gt;')
    expect(t.full).not.toContain('<b>Jalil</b>')
    expect(t.compact).toContain('90%')
  })

  it('says a closed station is out of service', () => {
    expect(stationTag(model.stations[1]!, lv(0, 'closed'), undefined).full).toContain('Out of service in this scenario')
  })
})

describe('gateTag', () => {
  it('stays short for a quiet gate and names the main destination for a busy one', () => {
    expect(gateTag(model.gates[0]!, {}, model).full).toBe('<b>Gate North</b>')
    const busy = gateTag(model.gates[0]!, { [routeId('gate_n', 'B')]: 900, [routeId('gate_n', 'A')]: 100 }, model)
    expect(busy.full).toContain('1,000 walking · most to Sri Petaling')
    expect(busy.compact).toBe('<b>N</b>')
  })
})

describe('viewChips and placeOptions', () => {
  it('picks the busiest on-map stations under the plan', () => {
    const chips = viewChips(model, { A: 10, B: 30, C: 20, FAR: 90 }, 2)
    expect(chips.map((c) => c.id)).toEqual(['overview', 'stadium', 'st-B', 'st-C', 'top'])
  })

  it('lists every station, gate and landmark', () => {
    const opts = placeOptions(model)
    expect(opts.filter((o) => o.group === 'Gates')).toHaveLength(2)
    expect(opts.find((o) => o.id === 'st-FAR')!.label).toContain('(off map)')
  })
})

describe('mapKeysActive', () => {
  const div = { tagName: 'DIV' }
  it('acts only while the pointer or focus is on the map', () => {
    expect(mapKeysActive({ pointerInside: true, focusInside: false, target: div })).toBe(true)
    expect(mapKeysActive({ pointerInside: false, focusInside: true, target: div })).toBe(true)
    expect(mapKeysActive({ pointerInside: false, focusInside: false, target: div })).toBe(false)
  })

  it('never takes keys from text fields or shortcuts', () => {
    expect(mapKeysActive({ pointerInside: true, focusInside: true, target: { tagName: 'TEXTAREA' } })).toBe(false)
    expect(mapKeysActive({ pointerInside: true, focusInside: true, target: { tagName: 'INPUT', type: 'text' } })).toBe(false)
    expect(mapKeysActive({ pointerInside: true, focusInside: true, target: div, ctrl: true })).toBe(false)
    expect(isTyping({ tagName: 'INPUT', type: 'range' })).toBe(false)
  })
})

describe('makeSky', () => {
  it('puts the sun up at noon and down at 23:00 in Bukit Jalil on 22 Nov 2023', () => {
    const sky = makeSky('2023-11-22')
    expect(sky.sunAt(13 * 60).el).toBeGreaterThan(1)
    expect(sky.sunAt(23 * 60).el).toBeLessThan(-0.5)
    const sunset = Array.from({ length: 240 }, (_, i) => 17 * 60 + i).find((t) => sky.sunAt(t).el < -0.833 * (Math.PI / 180))!
    expect(sunset).toBeGreaterThan(18 * 60 + 50) // KL sunset that night is about 19:05
    expect(sunset).toBeLessThan(19 * 60 + 20)
  })
})

describe('esc', () => {
  it('escapes markup', () => expect(esc('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;'))
})
