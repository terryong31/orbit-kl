import * as THREE from 'three'
import type { TwinModel, TwinStation } from '../model'
import { PEOPLE_PER_DOT } from '../model'
import { CLOUD_DOTS, ROUTE_DOTS, type LiveScene } from '../live'
import { disposeObject, mat, type OsmData, type Rnd, type StadiumFit } from './core'

/** Samples along each route */
const N = 180

export interface Route {
  id: string
  gate: string
  code: string
  lut: Float32Array
  perp: Float32Array
  len: number
  off: Float32Array
  lat: Float32Array
  rank: number[]
  phase: number
}

/** The walking network from OSM roads and footpaths, built once per map load */
export class WalkGraph {
  VX: number[] = []
  VZ: number[] = []
  ADJ: number[][] = []
  private snapCache = new Map<string, number>()

  constructor(D: OsmData) {
    const VMAP = new Map<string, number>()
    const vid = (x: number, z: number) => {
      const k = x + ',' + z
      let i = VMAP.get(k)
      if (i === undefined) {
        i = this.VX.length
        VMAP.set(k, i)
        this.VX.push(x); this.VZ.push(z); this.ADJ.push([])
      }
      return i
    }
    for (const r of D.roads) {
      if (r.c === 0) continue
      const w = r.c === 6 ? 0.85 : r.c >= 4 ? 1 : 1.2
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const a = vid(r.p[i]!, r.p[i + 1]!), b = vid(r.p[i + 2]!, r.p[i + 3]!)
        if (a === b) continue
        const L = Math.hypot(this.VX[a]! - this.VX[b]!, this.VZ[a]! - this.VZ[b]!) * w
        this.ADJ[a]!.push(b, L); this.ADJ[b]!.push(a, L)
      }
    }
  }

  snap(x: number, z: number) {
    const k = Math.round(x) + ',' + Math.round(z)
    let v = this.snapCache.get(k)
    if (v === undefined) {
      let bi = -1, bd = 1e18
      for (let i = 0; i < this.VX.length; i++) {
        if (!this.ADJ[i]!.length) continue
        const d = (this.VX[i]! - x) ** 2 + (this.VZ[i]! - z) ** 2
        if (d < bd) { bd = d; bi = i }
      }
      v = bi
      this.snapCache.set(k, v)
    }
    return v
  }

  path(s: number, t: number): [number, number][] | null {
    if (s < 0 || t < 0) return null
    const n = this.VX.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1)
    const heap: [number, number][] = [[0, s]]
    dist[s] = 0
    const push = (it: [number, number]) => {
      heap.push(it)
      let i = heap.length - 1
      while (i > 0) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[p], heap[i]] = [heap[i]!, heap[p]!]; i = p }
    }
    const pop = () => {
      const top = heap[0]!, last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        let i = 0
        for (;;) {
          const l = i * 2 + 1, r = l + 1
          let m = i
          if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l
          if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i]!, heap[m]!]
          i = m
        }
      }
      return top
    }
    while (heap.length) {
      const [d, u] = pop()
      if (u === t) break
      if (d > dist[u]!) continue
      const A = this.ADJ[u]!
      for (let j = 0; j < A.length; j += 2) {
        const v = A[j]!, nd = d + A[j + 1]!
        if (nd < dist[v]!) { dist[v] = nd; prev[v] = u; push([nd, v]) }
      }
    }
    if (prev[t] === -1 && s !== t) return null
    const path: [number, number][] = []
    for (let u = t; u !== -1; u = prev[u]!) path.push([this.VX[u]!, this.VZ[u]!])
    return path.reverse()
  }
}

/** Everything drawn from the run: station markers and rings, gate posts, walking streams, queues and fans */
export class CrowdLayer {
  group = new THREE.Group()
  routes: Route[] = []
  private wPos: Float32Array
  private wGeo: THREE.BufferGeometry
  private clouds = new Map<string, { pts: THREE.Points; shown: number; ring: THREE.Mesh | null; base: THREE.Mesh | null }>()
  private fPos: Float32Array
  private fY: Float32Array
  private fGeo: THREE.BufferGeometry
  private shownFans = -1
  private live: LiveScene | null = null
  /** Rings showing load, coloured per station by the scene */
  statusRings = new Map<string, THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>()

