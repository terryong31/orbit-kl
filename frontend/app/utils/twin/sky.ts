/**
 * The real sky over Bukit Jalil (3.055 N, 101.691 E, Malaysia time UTC+8) on the night replayed:
 * sun from the NOAA low-precision formulas, moon from Meeus' short series, both well under a degree here.
 * Times are minutes after local midnight of `dateISO`; values past 1440 run into the next day.
 */
export interface SkyPos {
  el: number
  az: number
  lit?: number
}

export interface Sky {
  sunAt: (minOfDay: number) => SkyPos
  moonAt: (minOfDay: number) => SkyPos
}

const D2R = Math.PI / 180
const LAT = 3.055 * D2R
const LON = 101.691

export function makeSky(dateISO: string): Sky {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateISO || '')
  const [y, mo, d] = m ? [+m[1]!, +m[2]! - 1, +m[3]!] : [2023, 10, 22]
  const t0 = Date.UTC(y, mo, d, -8, 0) // local midnight
  const days = (t: number) => (t0 + t * 60000) / 86400000 + 2440587.5 - 2451545.0
  const horizon = (ra: number, dec: number, dd: number): SkyPos => {
    const lst = ((280.46061837 + 360.98564736629 * dd + LON) % 360) * D2R
    const H = lst - ra
    const el = Math.asin(Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(H))
    const az = Math.atan2(-Math.sin(H) * Math.cos(dec), Math.sin(dec) * Math.cos(LAT) - Math.cos(dec) * Math.sin(LAT) * Math.cos(H))
    return { el, az: (az + 2 * Math.PI) % (2 * Math.PI) }
  }
  const eq = (lon: number, lat: number, dd: number): [number, number] => {
    const e = (23.439 - 0.0000004 * dd) * D2R
    const ra = Math.atan2(Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e), Math.cos(lon))
    const dec = Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon))
    return [ra, dec]
  }
  const sunLon = (dd: number) => {
    const g = (357.529 + 0.98560028 * dd) * D2R
    const q = 280.459 + 0.98564736 * dd
    return (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R
  }
  const sunAt = (t: number) => {
    const dd = days(t)
    const [ra, dec] = eq(sunLon(dd), 0, dd)
    return horizon(ra, dec, dd)
  }
  const moonAt = (t: number) => {
    const dd = days(t)
    const L = (218.316 + 13.176396 * dd) * D2R
    const M = (134.963 + 13.064993 * dd) * D2R
    const F = (93.272 + 13.22935 * dd) * D2R
    const lon = L + 6.289 * D2R * Math.sin(M)
    const lat = 5.128 * D2R * Math.sin(F)
    const [ra, dec] = eq(lon, lat, dd)
    const h = horizon(ra, dec, dd)
    h.el -= 0.0166 * Math.cos(h.el) // parallax lowers the moon by about a degree near the horizon
    const elong = Math.acos(Math.cos(lon - sunLon(dd)) * Math.cos(lat))
    h.lit = (1 - Math.cos(elong)) / 2
    return h
  }
  return { sunAt, moonAt }
}

/** "23:00" + 42 minutes -> 1422 minutes after midnight */
export function minutesOfDay(endTime: string, offset: number) {
  const m = /^(\d{1,2}):(\d{2})/.exec(endTime || '')
  const base = m ? +m[1]! * 60 + +m[2]! : 23 * 60
  return base + offset
}
