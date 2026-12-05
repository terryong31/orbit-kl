// A small GTFS-Realtime reader for vehicle positions only, so the app needs no protobuf package.
// Field numbers follow gtfs-realtime.proto: FeedMessage.entity = 2, FeedEntity.id = 1 / vehicle = 4,
// VehiclePosition.trip = 1 / position = 2 / vehicle = 8, Position.latitude = 1 / longitude = 2 / bearing = 3,
// TripDescriptor.route_id = 5, VehicleDescriptor.id = 1.

type Fields = Map<number, (number | Uint8Array)[]>

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0
  let shift = 0
  let b: number
  do {
    b = buf[pos++]!
    result += (b & 0x7f) * 2 ** shift
    shift += 7
  } while (b & 0x80)
  return [result, pos]
}

function parse(buf: Uint8Array): Fields {
  const out: Fields = new Map()
  let pos = 0
  while (pos < buf.length) {
    const [key, p1] = readVarint(buf, pos)
    pos = p1
    const field = Math.floor(key / 8)
    const wire = key & 7
    let value: number | Uint8Array
    if (wire === 0) {
      ;[value, pos] = readVarint(buf, pos)
    } else if (wire === 1) {
      value = new DataView(buf.buffer, buf.byteOffset + pos, 8).getFloat64(0, true)
      pos += 8
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, pos)
      value = buf.subarray(p2, p2 + len)
      pos = p2 + len
    } else if (wire === 5) {
      value = new DataView(buf.buffer, buf.byteOffset + pos, 4).getFloat32(0, true)
      pos += 4
    } else {
      break
    }
    if (!out.has(field)) out.set(field, [])
    out.get(field)!.push(value)
  }
  return out
}

const text = (v?: number | Uint8Array) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : '')
const msg = (v?: number | Uint8Array) => (v instanceof Uint8Array ? parse(v) : new Map() as Fields)
const num = (v?: number | Uint8Array) => (typeof v === 'number' ? v : 0)

export function readVehiclePositions(buf: Uint8Array) {
  const feed = parse(buf)
  const out: { id: string; route: string; lat: number; lng: number; bearing: number }[] = []
  for (const raw of feed.get(2) || []) {
    const entity = msg(raw)
    const vehicle = entity.get(4)?.[0]
    if (!vehicle) continue
    const v = msg(vehicle)
    const position = msg(v.get(2)?.[0])
    const lat = num(position.get(1)?.[0])
    const lng = num(position.get(2)?.[0])
    if (!lat || !lng) continue
    out.push({
      id: text(msg(v.get(8)?.[0]).get(1)?.[0]) || text(entity.get(1)?.[0]),
      route: text(msg(v.get(1)?.[0]).get(5)?.[0]),
      lat,
      lng,
      bearing: num(position.get(3)?.[0]),
    })
  }
  return out
}
