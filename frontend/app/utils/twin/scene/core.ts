import * as THREE from 'three'

/** The OpenStreetMap extract: every shape is a flat [x, z, x, z, …] list in metres from `origin` */
export interface OsmData {
  attribution?: string
  origin: [number, number]
  buildings: { p: number[]; h: number; n?: string; st?: unknown }[]
  roads: { c: number; p: number[]; n?: string; b?: unknown }[]
  rail: { p: number[]; b?: unknown }[]
  areas: { k: string; p: number[]; n?: string }[]
  points: { k: string; n: string; ref?: string; c: [number, number] }[]
  places: { n: string; t: string; c: [number, number] }[]
}

/** The stadium bowl fitted to its OSM outline: centre, heading and half axes */
export interface StadiumFit {
  x: number
  z: number
  ang: number
  a: number
  b: number
  /** Bowl radii used for the crowd and heatmap */
  OX: number
  OZ: number
  IX: number
  IZ: number
}

/** Collects clean-up work (listeners, observers, frames) so one call undoes everything */
export class Disposer {
  private fns: (() => void)[] = []
  add(fn: () => void) {
    this.fns.push(fn)
  }
  on<K extends keyof WindowEventMap>(t: Window, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions | boolean): void
  on<K extends keyof DocumentEventMap>(t: Document, type: K, fn: (e: DocumentEventMap[K]) => void, opts?: AddEventListenerOptions | boolean): void
  on<K extends keyof HTMLElementEventMap>(t: HTMLElement | SVGElement | Element, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions | boolean): void
  on(t: EventTarget, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions | boolean) {
    t.addEventListener(type, fn, opts)
    this.add(() => t.removeEventListener(type, fn, opts))
  }
  run() {
    const fns = this.fns.splice(0).reverse()
    for (const fn of fns) {
      try {
        fn()
      } catch (err) {
        console.error(err)
      }
    }
  }
}

/** Seeded random numbers, so every load draws the same trees, windows and crowd */
export function makeRnd(seed = 11) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}
export type Rnd = ReturnType<typeof makeRnd>

export const mat = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0.04, ...o })

export function toV2(p: number[]) {
  const a: THREE.Vector2[] = []
  for (let i = 0; i < p.length; i += 2) a.push(new THREE.Vector2(p[i]!, p[i + 1]!))
  if (a.length > 2 && a[0]!.equals(a[a.length - 1]!)) a.pop()
  return a
}

/** Point in polygon for a flat [x, z, …] ring */
export function pip(x: number, z: number, p: number[]) {
  let ins = false
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i]!, zi = p[i + 1]!, xj = p[j]!, zj = p[j + 1]!
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins
  }
  return ins
}

export function polyArea(v: THREE.Vector2[]) {
  let s = 0
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) s += v[j]!.x * v[i]!.y - v[i]!.x * v[j]!.y
  return Math.abs(s / 2)
}

/** A growing vertex-coloured mesh: thousands of shapes become one draw call */
export class Geo {
  pos: number[] = []
  col: number[] = []
  idx: number[] = []
  n = 0
  v(x: number, y: number, z: number, c: THREE.Color) {
    this.pos.push(x, y, z)
    this.col.push(c.r, c.g, c.b)
    return this.n++
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c)
  }
  mesh(material: THREE.Material) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    return new THREE.Mesh(g, material)
  }
}

export function flatPoly(geo: Geo, v: THREE.Vector2[], y: number, c: THREE.Color) {
  if (v.length < 3) return
  let tris: number[][]
  try {
    tris = THREE.ShapeUtils.triangulateShape(v, [])
  } catch {
    return
  }
  const base = geo.n
  for (const p of v) geo.v(p.x, y, p.y, c)
  for (const t of tris) geo.tri(base + t[0]!, base + t[2]!, base + t[1]!)
}

/** Free the GPU memory behind an object tree: geometries, materials and their textures */
export function disposeObject(root: THREE.Object3D, keep?: Set<THREE.Texture>) {
  root.traverse((o) => {
    const m = o as THREE.Mesh
    m.geometry?.dispose?.()
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []
    for (const mt of mats) {
      for (const v of Object.values(mt)) if (v instanceof THREE.Texture && !keep?.has(v)) v.dispose()
      mt.dispose()
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose()
  })
}

export function hexColor(hex: string) {
  return new THREE.Color(hex)
}

/** A soft round dot for crowd points */
export function makeDotTexture() {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const g = cv.getContext('2d')!
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  gr.addColorStop(0, 'rgba(255,255,255,1)')
  gr.addColorStop(0.45, 'rgba(255,255,255,.9)')
  gr.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
