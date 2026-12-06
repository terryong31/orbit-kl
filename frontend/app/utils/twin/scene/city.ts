import * as THREE from 'three'
import { Geo, flatPoly, mat, pip, polyArea, toV2, type OsmData, type Rnd, type StadiumFit } from './core'

export interface TrafficRoad {
  m: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  /** Points along the road, for matching it to the backend's walking corridors */
  samples: [number, number][]
  base: THREE.Color
}

export interface City {
  ground: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  trafficRoads: TrafficRoad[]
  SC: StadiumFit
  stadiumPoly: number[] | null
  arena: [number, number]
  bldMat: THREE.MeshStandardMaterial
  finMat: THREE.MeshStandardMaterial
  glow: THREE.PointLight
  nightPts: [THREE.Points | THREE.LineSegments, number][]
  nightU: { value: number }
}

const ROAD_W = [22, 16, 13, 10, 7, 5, 2.4]
const ROAD_Y = [0.66, 0.62, 0.6, 0.58, 0.5, 0.46, 0.7]
/* light map dress: white streets on a pale ground, like a light basemap; footpaths a shade darker so they read */
const ROAD_C = [0xffffff, 0xffffff, 0xfdfdfe, 0xfbfcfd, 0xf6f8fa, 0xf2f4f7, 0xc9d1db]

function ribbon(geo: Geo, p: number[], w: number, y: number, c: THREE.Color, bridge: unknown) {
  for (let i = 0; i + 3 < p.length; i += 2) {
    const x0 = p[i]!, z0 = p[i + 1]!, x1 = p[i + 2]!, z1 = p[i + 3]!
    const L = Math.hypot(x1 - x0, z1 - z0)
    if (L < 0.01) continue
    const nx = (-(z1 - z0) / L) * (w / 2), nz = ((x1 - x0) / L) * (w / 2), yy = bridge ? y + 9 : y
    const a = geo.v(x0 + nx, yy, z0 + nz, c), b = geo.v(x0 - nx, yy, z0 - nz, c)
    const d = geo.v(x1 + nx, yy, z1 + nz, c), e = geo.v(x1 - nx, yy, z1 - nz, c)
    geo.tri(a, d, b)
    geo.tri(b, d, e)
    if (w >= 7) {
      const m = geo.v(x1, yy, z1, c), k = 8, r0 = geo.n
      for (let j = 0; j < k; j++) geo.v(x1 + (Math.cos((j / k) * 6.283) * w) / 2, yy, z1 + (Math.sin((j / k) * 6.283) * w) / 2, c)
      for (let j = 0; j < k; j++) geo.tri(m, r0 + ((j + 1) % k), r0 + j)
    }
  }
}

/** The stadium outline in the extract, and the bowl fitted to it */
export function fitStadium(D: OsmData) {
  const stad = D.areas.find((a) => a.k === 'st' && /Nasional/i.test(a.n || '')) || D.buildings.find((b) => /Nasional/i.test(b.n || ''))
  const poly = stad ? stad.p : null
  let SC = { x: 0, z: 0, ang: 0, a: 150, b: 125 }
  if (poly) {
    const v = toV2(poly)
    let cx = 0, cz = 0
    for (const p of v) { cx += p.x; cz += p.y }
    cx /= v.length; cz /= v.length
    let sxx = 0, szz = 0, sxz = 0
    for (const p of v) { const dx = p.x - cx, dz = p.y - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz }
    const th = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(th), uz = Math.sin(th)
    let a = 0, b = 0
    for (const p of v) {
      const dx = p.x - cx, dz = p.y - cz
      a = Math.max(a, Math.abs(dx * ux + dz * uz))
      b = Math.max(b, Math.abs(-dx * uz + dz * ux))
    }
    SC = { x: cx, z: cz, ang: Math.atan2(ux, uz), a, b }
  }
  const OX = SC.b * 0.95, OZ = SC.a * 0.95
  const fit: StadiumFit = { ...SC, OX, OZ, IX: Math.min(60, OX * 0.5), IZ: Math.min(104, OZ * 0.7) }
  return { poly, SC: fit }
}

