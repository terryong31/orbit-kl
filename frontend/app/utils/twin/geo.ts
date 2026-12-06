/**
 * Coordinates for the 3D twin. The OpenStreetMap extract (public/data/bukit_jalil_osm.json) stores
 * every shape in local metres from its `origin` [lat, lng]: x grows to the east, z grows to the south.
 */
export type XZ = [number, number]
export type Origin = [number, number] // [lat, lng]

const M_PER_DEG_LAT = 110540
const M_PER_DEG_LNG_EQ = 111320

/** The area the twin has buildings and roads for; the camera, heatmap and markers stay inside it */
export const EXTENT = { x0: -1500, x1: 1400, z0: -1450, z1: 1550 } as const

export function toLocal(lat: number, lng: number, origin: Origin): XZ {
  const [lat0, lng0] = origin
  const x = (lng - lng0) * M_PER_DEG_LNG_EQ * Math.cos((lat0 * Math.PI) / 180)
  const z = -(lat - lat0) * M_PER_DEG_LAT
  return [x, z]
}

/** A [lng, lat] pair, the order the backend uses for paths */
export function lngLatToLocal(p: readonly number[], origin: Origin): XZ {
  return toLocal(p[1]!, p[0]!, origin)
}

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const [x, z] = toLocal(lat2, lng2, [lat1, lng1])
  return Math.hypot(x, z)
}

/** The twin only has data for one precinct: a venue counts when its centre is near the extract's origin */
export function isTwinVenue(
  venue: { center_lat: number; center_lng: number } | null | undefined,
  origin: Origin,
  radiusM = 1500,
) {
  if (!venue || !Number.isFinite(venue.center_lat) || !Number.isFinite(venue.center_lng)) return false
  return distanceM(origin[0], origin[1], venue.center_lat, venue.center_lng) <= radiusM
}

export function insideExtent([x, z]: XZ, margin = 0) {
  return x >= EXTENT.x0 + margin && x <= EXTENT.x1 - margin && z >= EXTENT.z0 + margin && z <= EXTENT.z1 - margin
}

/** Pull a point that lies off the map back to the map's edge, along the line from the map centre */
export function clampToExtent(p: XZ, margin = 70): XZ {
  if (insideExtent(p, margin)) return p
  const cx = (EXTENT.x0 + EXTENT.x1) / 2
  const cz = (EXTENT.z0 + EXTENT.z1) / 2
  const dx = p[0] - cx
  const dz = p[1] - cz
  const hx = (EXTENT.x1 - EXTENT.x0) / 2 - margin
  const hz = (EXTENT.z1 - EXTENT.z0) / 2 - margin
  const k = Math.min(dx ? hx / Math.abs(dx) : Infinity, dz ? hz / Math.abs(dz) : Infinity, 1)
  return [cx + dx * k, cz + dz * k]
}