  constructor(
    scene: THREE.Scene,
    private model: TwinModel,
    graph: WalkGraph,
    SC: StadiumFit,
    private dotTex: THREE.Texture,
    rnd: Rnd,
  ) {
    scene.add(this.group)
    const add = <T extends THREE.Object3D>(o: T) => (this.group.add(o), o)

    /* gate posts */
    const postGeo = new THREE.CylinderGeometry(2.2, 2.2, 18, 12)
    const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
    for (const g of model.gates) {
      const post = add(new THREE.Mesh(postGeo, postMat))
      post.position.set(g.pos[0], 9, g.pos[1])
    }

    /* stations: a pillar, a load ring and (off the map) an arrow pointing to where the station really is */
    for (const st of model.stations) this.stationMarker(st)

    /* walking streams along OSM footpaths, gate to station */
    for (const r of model.routes) {
      const gate = model.gates.find((g) => g.id === r.gate)!
      const st = model.stations.find((s) => s.code === r.code)!
      const [gx, gz] = gate.pos
      const [dx, dz] = st.pos
      const out: [number, number] = [gx + (gx - SC.x) * 0.12, gz + (gz - SC.z) * 0.12]
      const mid = graph.path(graph.snap(out[0], out[1]), graph.snap(dx, dz))
      const path: [number, number][] = mid ? [[gx, gz], out, ...mid, [dx, dz]] : [[gx, gz], out, [dx, dz]]
      const cum = [0]
      for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]))
      const len = cum[cum.length - 1] || 1
      const lut = new Float32Array(N * 2), perp = new Float32Array(N * 2)
      for (let i = 0, j = 0; i < N; i++) {
        const s = (i / (N - 1)) * len
        while (j < cum.length - 2 && cum[j + 1]! < s) j++
        const seg = cum[j + 1]! - cum[j]! || 1, f = (s - cum[j]!) / seg, a = path[j]!, b = path[j + 1]!
        lut[i * 2] = a[0] + (b[0] - a[0]) * f
        lut[i * 2 + 1] = a[1] + (b[1] - a[1]) * f
        const L2 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        perp[i * 2] = -(b[1] - a[1]) / L2
        perp[i * 2 + 1] = (b[0] - a[0]) / L2
      }
      const off = new Float32Array(ROUTE_DOTS), lat = new Float32Array(ROUTE_DOTS)
      const rank = Array.from({ length: ROUTE_DOTS }, (_, i) => i).sort(() => rnd() - 0.5)
      for (let i = 0; i < ROUTE_DOTS; i++) { off[i] = rnd(); lat[i] = (rnd() - 0.5) * 7 }
      this.routes.push({ id: r.id, gate: r.gate, code: r.code, lut, perp, len, off, lat, rank, phase: rnd() })
    }
    const nW = this.routes.length * ROUTE_DOTS
    this.wPos = new Float32Array(nW * 3)
    const wCol = new Float32Array(nW * 3)
    this.routes.forEach((r, ri) => {
      const st = model.stations.find((s) => s.code === r.code)!
      const col = new THREE.Color(st.color)
      for (let i = 0; i < ROUTE_DOTS; i++) {
        const j = (ri * ROUTE_DOTS + i) * 3, v = 0.8 + rnd() * 0.35
        wCol[j] = col.r * v; wCol[j + 1] = col.g * v; wCol[j + 2] = col.b * v
        this.wPos[j + 1] = -999
      }
    })
    this.wGeo = new THREE.BufferGeometry()
    this.wGeo.setAttribute('position', new THREE.BufferAttribute(this.wPos, 3))
    this.wGeo.setAttribute('color', new THREE.BufferAttribute(wCol, 3))
    const walkers = add(new THREE.Points(this.wGeo, new THREE.PointsMaterial({ size: 7, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, alphaTest: 0.05 })))
    walkers.frustumCulled = false

    /* queue clouds, with the station's holding capacity as a red ring */
    for (const st of model.stations) this.cloud(st, dotTex, rnd)

    /* the crowd inside the stadium */
    const FP = 2400
    this.fPos = new Float32Array(FP * 3)
    this.fY = new Float32Array(FP)
    const { OX, OZ, IX, IZ } = SC
    const ca = Math.cos(SC.ang), sa = Math.sin(SC.ang)
    for (let i = 0; i < FP; i++) {
      const a = rnd() * Math.PI * 2, onPitch = i % 5 === 0
      let lx: number, ly: number, lz: number
      if (onPitch) { lx = (rnd() - 0.5) * 60; lz = -45 + rnd() * 80; ly = 2.2 }
      else {
        const s = 0.04 + rnd() * 0.9, y = s < 0.42 ? 2.2 + (s / 0.42) * 12.8 : 19 + ((s - 0.48) / 0.48) * 21
        lx = Math.cos(a) * (IX + (OX - IX) * s); lz = Math.sin(a) * (IZ + (OZ - IZ) * s); ly = y + 1
      }
      this.fPos[i * 3] = SC.x + lx * ca + lz * sa
      this.fPos[i * 3 + 2] = SC.z - lx * sa + lz * ca
      this.fY[i] = ly
      this.fPos[i * 3 + 1] = -999
    }
    this.fGeo = new THREE.BufferGeometry()
    this.fGeo.setAttribute('position', new THREE.BufferAttribute(this.fPos, 3))
    const fans = add(new THREE.Points(this.fGeo, new THREE.PointsMaterial({ size: 2.8, map: dotTex, color: 0x5b4fb8, transparent: true, depthWrite: false, alphaTest: 0.05 })))
    fans.frustumCulled = false
  }

  private stationMarker(st: TwinStation) {
    const [x, z] = st.pos
    const col = new THREE.Color(st.color)
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 26, 14), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.25 }))
    pillar.position.set(x, 13, z)
    this.group.add(pillar)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(14, 19, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x0aac23, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    )
    ring.position.set(x, 1.9, z)
    this.group.add(ring)
    this.statusRings.set(st.code, ring)
    if (st.offMap) {
      /* a flat arrow on the ground pointing past the edge, to where the station really is */
      const ang = Math.atan2(st.real[1] - z, st.real[0] - x)
      const shape = new THREE.Shape()
      shape.moveTo(0, -9); shape.lineTo(34, -9); shape.lineTo(34, -20); shape.lineTo(58, 0); shape.lineTo(34, 20); shape.lineTo(34, 9); shape.lineTo(0, 9); shape.closePath()
      const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }))
      arrow.position.set(x, 2.2, z)
      arrow.rotation.y = -ang
      this.group.add(arrow)
    }
    if (!st.offMap && (st.mode === 'shuttle_bus' || st.mode === 'public_bus')) {
      const can = new THREE.Mesh(new THREE.BoxGeometry(70, 1.2, 18), mat(0xd9dee5, { roughness: 0.5 }))
      can.position.set(x, 7, z + 26); can.castShadow = true; this.group.add(can)
      for (let i = 0; i < 6; i++) {
        const bus = new THREE.Mesh(new THREE.BoxGeometry(12, 3.4, 2.8), mat(i % 3 ? 0xe9edf2 : 0x2c6fd1, { roughness: 0.5 }))
        bus.position.set(x - 38 + i * 15, 1.9, z + 40); bus.castShadow = true; this.group.add(bus)
      }
    }
    if (!st.offMap && st.mode === 'ehailing') {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(80, 0.4, 26), mat(0xd6cdea))
      pad.position.set(x, 0.9, z + 34); pad.receiveShadow = true; this.group.add(pad)
      for (let i = 0; i < 10; i++) {
        const car = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.6, 2), mat([0xdfe3e8, 0x8a929c, 0x2c3440][i % 3]!, { roughness: 0.5 }))
        car.position.set(x - 36 + i * 8, 1.9, z + 34 + (i % 2 ? 5 : -5)); this.group.add(car)
      }
    }
  }

  private cloud(st: TwinStation, dotTex: THREE.Texture, rnd: Rnd) {
    const [cx, cz] = st.pos
    const color = new THREE.Color(st.color)
    const pos = new Float32Array(CLOUD_DOTS * 3), col = new Float32Array(CLOUD_DOTS * 3)
    for (let i = 0; i < CLOUD_DOTS; i++) {
      const r = 3.1 * Math.sqrt(i + 0.5), a = i * 2.39996
      pos[i * 3] = cx + Math.cos(a) * r; pos[i * 3 + 1] = -999; pos[i * 3 + 2] = cz + Math.sin(a) * r
      const v = 0.75 + rnd() * 0.4
      col[i * 3] = color.r * v; col[i * 3 + 1] = color.g * v; col[i * 3 + 2] = color.b * v
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 6.5, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, alphaTest: 0.05 }))
    pts.frustumCulled = false
    this.group.add(pts)
    let ring: THREE.Mesh | null = null
    if (st.capacity > 0) {
      const r = 3.1 * Math.sqrt(Math.min(CLOUD_DOTS, st.capacity / PEOPLE_PER_DOT))
      ring = new THREE.Mesh(
        new THREE.RingGeometry(r - 1.6, r + 1.6, 128).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xdc3c3d, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
      )
      ring.position.set(cx, 1.3, cz)
      this.group.add(ring)
    }
    this.clouds.set(st.code, { pts, shown: -1, ring, base: null })
  }

  setLive(live: LiveScene) {
    this.live = live
    for (const [code, c] of this.clouds) {
      const n = live.cloudDots[code] || 0
      if (c.ring) (c.ring.material as THREE.MeshBasicMaterial).color.set(live.closed[code] ? 0x7a8490 : 0xdc3c3d)
      if (n === c.shown) continue
      const pa = c.pts.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < CLOUD_DOTS; i++) pa.array[i * 3 + 1] = i < n ? 2.4 : -999
      pa.needsUpdate = true
      c.shown = n
    }
    const FP = this.fY.length
    const fn = Math.round(FP * live.insideShare)
    if (fn !== this.shownFans) {
      for (let i = 0; i < FP; i++) this.fPos[i * 3 + 1] = i < fn ? this.fY[i]! : -999
      this.fGeo.attributes.position!.needsUpdate = true
      this.shownFans = fn
    }
  }

  /** Move the walking dots along their routes; runs every frame */
  animate(dt: number, reduce: boolean) {
    const live = this.live
    for (let ri = 0; ri < this.routes.length; ri++) {
      const r = this.routes[ri]!
      const n = live?.routeDots[r.id] || 0
      if (!reduce) r.phase = (r.phase + dt / Math.max(6, r.len / 32)) % 1
      for (let i = 0; i < ROUTE_DOTS; i++) {
        const j = (ri * ROUTE_DOTS + i) * 3
        if (r.rank[i]! >= n) { this.wPos[j + 1] = -999; continue }
        const u = (r.off[i]! + r.phase) % 1
        const fpos = u * (N - 1), i0 = Math.floor(fpos), i1 = Math.min(N - 1, i0 + 1), fr = fpos - i0
        this.wPos[j] = r.lut[i0 * 2]! + (r.lut[i1 * 2]! - r.lut[i0 * 2]!) * fr + r.perp[i0 * 2]! * r.lat[i]!
        this.wPos[j + 1] = 2.6
        this.wPos[j + 2] = r.lut[i0 * 2 + 1]! + (r.lut[i1 * 2 + 1]! - r.lut[i0 * 2 + 1]!) * fr + r.perp[i0 * 2 + 1]! * r.lat[i]!
      }
    }
    this.wGeo.attributes.position!.needsUpdate = true
  }

  dispose() {
    this.group.parent?.remove(this.group)
    disposeObject(this.group, new Set([this.dotTex]))
  }
}
