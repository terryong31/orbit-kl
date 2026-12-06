import * as THREE from 'three'
import { EXTENT, lngLatToLocal, type Origin } from '../geo'
import type { TwinModel } from '../model'
import type { CorridorLoad, LiveScene } from '../live'
import type { Route } from './crowd'
import type { StadiumFit } from './core'
import type { TrafficRoad } from './city'

/* Congestion heatmap on the ground, redrawn from the backend's playback.
   Walkways and plazas: people per m² over about 30 m. Queues are packed at ~1.3 people/m²; walking streams are
   spread along their OSM route on a ~6 m footpath; the stadium counts its two seating tiers.
   Streets: the walking-corridor density the backend reports (green, yellow, red), drawn on the same scale
   so a red corridor reads as Critical. Bands follow Fruin walkway levels of service. */
const HC = 15
const HX0 = EXTENT.x0
const HZ0 = EXTENT.z0
const HW = Math.ceil((EXTENT.x1 - EXTENT.x0) / HC) + 1
const HH = Math.ceil((EXTENT.z1 - EXTENT.z0) / HC) + 1
const HAREA = HC * HC
const HMAX = 1.6
const HN = HW * HH
/** A route sample holds people/N; spreading them over a 15 m cell and reading them on a 6 m footpath */
const WALKWAY = HC / 6
const SAMPLES = 180

/* alpha is lighter than the original dark map: on a pale base the colour carries, and the buildings stay visible */
const HSTOPS: [number, number, number][] = [
  [0, 0x0aac23, 0], [0.04, 0x0aac23, 0], [0.1, 0x0aac23, 0.32], [0.3, 0xfbb315, 0.5],
  [0.7, 0xf18a59, 0.62], [1.1, 0xdc3c3d, 0.72], [1.6, 0xb51a26, 0.8],
]
export const HWORDS: [number, string][] = [[1.1, 'Critical'], [0.7, 'Crowded'], [0.3, 'Busy'], [0.1, 'Moving'], [0, 'Quiet']]

const mkKernel = (sd: number) => {
  const K: number[] = [], R = Math.ceil(sd * 3)
  let s = 0
  for (let d = -R; d <= R; d++) { const w = Math.exp((-d * d) / (2 * sd * sd)); K.push(w); s += w }
  return K.map((w) => w / s)
}
const KPED = mkKernel(1.0)
const KROAD = mkKernel(0.7)

function blur(src: Float32Array, tmp: Float32Array, K: number[]) {
  const R = (K.length - 1) / 2
  for (let j = 0; j < HH; j++) {
    const row = j * HW
    for (let i = 0; i < HW; i++) {
      let s = 0
      for (let d = -R; d <= R; d++) { const ii = i + d; if (ii >= 0 && ii < HW) s += src[row + ii]! * K[d + R]! }
      tmp[row + i] = s
    }
  }
  for (let j = 0; j < HH; j++)
    for (let i = 0; i < HW; i++) {
      let s = 0
      for (let d = -R; d <= R; d++) { const jj = j + d; if (jj >= 0 && jj < HH) s += tmp[jj * HW + i]! * K[d + R]! }
      src[j * HW + i] = s
    }
}

export interface HeatStats {
  peak: number
  at: string
  word: string
  critHa: number
}

/** Road colour by load: unchanged when quiet, then green → amber → red */
const GREEN = new THREE.Color(0x7cc98c), AMBER = new THREE.Color(0xf3b63a), RED = new THREE.Color(0xe0483e)
export function roadColor(load: number, base: THREE.Color, out: THREE.Color) {
  if (load < 0.3) return out.copy(base)
  if (load < 0.7) return out.copy(GREEN).lerp(AMBER, (load - 0.3) / 0.4)
  return out.copy(AMBER).lerp(RED, Math.min(1, (load - 0.7) / 0.4))
}

export class HeatLayer {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private hA = new Float32Array(HN)
  private hB = new Float32Array(HN)
  private hV = new Float32Array(HN)
  private rC = new Float32Array(HN)
  private ctx: CanvasRenderingContext2D
  private img: ImageData
  private tex: THREE.CanvasTexture
  private lut = new Uint8ClampedArray(256 * 4)
  private stadCells: number[] = []
  private places: [string, [number, number]][] = []
  /** Per corridor (station code + path): the grid cells and the traffic roads its path runs along */
  private corridorCache = new Map<string, { cells: number[]; roads: number[] }>()
  private roadLoad: Float32Array

