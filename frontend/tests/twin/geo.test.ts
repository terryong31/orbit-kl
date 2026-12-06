import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EXTENT, clampToExtent, insideExtent, isTwinVenue, lngLatToLocal, toLocal } from '~/utils/twin/geo'
import { TWIN_ORIGIN } from '~/utils/twin/constants'
import { OSM_ORIGIN } from './fixtures'

const osm = JSON.parse(readFileSync(new URL('../../public/data/bukit_jalil_osm.json', import.meta.url), 'utf8'))
const point = (n: string) => osm.points.find((p: { n: string }) => p.n === n).c as [number, number]

describe('toLocal', () => {
  it('puts the origin at 0, 0', () => {
    const [x, z] = toLocal(OSM_ORIGIN[0], OSM_ORIGIN[1], OSM_ORIGIN)
    expect(Math.abs(x)).toBeLessThan(1e-9)
    expect(Math.abs(z)).toBeLessThan(1e-9)
  })

  it('matches the OSM station points within 30 m (GTFS coordinates)', () => {
    // GTFS stops from backend/data/gtfs_stops.json: SP17 Bukit Jalil, SP18 Sri Petaling
    const bj = toLocal(3.058196, 101.692125, OSM_ORIGIN)
    const sp = toLocal(3.061445, 101.687074, OSM_ORIGIN)
    const obj = point('Bukit Jalil LRT')
    const osp = point('Sri Petaling LRT')
    expect(Math.hypot(bj[0] - obj[0], bj[1] - obj[1])).toBeLessThan(30)
    expect(Math.hypot(sp[0] - osp[0], sp[1] - osp[1])).toBeLessThan(30)
  })

  it('reads backend [lng, lat] paths in the same frame', () => {
    expect(lngLatToLocal([101.692125, 3.058196], OSM_ORIGIN)).toEqual(toLocal(3.058196, 101.692125, OSM_ORIGIN))
  })

  it('uses the same origin as the shipped OSM file', () => {
    expect(osm.origin).toEqual([...TWIN_ORIGIN])
  })
})

describe('isTwinVenue', () => {
  it('accepts both Bukit Jalil venues and rejects KLCC', () => {
    expect(isTwinVenue({ center_lat: 3.0546, center_lng: 101.6914 }, OSM_ORIGIN)).toBe(true) // bukit-jalil seed
    expect(isTwinVenue({ center_lat: 3.0546, center_lng: 101.6914 }, OSM_ORIGIN)).toBe(true) // stadium-nasional-bukit-jalil
    expect(isTwinVenue({ center_lat: 3.1557, center_lng: 101.7147 }, OSM_ORIGIN)).toBe(false) // klcc-park
    expect(isTwinVenue(null, OSM_ORIGIN)).toBe(false)
  })
})

describe('extent', () => {
  it('pulls a far point back to the edge along the line from the centre', () => {
    const far: [number, number] = [5000, 0]
    expect(insideExtent(far)).toBe(false)
    const c = clampToExtent(far)
    expect(insideExtent(c)).toBe(true)
    expect(c[0]).toBeCloseTo(EXTENT.x1 - 70, 0)
  })

  it('leaves points on the map alone', () => {
    expect(clampToExtent([100, -200])).toEqual([100, -200])
  })
})