/** Ground, land use, roads, the stadium, buildings, night lights, trees and the LRT, all from OpenStreetMap */
export function buildCity(scene: THREE.Scene, D: OsmData, rnd: Rnd): City {
  const add = <T extends THREE.Object3D>(m: T, cast = true, recv = true) => {
    m.castShadow = cast
    m.receiveShadow = recv
    scene.add(m)
    return m
  }
  const nightU = { value: 0 }
  const nightPts: City['nightPts'] = []

  /* ground and land use */
  const ground = add(new THREE.Mesh(new THREE.PlaneGeometry(26000, 26000).rotateX(-Math.PI / 2), mat(0xe6eaee, { roughness: 1 })), false, true)
  {
    const style: Record<string, [number, number]> = {
      r: [0xe1e5ea, 0.08], c: [0xe5e2e8, 0.09], sc: [0xe9e4dc, 0.1], g: [0xcfe5cd, 0.12],
      w: [0xb5d3ea, 0.14], e: [0xe7def2, 0.16], p: [0xd9dee5, 0.2], s: [0xc5e2c4, 0.22],
    }
    const geo = new Geo(), c = new THREE.Color()
    for (const a of D.areas) {
      const st = style[a.k]
      if (!st) continue
      c.setHex(st[0])
      flatPoly(geo, toV2(a.p), st[1], c)
    }
    add(geo.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })), false, true)
    for (const a of D.areas)
      if (a.k === 'e') {
        const pts = toV2(a.p).map((p) => new THREE.Vector3(p.x, 0.5, p.y))
        scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xb38ed8, transparent: true, opacity: 0.8 })))
      }
  }

  /* roads; the major ones near the stadium change colour with the walking corridors on them */
  const trafficRoads: TrafficRoad[] = []
  {
    const geo = new Geo(), c = new THREE.Color()
    for (const r of D.roads) {
      let mind = 1e9
      for (let i = 0; i < r.p.length; i += 2) mind = Math.min(mind, Math.hypot(r.p[i]!, r.p[i + 1]!))
      if (r.c <= 3 && mind < 1300) {
        const g2 = new Geo()
        c.setHex(0xffffff)
        ribbon(g2, r.p, ROAD_W[r.c]!, ROAD_Y[r.c]! + 0.02, c, r.b)
        const m = g2.mesh(new THREE.MeshStandardMaterial({ color: ROAD_C[r.c], roughness: 0.9 })) as TrafficRoad['m']
        m.receiveShadow = true
        scene.add(m)
        const samples: [number, number][] = []
        for (let i = 0; i + 3 < r.p.length; i += 2) {
          const x0 = r.p[i]!, z0 = r.p[i + 1]!, x1 = r.p[i + 2]!, z1 = r.p[i + 3]!, L = Math.hypot(x1 - x0, z1 - z0)
          for (let d = 0; d < L; d += 15) samples.push([x0 + ((x1 - x0) * d) / L, z0 + ((z1 - z0) * d) / L])
        }
        samples.push([r.p[r.p.length - 2]!, r.p[r.p.length - 1]!])
        trafficRoads.push({ m, samples, base: new THREE.Color(ROAD_C[r.c]) })
      } else {
        c.setHex(ROAD_C[r.c]!)
        ribbon(geo, r.p, ROAD_W[r.c]!, ROAD_Y[r.c]!, c, r.b)
      }
    }
    add(geo.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })), false, true)
  }

  /* stadium fitted to its OpenStreetMap outline */
  const { poly: stadiumPoly, SC } = fitStadium(D)
  const { OX, OZ, IX, IZ } = SC
  let finMat!: THREE.MeshStandardMaterial
  const stad = new THREE.Group()
  stad.position.set(SC.x, 0, SC.z)
  stad.rotation.y = SC.ang
  scene.add(stad)
  const sweep = (prof: [number, number, number][], inA: [number, number], outA: [number, number], seg: number) => {
    const geo = new Geo(), c = new THREE.Color()
    for (let j = 0; j < prof.length - 1; j++) {
      c.setHex(prof[j]![2])
      const base = geo.n
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a)
        for (const [s, y] of [prof[j]!, prof[j + 1]!]) geo.v(ca * (inA[0] + (outA[0] - inA[0]) * s), y, sa * (inA[1] + (outA[1] - inA[1]) * s), c)
      }
      for (let i = 0; i < seg; i++) {
        const a = base + i * 2
        geo.tri(a, a + 2, a + 1)
        geo.tri(a + 1, a + 2, a + 3)
      }
    }
    return geo
  }
  const prof: [number, number, number][] = []
  {
    const riser = 0x9aa4b2, seatL = 0x6f8cbc, seatU = 0x7f9ac6
    prof.push([0, 0, 0xb6bec9])
    let s = 0, y = 2.2
    for (let i = 0; i < 12; i++) { prof.push([s, y, seatL]); s += 0.42 / 12; prof.push([s, y, riser]); y += 12.8 / 12 }
    prof.push([s, y, 0xa9b2be]); prof.push([0.48, y, 0xa3acb9]); y = 19; s = 0.48
    for (let i = 0; i < 16; i++) { prof.push([s, y, seatU]); s += 0.48 / 16; prof.push([s, y, riser]); y += 21 / 16 }
    prof.push([s, y, 0xb6bec9]); prof.push([1, 41, 0xd5dae1]); prof.push([1, 0, 0])
  }
  const bowl = sweep(prof, [IX, IZ], [OX, OZ], 180).mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }))
  bowl.castShadow = bowl.receiveShadow = true
  stad.add(bowl)
  const RIX = OX * 0.56, RIZ = OZ * 0.76, ROX = SC.b * 1.02, ROZ = SC.a * 1.02
  const roof = sweep([[0, 50, 0xeef2f6], [1, 44, 0]], [RIX, RIZ], [ROX, ROZ], 160).mesh(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
  )
  roof.castShadow = true
  stad.add(roof)
  {
    const ringPts = (rx: number, rz: number, y: number) =>
      Array.from({ length: 128 }, (_, i) => { const a = (i / 128) * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * rx, y, Math.sin(a) * rz) })
    stad.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ringPts(RIX, RIZ, 50), true), 256, 1.8, 8, true), new THREE.MeshStandardMaterial({ color: 0xfff3dc, emissive: 0xffe2b0, emissiveIntensity: 1.8 })))
    const o = new THREE.Object3D()
    const rib = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 1.6, 1), mat(0xb8c0ca, { metalness: 0.4, roughness: 0.4 }), 72)
    finMat = mat(0xc6ccd4, { roughness: 0.7, emissive: 0x7566ff, emissiveIntensity: 0 })
    const fin = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 44, 4), finMat, 104)
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2
      const p0 = new THREE.Vector3(Math.cos(a) * RIX, 49.1, Math.sin(a) * RIZ), p1 = new THREE.Vector3(Math.cos(a) * ROX, 43.1, Math.sin(a) * ROZ)
      o.position.copy(p0).add(p1).multiplyScalar(0.5); o.lookAt(p1); o.scale.set(1, 1, p0.distanceTo(p1)); o.updateMatrix(); rib.setMatrixAt(i, o.matrix)
    }
    for (let i = 0; i < 104; i++) {
      const a = (i / 104) * Math.PI * 2
      o.position.set(Math.cos(a) * (OX + 3), 22, Math.sin(a) * (OZ + 3)); o.scale.set(1, 1, 1)
      o.lookAt(o.position.x + Math.cos(a) / OX, 22, o.position.z + Math.sin(a) / OZ); o.updateMatrix(); fin.setMatrixAt(i, o.matrix)
    }
    rib.castShadow = fin.castShadow = true
    stad.add(rib, fin)
    const L = 84.39
    const shape = (r: number) => { const s = new THREE.Shape(); s.absarc(0, L / 2, r, 0, Math.PI, false); s.absarc(0, -L / 2, r, Math.PI, Math.PI * 2, false); s.closePath(); return s }
    const apron = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), mat(0xc4cbd4))
    apron.scale.set(IX + 2, 1, IZ + 2); apron.position.y = 0.8; apron.receiveShadow = true; stad.add(apron)
    const ts = shape(47.5); ts.holes.push(shape(36.5))
    const track = new THREE.Mesh(new THREE.ShapeGeometry(ts, 48).rotateX(-Math.PI / 2), mat(0xa94e39)); track.position.y = 1.1; track.receiveShadow = true; stad.add(track)
    const inf = new THREE.Mesh(new THREE.ShapeGeometry(shape(36.5), 48).rotateX(-Math.PI / 2), mat(0x2b5c34)); inf.position.y = 1.0; stad.add(inf)
    const cv = document.createElement('canvas'); cv.width = 544; cv.height = 840
    const g2 = cv.getContext('2d')!, u = 8
    for (let i = 0; i < 14; i++) { g2.fillStyle = i % 2 ? '#3a8546' : '#347a3f'; g2.fillRect(0, i * 60, 544, 60) }
    g2.strokeStyle = 'rgba(255,255,255,.9)'; g2.lineWidth = 2.5; g2.strokeRect(2, 2, 540, 836)
    g2.beginPath(); g2.moveTo(0, 420); g2.lineTo(544, 420); g2.stroke(); g2.beginPath(); g2.arc(272, 420, 9.15 * u, 0, 7); g2.stroke()
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8
    const pitch = new THREE.Mesh(new THREE.PlaneGeometry(68, 105).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }))
    pitch.position.y = 1.2; pitch.receiveShadow = true; stad.add(pitch)
    const stage = new THREE.Mesh(new THREE.BoxGeometry(46, 10, 14), mat(0x15181d)); stage.position.set(0, 5, 46); stage.castShadow = true; stad.add(stage)
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(36, 12), new THREE.MeshBasicMaterial({ color: 0x7fb2ff, toneMapped: false }))
    scr.position.set(0, 18, 38.8); scr.rotation.y = Math.PI; stad.add(scr)
  }
  const glow = new THREE.PointLight(0xffe2b5, 2.2, 340, 0)
  glow.position.set(SC.x, 46, SC.z)
  scene.add(glow)

  /* landmark buildings: floodlit facades and LED outlines after dark */
  const LMK: [RegExp | [number, number], number][] = [
    [/Unifi Arena/i, 0x4fd2ff], [/^SP17 Bukit Jalil/i, 0x5aa8ff], [/^SP18 Sri Petaling/i, 0xff9150],
    [/Endah Parade|Pinnacle Mall|Plaza Serdang Raya/i, 0xffbf73],
    [/^MIMOS$|Wisma Standard Chartered|The Link 2|Majlis Sukan Negara|National Squash|IRIS Corporation/i, 0x7fa6e6],
    [[953, -120], 0xa77be8], [[-405, -438], 0x8fb8e8], [[-446, -567], 0x7fa6e6],
  ]
  const keyOf = (b: OsmData['buildings'][number]) => {
    for (const [k, c] of LMK) if (k instanceof RegExp ? k.test(b.n || '') : pip(k[0], k[1], b.p)) return c
    return null
  }
  const LK = { pos: [] as number[], col: [] as number[], em: [] as number[], idx: [] as number[], n: 0 }
  const LL = { pos: [] as number[], col: [] as number[] }
  const eC = new THREE.Color()
  const lv = (x: number, y: number, z: number, c: THREE.Color, s: number) => {
    LK.pos.push(x, y, z); LK.col.push(c.r, c.g, c.b); LK.em.push(eC.r * s, eC.g * s, eC.b * s)
    return LK.n++
  }
  const landmark = (v: THREE.Vector2[], y0: number, h: number, c: THREE.Color, em: number) => {
    eC.setHex(em)
    for (let i = 0; i < v.length; i++) {
      const p0 = v[i]!, p1 = v[(i + 1) % v.length]!
      const a = lv(p0.x, y0, p0.y, c, 1.05), b = lv(p1.x, y0, p1.y, c, 1.05), d = lv(p1.x, y0 + h, p1.y, c, 0.22), e = lv(p0.x, y0 + h, p0.y, c, 0.22)
      LK.idx.push(a, b, d, a, d, e)
      for (const [q, y, s] of [[p0, y0 + h + 0.4, 1.7], [p1, y0 + h + 0.4, 1.7], [p0, y0 + 0.6, 0.8], [p1, y0 + 0.6, 0.8]] as const) {
        LL.pos.push(q.x, y, q.y); LL.col.push(eC.r * s, eC.g * s, eC.b * s)
      }
    }
    let tris: number[][]
    try { tris = THREE.ShapeUtils.triangulateShape(v, []) } catch { return }
    const base = LK.n, tc = c.clone().offsetHSL(0, 0, 0.07)
    for (const q of v) lv(q.x, y0 + h, q.y, tc, 0.12)
    for (const t of tris) LK.idx.push(base + t[0]!, base + t[2]!, base + t[1]!)
  }

  /* buildings from OpenStreetMap, extruded */
  let bldMat: THREE.MeshStandardMaterial
  {
    const geo = new Geo(), wall = new THREE.Color(), top = new THREE.Color(), lo = new THREE.Color(0xe3e7ec), hi = new THREE.Color(0xb3bdca)
    for (const b of D.buildings) {
      if ((b.st && !/Unifi Arena/i.test(b.n || '')) || /Nasional/i.test(b.n || '')) continue
      const v = toV2(b.p)
      if (v.length < 3) continue
      let cx = 0, cz = 0
      for (const p of v) { cx += p.x; cz += p.y }
      cx /= v.length; cz /= v.length
      if (stadiumPoly && pip(cx, cz, stadiumPoly)) continue
      let h = b.h, y0 = 0
      if (/Unifi Arena/i.test(b.n || '')) h = Math.max(h, 30)
      if (/SP17|Bukit Jalil$/i.test(b.n || '') && h <= 8) { y0 = 13; h = 3 }
      wall.copy(lo).lerp(hi, Math.min(1, (h + y0) / 140))
      top.copy(wall).offsetHSL(0, 0, 0.07)
      const kc = keyOf(b)
      if (kc != null) { landmark(v, y0, h, wall.clone().offsetHSL(0, 0, 0.06), kc); continue }
      for (let i = 0; i < v.length; i++) {
        const p0 = v[i]!, p1 = v[(i + 1) % v.length]!
        const a = geo.v(p0.x, y0, p0.y, wall), bb = geo.v(p1.x, y0, p1.y, wall), c = geo.v(p1.x, y0 + h, p1.y, wall), d = geo.v(p0.x, y0 + h, p0.y, wall)
        geo.tri(a, bb, c); geo.tri(a, c, d)
      }
      flatPoly(geo, v, y0 + h, top)
    }
    bldMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, emissive: 0x1c1810, emissiveIntensity: 0 })
    const m = geo.mesh(bldMat)
    m.castShadow = true; m.receiveShadow = true; scene.add(m)
    const lg = new THREE.BufferGeometry()
    lg.setAttribute('position', new THREE.Float32BufferAttribute(LK.pos, 3))
    lg.setAttribute('color', new THREE.Float32BufferAttribute(LK.col, 3))
    lg.setAttribute('aEm', new THREE.Float32BufferAttribute(LK.em, 3))
    lg.setIndex(LK.idx); lg.computeVertexNormals()
    const lm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide })
    lm.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = nightU
      sh.vertexShader = 'attribute vec3 aEm;\nvarying vec3 vEm;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vEm = aEm;')
      sh.fragmentShader = 'uniform float uNight;\nvarying vec3 vEm;\n' + sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive + vEm * uNight;')
    }
    const lmesh = new THREE.Mesh(lg, lm); lmesh.castShadow = lmesh.receiveShadow = true; scene.add(lmesh)
    const eg = new THREE.BufferGeometry()
    eg.setAttribute('position', new THREE.Float32BufferAttribute(LL.pos, 3))
    eg.setAttribute('color', new THREE.Float32BufferAttribute(LL.col, 3))
    const edges = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending }))
    scene.add(edges); nightPts.push([edges, 1])
  }

  /* lit windows and street lamps, visible after dark */
  {
    const pos: number[] = [], col: number[] = [], warm = new THREE.Color(0xffd9a0), cool = new THREE.Color(0xd6e6ff), MAX = 9000
    for (const b of D.buildings) {
      if (pos.length / 3 >= MAX || b.h < 14 || b.st || /Nasional/i.test(b.n || '')) continue
      const v = toV2(b.p)
      if (v.length < 3) continue
      let per = 0
      for (let i = 0; i < v.length; i++) per += v[i]!.distanceTo(v[(i + 1) % v.length]!)
      const n = Math.min(60, Math.round((per * b.h) / 260))
      for (let k = 0; k < n; k++) {
        const i = Math.floor(rnd() * v.length), a = v[i]!, c2 = v[(i + 1) % v.length]!, f = rnd()
        pos.push(a.x + (c2.x - a.x) * f, 3 + rnd() * (b.h - 5), a.y + (c2.y - a.y) * f)
        const c = rnd() < 0.7 ? warm : cool, s = 0.55 + rnd() * 0.45
        col.push(c.r * s, c.g * s, c.b * s)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.4, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }))
    scene.add(pts); nightPts.push([pts, 0.95])
    const lp: number[] = []
    for (const r of D.roads) {
      if (r.c > 3) continue
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const x0 = r.p[i]!, z0 = r.p[i + 1]!, x1 = r.p[i + 2]!, z1 = r.p[i + 3]!, L = Math.hypot(x1 - x0, z1 - z0)
        if (Math.hypot(x0, z0) > 1700) continue
        for (let d = 0; d < L; d += 42) lp.push(x0 + ((x1 - x0) * d) / L, r.b ? 17 : 8, z0 + ((z1 - z0) * d) / L)
      }
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3))
    const lamps = new THREE.Points(lg, new THREE.PointsMaterial({ size: 7, color: 0xffb35c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }))
    scene.add(lamps); nightPts.push([lamps, 0.9])
  }

  /* trees inside green areas */
  {
    const geo = new THREE.ConeGeometry(4.2, 12, 7).translate(0, 6, 0), MAX = 3500
    const im = new THREE.InstancedMesh(geo, mat(0xffffff, { roughness: 0.9 }), MAX), o = new THREE.Object3D(), c = new THREE.Color()
    let n = 0
    for (const a of D.areas) {
      if (a.k !== 'g' || n >= MAX) continue
      const v = toV2(a.p), ar = polyArea(v)
      if (ar < 1500) continue
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
      for (const p of v) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y) }
      const want = Math.min(140, ar / 650)
      for (let k = 0, tries = 0; k < want && tries < want * 6 && n < MAX; tries++) {
        const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0)
        if (!pip(x, z, a.p) || (stadiumPoly && pip(x, z, stadiumPoly))) continue
        const s = 0.7 + rnd() * 0.8
        o.position.set(x, 0, z); o.scale.set(s, s * (0.8 + rnd() * 0.5), s); o.rotation.y = rnd() * 6; o.updateMatrix()
        im.setMatrixAt(n, o.matrix); im.setColorAt(n, c.setHSL(0.31 + rnd() * 0.06, 0.34, 0.42 + rnd() * 0.08)); n++; k++
      }
    }
    im.count = n; im.castShadow = true; im.receiveShadow = true; scene.add(im)
  }

  /* LRT viaduct and the two stadium stations (their structures are in OSM; the queues come from the backend) */
  {
    const gm = mat(0x9aa1ab, { roughness: 0.6 }), pm = mat(0x6f7782)
    const beamGeo = new THREE.BoxGeometry(1, 2.2, 1), pierGeo = new THREE.CylinderGeometry(1.5, 1.8, 11, 8)
    for (const r of D.rail) {
      const y = r.b ? 11 : 1.2
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const x0 = r.p[i]!, z0 = r.p[i + 1]!, x1 = r.p[i + 2]!, z1 = r.p[i + 3]!, len = Math.hypot(x1 - x0, z1 - z0)
        if (len < 0.5) continue
        const beam = add(new THREE.Mesh(beamGeo, gm))
        beam.scale.set(len + 0.4, 1, r.b ? 8 : 4)
        beam.position.set((x0 + x1) / 2, y, (z0 + z1) / 2)
        beam.rotation.y = -Math.atan2(z1 - z0, x1 - x0)
        if (r.b) for (let d = 15; d < len; d += 35) { const p = add(new THREE.Mesh(pierGeo, pm)); p.position.set(x0 + ((x1 - x0) * d) / len, 5.5, z0 + ((z1 - z0) * d) / len) }
      }
    }
    for (const name of ['Bukit Jalil LRT', 'Sri Petaling LRT']) {
      const pt = D.points.find((p) => p.k === 'station' && p.n === name)
      if (!pt) continue
      const [x, z] = pt.c
      let best = 1e9, ang = 0
      for (const r of D.rail)
        for (let i = 0; i + 3 < r.p.length; i += 2) {
          const mx = (r.p[i]! + r.p[i + 2]!) / 2, mz = (r.p[i + 1]! + r.p[i + 3]!) / 2, d = Math.hypot(mx - x, mz - z)
          if (d < best) { best = d; ang = -Math.atan2(r.p[i + 3]! - r.p[i + 1]!, r.p[i + 2]! - r.p[i]!) }
        }
      const grp = new THREE.Group(); grp.position.set(x, 0, z); grp.rotation.y = ang; scene.add(grp)
      const plat = new THREE.Mesh(new THREE.BoxGeometry(110, 3, 20), mat(0x8a929c)); plat.position.y = 12.5; grp.add(plat)
      const rf = new THREE.Mesh(new THREE.BoxGeometry(116, 1.4, 24), mat(0xd9dee5, { roughness: 0.5 })); rf.position.y = 21; grp.add(rf)
      grp.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true } })
    }
  }

  const arenaPlace = D.places.find((p) => /Unifi Arena/i.test(p.n))
  return {
    ground, trafficRoads, SC, stadiumPoly, arena: arenaPlace ? arenaPlace.c : [248, 89],
    bldMat, finMat, glow, nightPts, nightU,
  }
}