  constructor(
    scene: THREE.Scene,
    private SC: StadiumFit,
    private origin: Origin,
    private roads: TrafficRoad[],
    arena: [number, number],
  ) {
    const cv = document.createElement('canvas')
    cv.width = HW
    cv.height = HH
    this.ctx = cv.getContext('2d')!
    this.img = this.ctx.createImageData(HW, HH)
    this.tex = new THREE.CanvasTexture(cv)
    this.tex.colorSpace = THREE.SRGBColorSpace
    this.tex.generateMipmaps = false
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(HW * HC, HH * HC).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }),
    )
    this.mesh.position.set(HX0 + (HW * HC) / 2, 1.5, HZ0 + (HH * HC) / 2)
    this.mesh.renderOrder = -1
    scene.add(this.mesh)
    for (let i = 0; i < 256; i++) {
      const v = (i / 255) * HMAX
      let k = 0
      while (k < HSTOPS.length - 2 && HSTOPS[k + 1]![0] <= v) k++
      const [v0, c0, a0] = HSTOPS[k]!, [v1, c1, a1] = HSTOPS[k + 1]!
      const f = Math.max(0, Math.min(1, (v - v0) / (v1 - v0)))
      const ch = (x: number, y: number) => Math.round(x + (y - x) * f)
      this.lut[i * 4] = ch((c0 >> 16) & 255, (c1 >> 16) & 255)
      this.lut[i * 4 + 1] = ch((c0 >> 8) & 255, (c1 >> 8) & 255)
      this.lut[i * 4 + 2] = ch(c0 & 255, c1 & 255)
      this.lut[i * 4 + 3] = Math.round((a0 + (a1 - a0) * f) * 255)
    }
    const sCos = Math.cos(SC.ang), sSin = Math.sin(SC.ang)
    const rho = (x: number, z: number) => {
      const dx = x - SC.x, dz = z - SC.z, lx = dx * sCos - dz * sSin, lz = dx * sSin + dz * sCos
      return Math.sqrt((lx / SC.OX) ** 2 + (lz / SC.OZ) ** 2)
    }
    this.stadCells = this.diskCells(SC.x, SC.z, Math.max(SC.OX, SC.OZ) + HC, (x, z) => rho(x, z) <= 1)
    this.roadLoad = new Float32Array(roads.length)
    this.places = [['the stadium', [SC.x, SC.z]], ['Unifi Arena', arena]]
  }

  setModel(model: TwinModel) {
    this.places = [
      ['the stadium', [this.SC.x, this.SC.z]],
      this.places[1]!,
      ...model.gates.map((g) => [g.label, g.pos] as [string, [number, number]]),
      ...model.stations.filter((s) => !s.offMap).map((s) => [s.name, s.pos] as [string, [number, number]]),
    ]
  }

  set visible(v: boolean) {
    this.mesh.visible = v
  }

  private cellOf(x: number, z: number) {
    const i = Math.floor((x - HX0) / HC), j = Math.floor((z - HZ0) / HC)
    return i < 0 || j < 0 || i >= HW || j >= HH ? -1 : j * HW + i
  }

  private hAdd(x: number, z: number, n: number) {
    const fx = (x - HX0) / HC - 0.5, fz = (z - HZ0) / HC - 0.5, i = Math.floor(fx), j = Math.floor(fz)
    if (i < 0 || j < 0 || i >= HW - 1 || j >= HH - 1) return
    const u = fx - i, w = fz - j, k = j * HW + i, hA = this.hA
    hA[k]! += n * (1 - u) * (1 - w)
    hA[k + 1]! += n * u * (1 - w)
    hA[k + HW]! += n * (1 - u) * w
    hA[k + HW + 1]! += n * u * w
  }

  private diskCells(x: number, z: number, r: number, test?: (x: number, z: number) => boolean) {
    const out: number[] = []
    for (let j = Math.max(0, Math.floor((z - r - HZ0) / HC)); j <= Math.min(HH - 1, Math.ceil((z + r - HZ0) / HC)); j++)
      for (let i = Math.max(0, Math.floor((x - r - HX0) / HC)); i <= Math.min(HW - 1, Math.ceil((x + r - HX0) / HC)); i++) {
        const cx = HX0 + (i + 0.5) * HC, cz = HZ0 + (j + 0.5) * HC
        if (test ? test(cx, cz) : (cx - x) ** 2 + (cz - z) ** 2 <= r * r) out.push(j * HW + i)
      }
    return out
  }

  private hDisk(x: number, z: number, n: number, dens: number) {
    if (!(n > 0)) return
    const r = Math.sqrt(n / (Math.PI * dens))
    const cells = r < HC * 0.7 ? [] : this.diskCells(x, z, r)
    if (!cells.length) return this.hAdd(x, z, n)
    const each = n / cells.length
    for (const k of cells) this.hA[k]! += each
  }

  /** Grid cells under a corridor, and the traffic roads within 25 m of it; the path is fixed for a station */
  private corridorInfo(c: CorridorLoad) {
    const p0 = c.path[0]!, pl = c.path[c.path.length - 1]!
    const key = `${c.code}|${c.path.length}|${p0[0]},${p0[1]}|${pl[0]},${pl[1]}`
    let info = this.corridorCache.get(key)
    if (info) return info
    const pts = c.path.map((p) => lngLatToLocal(p, this.origin))
    const cells = new Set<number>()
    const samples: [number, number][] = []
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, z0] = pts[i]!, [x1, z1] = pts[i + 1]!, L = Math.hypot(x1 - x0, z1 - z0)
      for (let d = 0; d <= L; d += 6) {
        const x = x0 + ((x1 - x0) * d) / (L || 1), z = z0 + ((z1 - z0) * d) / (L || 1)
        const k = this.cellOf(x, z)
        if (k >= 0) cells.add(k)
        samples.push([x, z])
      }
    }
    const roads: number[] = []
    /* a 25 m hash of the corridor's samples: a road matches when two of its samples (or its only one) lie within 25 m */
    const G = 25, R2 = G * G
    const hash = new Map<string, [number, number][]>()
    for (const s of samples) {
      const k = `${Math.floor(s[0] / G)},${Math.floor(s[1] / G)}`
      const b = hash.get(k)
      if (b) b.push(s)
      else hash.set(k, [s])
    }
    const near = (x: number, z: number) => {
      const gi = Math.floor(x / G), gj = Math.floor(z / G)
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const b = hash.get(`${gi + di},${gj + dj}`)
          if (b) for (const [sx, sz] of b) if ((x - sx) ** 2 + (z - sz) ** 2 <= R2) return true
        }
      return false
    }
    this.roads.forEach((r, ri) => {
      const need = Math.min(2, r.samples.length)
      let hits = 0
      for (const [rx, rz] of r.samples) if (near(rx, rz) && ++hits >= need) break
      if (hits >= need) roads.push(ri)
    })
    info = { cells: [...cells], roads }
    this.corridorCache.set(key, info)
    return info
  }

  update(live: LiveScene, model: TwinModel, routes: Route[]): HeatStats {
    const hA = this.hA
    hA.fill(0)
    /* the stadium: two seating tiers, so half the crowd per m² of bowl */
    if (this.stadCells.length && live.inside > 0) {
      const each = (live.inside * 0.5) / this.stadCells.length
      for (const k of this.stadCells) hA[k]! += each
    }
    /* walking streams */
    for (const r of routes) {
      const people = live.routePeople[r.id] || 0
      if (!(people > 0)) continue
      const per = (people * WALKWAY) / SAMPLES
      for (let i = 0; i < SAMPLES; i++) this.hAdd(r.lut[i * 2]!, r.lut[i * 2 + 1]!, per)
    }
    /* queues, packed around each station */
    for (const st of model.stations) this.hDisk(st.pos[0], st.pos[1], live.queue[st.code] || 0, 1.3)
    blur(hA, this.hB, KPED)

    /* streets: corridor density */
    const rC = this.rC
    rC.fill(0)
    this.roadLoad.fill(0)
    let maxLoad = 0
    for (const c of live.corridors) {
      if (!(c.load > 0)) continue
      const info = this.corridorInfo(c)
      for (const k of info.cells) if (c.load > rC[k]!) rC[k] = c.load
      for (const ri of info.roads) if (c.load > this.roadLoad[ri]!) this.roadLoad[ri] = c.load
      maxLoad = Math.max(maxLoad, c.load)
    }
    blur(rC, this.hB, KROAD)
    for (let i = 0; i < HN; i++) rC[i] = Math.min(maxLoad, rC[i]! * 1.25)
    this.roads.forEach((r, ri) => roadColor(this.roadLoad[ri]!, r.base, r.m.material.color))

    let peak = 0, pk = 0, crit = 0
    const px = this.img.data
    for (let i = 0; i < HN; i++) {
      const v = hA[i]! / HAREA + rC[i]!
      this.hV[i] = v
      if (v > peak) { peak = v; pk = i }
      if (v >= 1.1) crit++
      const li = Math.min(255, Math.round((v / HMAX) * 255)) * 4, o = i * 4
      px[o] = this.lut[li]!; px[o + 1] = this.lut[li + 1]!; px[o + 2] = this.lut[li + 2]!; px[o + 3] = this.lut[li + 3]!
    }
    this.ctx.putImageData(this.img, 0, 0)
    this.tex.needsUpdate = true
    const x = HX0 + ((pk % HW) + 0.5) * HC, z = HZ0 + (Math.floor(pk / HW) + 0.5) * HC
    let best = '', bd = 1e18
    for (const [n, c] of this.places) { const d = (c[0] - x) ** 2 + (c[1] - z) ** 2; if (d < bd) { bd = d; best = n } }
    return { peak, at: best, word: HWORDS.find((h) => peak >= h[0])![1], critHa: (crit * HAREA) / 10000 }
  }

  /** Crowding at a spot: the highest heatmap value within about 20 m */
  heatAt(x: number, z: number) {
    const i = Math.floor((x - HX0) / HC), j = Math.floor((z - HZ0) / HC)
    let m = 0
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj
        if (ii >= 0 && jj >= 0 && ii < HW && jj < HH) m = Math.max(m, this.hV[jj * HW + ii]!)
      }
    return m
  }

  dispose() {
    this.tex.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
