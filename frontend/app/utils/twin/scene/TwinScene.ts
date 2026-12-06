import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import type { LiveSnapshot } from '~/composables/usePlanModel'
import { EXTENT, type Origin } from '../geo'
import { mapKeysActive } from '../keys'
import type { LiveScene } from '../live'
import type { TwinModel } from '../model'
import type { Sky } from '../sky'
import { Disposer, disposeObject, makeDotTexture, makeRnd, type OsmData } from './core'
import { buildCity, type City } from './city'
import { CrowdLayer, WalkGraph } from './crowd'
import { HeatLayer, type HeatStats } from './heat'
import { TagLayer } from './tags'
import { applyEnv } from './env'

/** Elements of the overlay the scene drives directly every frame (no Vue reactivity at 60 fps) */
export interface TwinUi {
  stage: HTMLElement
  host: HTMLElement
  nav: HTMLElement
  compass: HTMLElement
  needle: SVGElement
  tilt: HTMLInputElement
  tiltRead: HTMLElement
  twoD: HTMLElement
  twoDTxt: HTMLElement
}

export interface TwinCallbacks {
  /** A tag or place was clicked: fly there; station ids start with "st-" */
  onPick: (id: string) => void
  /** The camera is now on this preset view (or none, after free movement or a double-click) */
  onView: (id: string | null) => void
  onHeat: (stats: HeatStats) => void
  onState: (s: { heat: boolean; spin: boolean }) => void
  /** "?" toggles the controls help, Escape closes it */
  onHelp: (action: 'toggle' | 'close') => void
}

type Act = 'rotL' | 'rotR' | 'tiltUp' | 'tiltDn' | 'zIn' | 'zOut' | 'fwd' | 'back' | 'left' | 'right' | 'up' | 'down'
const KEY: Record<string, Act> = {
  w: 'fwd', arrowup: 'fwd', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right',
  q: 'rotL', e: 'rotR', r: 'tiltUp', f: 'tiltDn', '=': 'zIn', '+': 'zIn', '-': 'zOut', _: 'zOut', pageup: 'up', pagedown: 'down',
}
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const clampN = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export class TwinScene {
  private d = new Disposer()
  private renderer: THREE.WebGLRenderer
  private labels: CSS2DRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(38, 1, 10, 16000)
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private controls: OrbitControls
  private hemi: THREE.HemisphereLight
  private sun: THREE.DirectionalLight
  private moon: THREE.DirectionalLight
  private city: City
  private graph: WalkGraph
  private heat: HeatLayer
  private dotTex = makeDotTexture()
  private crowd: CrowdLayer | null = null
  private tags: TagLayer | null = null
  private model: TwinModel | null = null
  private live: LiveScene | null = null
  private sky: Sky | null = null
  private envT: number | null = null
  private envTarget = 23 * 60
  private heatOn = true
  private heatDirty = true
  private heatWait = 0
  private spinOn: boolean
  private reduce: boolean
  private raf = 0
  private clock = new THREE.Clock()
  private tween: { t: number; p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 } | null = null
  private lastTouch = performance.now()
  private held = new Set<Act>()
  private headingTo: number | null = null
  private phiTo: number | null = null
  private last3D = 0.85
  private tiltDrag = false
  private pointerInside = false
  private sph = new THREE.Spherical()
  private off = new THREE.Vector3()
  private fwd = new THREE.Vector3()
  private rgt = new THREE.Vector3()
  private views: Record<string, [THREE.Vector3, THREE.Vector3]> = {}

  constructor(
    private ui: TwinUi,
    D: OsmData,
    private origin: Origin,
    private cb: TwinCallbacks,
  ) {
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.spinOn = !this.reduce
    const rnd = makeRnd(11)

    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true }))
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1
    ui.host.appendChild(renderer.domElement)
    this.labels = new CSS2DRenderer()
    this.labels.domElement.className = 'labels'
    ui.host.appendChild(this.labels.domElement)

    const scene = this.scene
    scene.background = new THREE.Color(0xe9eef3)
    scene.fog = new THREE.Fog(0xe9eef3, 2200, 5200)
    /* night glow: a bloom pass that only runs after dark */
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
    this.composer.addPass(new RenderPass(scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.6, 0.78)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    const controls = (this.controls = new OrbitControls(this.camera, renderer.domElement))
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = 1.42
    controls.minDistance = 60
    controls.maxDistance = 3800
    controls.screenSpacePanning = false
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }
    controls.autoRotateSpeed = 0.28
    controls.zoomToCursor = true
    controls.minPolarAngle = 0
    controls.rotateSpeed = 0.7

    this.hemi = new THREE.HemisphereLight(0xaabcdc, 0x1f241c, 1.2)
    scene.add(this.hemi)
    this.moon = new THREE.DirectionalLight(0x9bb0d8, 0)
    this.moon.position.set(800, 1400, -900)
    scene.add(this.moon)
    const sun = (this.sun = new THREE.DirectionalLight(0xe4ebff, 1.8))
    sun.position.set(-900, 1300, 500)
    sun.target.position.set(0, 0, -200)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    Object.assign(sun.shadow.camera, { left: -1700, right: 1700, top: 1700, bottom: -1700, near: 100, far: 5200 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.bias = -0.0004
    scene.add(sun, sun.target)

    this.city = buildCity(scene, D, rnd)
    this.graph = new WalkGraph(D)
    this.heat = new HeatLayer(scene, this.city.SC, origin, this.city.trafficRoads, this.city.arena)

    const SC = this.city.SC
    this.views = {
      overview: [V3(1050, 950, 820), V3(-60, 0, -260)],
      stadium: [V3(SC.x + 330, 240, SC.z + 330), V3(SC.x, 10, SC.z)],
      arena: this.viewAt(this.city.arena, 300),
      top: [V3(-40, 3200, -239), V3(-40, 0, -240)],
    }
    this.camera.position.copy(this.views.overview![0])
    controls.target.copy(this.views.overview![1])

    this.bindNavigation()
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(ui.host)
    this.d.add(() => ro.disconnect())
    this.resize()
    this.raf = requestAnimationFrame(this.frame)
    this.d.add(() => cancelAnimationFrame(this.raf))
  }

  /* ---------------- data in ---------------- */

  /** Stations, gates and routes of a run; rebuilt when the run changes (a what-if can add stations) */
  setModel(model: TwinModel) {
    this.crowd?.dispose()
    this.tags?.dispose()
    this.model = model
    this.crowd = new CrowdLayer(this.scene, model, this.graph, this.city.SC, this.dotTex, makeRnd(29))
    this.tags = new TagLayer(this.scene, model, this.city.SC, this.city.arena, (id) => this.cb.onPick(id), (e) => this.forwardWheel(e))
    this.heat.setModel(model)
    for (const st of model.stations) this.views[`st-${st.code}`] = this.viewAt(st.pos, 300)
    for (const g of model.gates) this.views[`gate-${g.id}`] = this.viewAt(g.pos, 150)
    if (this.live) this.crowd.setLive(this.live)
    this.heatDirty = true
  }

  setLive(live: LiveScene, snap: LiveSnapshot, snap15: LiveSnapshot) {
    this.live = live
    this.crowd?.setLive(live)
    this.tags?.update(snap, snap15, live)
    if (this.model) for (const st of this.model.stations) {
      const ring = this.crowd?.statusRings.get(st.code)
      const lv = snap.stations[st.code]
      if (ring) ring.material.color.set(!lv ? 0x7a8490 : lv.status === 'closed' ? 0x7a8490 : lv.status === 'limited' || lv.load > 1 ? 0xdc3c3d : lv.load >= 0.85 ? 0xf18a59 : lv.load >= 0.5 ? 0xfbb315 : 0x0aac23)
    }
    this.heatDirty = true
  }

  /** The replay clock: the sky and lights follow it */
  setClock(sky: Sky, minOfDay: number) {
    this.sky = sky
    this.envTarget = minOfDay
    if (this.envT == null) this.envT = minOfDay
  }

  setSelected(code: string | null) {
    this.tags?.setSelected(code)
  }

  /* ---------------- camera ---------------- */

  private viewAt([x, z]: [number, number], d: number): [THREE.Vector3, THREE.Vector3] {
    const SC = this.city.SC
    let ux = x - SC.x, uz = z - SC.z
    const L = Math.hypot(ux, uz) || 1
    ux /= L
    uz /= L
    return [V3(x + ux * d, d * 0.8, z + uz * d), V3(x, 0, z)]
  }

  fly(id: string) {
    const V = this.views[id]
    if (!V) return
    this.tween = { t: 0, p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: V[0].clone(), t1: V[1].clone() }
    this.poke()
    this.cb.onView(id)
  }

  hasView(id: string) {
    return !!this.views[id]
  }

  toggleHeat() {
    this.heatOn = !this.heatOn
    this.heat.visible = this.heatOn
    this.heatDirty = true
    this.cb.onState({ heat: this.heatOn, spin: this.spinOn })
  }

  toggleSpin() {
    this.spinOn = !this.spinOn
    this.poke()
    this.cb.onState({ heat: this.heatOn, spin: this.spinOn })
  }

  toggle2D() {
    const { off, sph } = this
    off.subVectors(this.camera.position, this.controls.target)
    sph.setFromVector3(off)
    const cur = this.phiTo != null ? this.phiTo : sph.phi
    if (cur > 0.05) {
      if (sph.phi > 0.3) this.last3D = sph.phi
      this.phiTo = 0.0001
    } else this.phiTo = this.last3D
    this.navMove()
  }

  faceNorth() {
    this.headingTo = 0
    this.navMove()
  }

  get state() {
    return { heat: this.heatOn, spin: this.spinOn }
  }

  private poke = () => {
    this.lastTouch = performance.now()
  }

  private navMove = () => {
    this.tween = null
    this.poke()
  }

  private orbit(dYaw: number, dPitch: number, setPhi?: number) {
    const { off, sph, camera, controls } = this
    off.subVectors(camera.position, controls.target)
    sph.setFromVector3(off)
    sph.theta += dYaw
    sph.phi = clampN(setPhi != null ? setPhi : sph.phi + dPitch, 0.0001, controls.maxPolarAngle)
    off.setFromSpherical(sph)
    camera.position.copy(controls.target).add(off)
  }

  private zoomBy(k: number) {
    const { off, camera, controls } = this
    off.subVectors(camera.position, controls.target)
    off.setLength(clampN(off.length() * k, controls.minDistance, controls.maxDistance))
    camera.position.copy(controls.target).add(off)
  }

  private panBy(dx: number, dz: number) {
    const { fwd, rgt, off, sph, camera, controls } = this
    camera.getWorldDirection(fwd)
    fwd.y = 0
    if (fwd.lengthSq() < 1e-6) fwd.set(-Math.sin(sph.theta), 0, -Math.cos(sph.theta))
    fwd.normalize()
    rgt.set(-fwd.z, 0, fwd.x)
    const s = camera.position.distanceTo(controls.target) * 0.9
    off.copy(rgt).multiplyScalar(dx * s).addScaledVector(fwd, dz * s)
    camera.position.add(off)
    controls.target.add(off)
  }

  private lift(dy: number) {
    const { camera, controls } = this
    const y = clampN(controls.target.y + dy, -20, 600) - controls.target.y
    camera.position.y += y
    controls.target.y += y
  }

  private act(a: Act, dt: number) {
    switch (a) {
      case 'rotL': return this.orbit(-1.1 * dt, 0)
      case 'rotR': return this.orbit(1.1 * dt, 0)
      case 'tiltUp': return this.orbit(0, 0.9 * dt)
      case 'tiltDn': return this.orbit(0, -0.9 * dt)
      case 'zIn': return this.zoomBy(Math.exp(-1.6 * dt))
      case 'zOut': return this.zoomBy(Math.exp(1.6 * dt))
      case 'fwd': return this.panBy(0, 0.9 * dt)
      case 'back': return this.panBy(0, -0.9 * dt)
      case 'left': return this.panBy(-0.9 * dt, 0)
      case 'right': return this.panBy(0.9 * dt, 0)
      case 'up': return this.lift(260 * dt)
      case 'down': return this.lift(-260 * dt)
    }
  }

  private setGrabbing(on: boolean) {
    this.ui.stage.classList.toggle('grabbing', on)
  }

  private forwardWheel(e: WheelEvent) {
    this.renderer.domElement.dispatchEvent(new WheelEvent('wheel', e))
  }

  /* ---------------- navigation: buttons, drags, keys ---------------- */

  private bindNavigation() {
    const { d, ui, controls, camera } = this
    const canvas = this.renderer.domElement
    const onStart = () => { this.tween = null; this.poke(); this.cb.onView(null) }
    controls.addEventListener('start', onStart)
    controls.addEventListener('end', this.poke)
    d.add(() => { controls.removeEventListener('start', onStart); controls.removeEventListener('end', this.poke) })
    d.on(canvas, 'wheel', this.poke, { passive: true })
    d.on(canvas, 'pointerdown', this.poke)
    d.on(ui.stage, 'pointerenter', () => { this.pointerInside = true })
    d.on(ui.stage, 'pointerleave', () => { this.pointerInside = false })

    /* hold-to-act buttons */
    ui.nav.querySelectorAll<HTMLElement>('[data-hold]').forEach((b) => {
      const a = b.dataset.hold as Act
      const stop = () => this.held.delete(a)
      d.on(b, 'pointerdown', (e) => {
        e.preventDefault()
        try { b.setPointerCapture(e.pointerId) } catch { /* not capturable */ }
        this.held.add(a)
        this.navMove()
        this.act(a, 0.12)
      })
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) d.on(b, ev, stop)
      d.on(b, 'keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.navMove(); this.act(a, 0.25) }
      })
    })

    /* the rotate buttons can be dragged left or right to spin the map; the zoom buttons up or down */
    let drag: { kind: 'rot' | 'zoom'; x: number; y: number; moved: boolean; a: Act } | null = null
    ui.nav.querySelectorAll<HTMLElement>('[data-hold="rotL"],[data-hold="rotR"],[data-hold="zIn"],[data-hold="zOut"]').forEach((b) => {
      const a = b.dataset.hold as Act
      const kind = a === 'rotL' || a === 'rotR' ? 'rot' : 'zoom'
      b.title = kind === 'rot' ? 'Click, hold or drag to rotate' : 'Click, hold or drag up/down to zoom · scroll to zoom'
      d.on(b, 'pointerdown', (e) => { drag = { kind, x: e.clientX, y: e.clientY, moved: false, a } })
    })
    const zoomGrp = ui.nav.querySelector<HTMLElement>('[data-hold="zIn"]')?.parentElement
    if (zoomGrp)
      d.on(zoomGrp, 'wheel', (e) => {
        e.preventDefault()
        this.zoomBy(Math.exp(clampN(e.deltaY, -200, 200) * 0.0015))
        this.navMove()
      }, { passive: false })
    d.on(window, 'pointermove', (e) => {
      if (!drag) return
      if (!(e.buttons & 1)) { this.held.delete(drag.a); drag = null; this.setGrabbing(false); return }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y
      if (!drag.moved && Math.abs(drag.kind === 'rot' ? dx : dy) < 4) return
      if (!drag.moved) { drag.moved = true; this.held.delete(drag.a); this.setGrabbing(true) }
      if (drag.kind === 'rot') this.orbit(-dx * 0.012, 0)
      else this.zoomBy(Math.exp(dy * 0.008))
      drag.x = e.clientX
      drag.y = e.clientY
      this.navMove()
    })
    const endDrag = () => {
      if (drag) { this.held.delete(drag.a); drag = null; this.setGrabbing(false) }
    }
    d.on(window, 'pointerup', endDrag)
    d.on(window, 'pointercancel', endDrag)
    d.on(window, 'blur', endDrag)

    /* compass: click to face north, drag to rotate and tilt */
    let cDrag: { x: number; y: number; moved: boolean } | null = null
    d.on(ui.compass, 'pointerdown', (e) => {
      ui.compass.setPointerCapture(e.pointerId)
      cDrag = { x: e.clientX, y: e.clientY, moved: false }
      this.navMove()
    })
    d.on(ui.compass, 'pointermove', (e) => {
      if (!cDrag) return
      const dx = e.clientX - cDrag.x, dy = e.clientY - cDrag.y
      if (Math.abs(dx) + Math.abs(dy) > 2) cDrag.moved = true
      this.orbit(-dx * 0.012, -dy * 0.008)
      cDrag.x = e.clientX
      cDrag.y = e.clientY
      this.navMove()
    })
    d.on(ui.compass, 'pointerup', () => {
      if (cDrag && !cDrag.moved) this.faceNorth()
      cDrag = null
    })
    d.on(ui.compass, 'keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.faceNorth() }
    })

    /* tilt slider */
    d.on(ui.tilt, 'pointerdown', () => { this.tiltDrag = true })
    d.on(ui.tilt, 'pointerup', () => { this.tiltDrag = false; ui.tilt.blur() })
    d.on(ui.tilt, 'input', () => {
      this.phiTo = null
      this.orbit(0, 0, (+ui.tilt.value * Math.PI) / 180)
      this.navMove()
    })
    d.on(ui.twoD, 'click', () => this.toggle2D())

    /* keyboard: only while the pointer is over the map or focus is inside it */
    d.on(window, 'keydown', (e) => {
      if (!mapKeysActive({ pointerInside: this.pointerInside, focusInside: ui.stage.contains(document.activeElement), target: e.target as HTMLElement, ctrl: e.ctrlKey, meta: e.metaKey })) return
      const k = e.key.toLowerCase()
      if (k === '?') return this.cb.onHelp('toggle')
      if (k === 'escape') return this.cb.onHelp('close')
      if (k === 'n') return this.faceNorth()
      if (k === 'u') return this.fly('overview')
      if (k === 't') return this.toggle2D()
      if (k === 'h') return this.toggleHeat()
      if (k === 'o') return this.toggleSpin()
      const a = KEY[k]
      if (!a) return
      e.preventDefault()
      this.held.add(a)
      this.navMove()
    })
    d.on(window, 'keyup', (e) => {
      const a = KEY[e.key.toLowerCase()]
      if (a) this.held.delete(a)
    })
    d.on(window, 'blur', () => this.held.clear())

    /* Alt + drag raises or lowers the camera */
    let altDrag: { y: number; id: number } | null = null
    d.on(canvas, 'pointerdown', (e) => {
      if (!e.altKey || e.button !== 0) return
      e.stopImmediatePropagation()
      e.preventDefault()
      altDrag = { y: e.clientY, id: e.pointerId }
      canvas.setPointerCapture(e.pointerId)
      this.navMove()
    }, { capture: true })
    d.on(canvas, 'pointermove', (e) => {
      if (!altDrag || e.pointerId !== altDrag.id) return
      e.stopImmediatePropagation()
      this.lift((altDrag.y - e.clientY) * camera.position.distanceTo(controls.target) * 0.0016)
      altDrag.y = e.clientY
      this.navMove()
    }, { capture: true })
    for (const ev of ['pointerup', 'pointercancel'] as const)
      d.on(canvas, ev, (e) => {
        if (altDrag && e.pointerId === altDrag.id) { altDrag = null; e.stopImmediatePropagation() }
      }, { capture: true })

    /* double-click: fly in on that spot */
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const hit = new THREE.Vector3(), wHit = new THREE.Vector3()
    const toNdc = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
    }
    d.on(canvas, 'dblclick', (e) => {
      toNdc(e)
      if (!ray.ray.intersectPlane(ground, hit)) return
      hit.x = clampN(hit.x, EXTENT.x0, EXTENT.x1)
      hit.z = clampN(hit.z, EXTENT.z0, EXTENT.z1)
      const off = this.off.subVectors(camera.position, controls.target)
      off.setLength(clampN(off.length() * 0.5, Math.max(controls.minDistance, 140), controls.maxDistance))
      this.tween = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: hit.clone().add(off), t1: hit.clone() }
      this.poke()
      this.cb.onView(null)
    })

    /* grab the map: closed fist while held, and the wheel still zooms on the spot under the cursor */
    let mapHeld = false
    d.on(canvas, 'pointerdown', () => { mapHeld = true; this.setGrabbing(true) }, { capture: true })
    const release = () => { if (mapHeld) { mapHeld = false; this.setGrabbing(false) } }
    d.on(window, 'pointerup', release)
    d.on(window, 'pointercancel', release)
    d.on(window, 'blur', release)
    d.on(canvas, 'wheel', (e) => {
      if (!mapHeld) return
      e.preventDefault()
      e.stopImmediatePropagation()
      toNdc(e)
      if (!ray.ray.intersectPlane(ground, wHit)) wHit.copy(controls.target)
      const dd = camera.position.distanceTo(controls.target)
      const k = clampN(dd * Math.exp(clampN(e.deltaY, -200, 200) * 0.0015), controls.minDistance, controls.maxDistance) / dd
      camera.position.sub(wHit).multiplyScalar(k).add(wHit)
      controls.target.sub(wHit).multiplyScalar(k).add(wHit)
      this.tween = null
      this.poke()
    }, { capture: true, passive: false })
  }

  private resize() {
    const w = this.ui.host.clientWidth, h = this.ui.host.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(w, h)
    this.labels.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  /* ---------------- frame loop ---------------- */

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame)
    const dt = Math.min(0.05, this.clock.getDelta())
    const { camera, controls, off, sph, ui } = this
    if (this.tween) {
      const tw = this.tween
      tw.t = Math.min(1, tw.t + dt / 1.4)
      const e = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2
      camera.position.lerpVectors(tw.p0, tw.p1, e)
      controls.target.lerpVectors(tw.t0, tw.t1, e)
      if (tw.t >= 1) this.tween = null
    }
    for (const a of this.held) this.act(a, dt)
    if (this.held.size) this.poke()
    if (this.headingTo != null || this.phiTo != null) {
      off.subVectors(camera.position, controls.target)
      sph.setFromVector3(off)
      const k = Math.min(1, dt * 5)
      let dYaw = 0
      if (this.headingTo != null) {
        let dd = this.headingTo - sph.theta
        dd = Math.atan2(Math.sin(dd), Math.cos(dd))
        dYaw = dd * k
        if (Math.abs(dd) < 0.002) { dYaw = dd; this.headingTo = null }
      }
      let ph = sph.phi
      if (this.phiTo != null) {
        const dd = this.phiTo - sph.phi
        ph = sph.phi + dd * k
        if (Math.abs(dd) < 0.002) { ph = this.phiTo; this.phiTo = null }
      }
      this.orbit(dYaw, 0, ph)
      this.poke()
    }
    controls.autoRotate = this.spinOn && !this.reduce && !this.tween && !this.held.size && this.headingTo == null && this.phiTo == null && performance.now() - this.lastTouch > 6000
    controls.update()
    controls.target.x = clampN(controls.target.x, EXTENT.x0, EXTENT.x1)
    controls.target.z = clampN(controls.target.z, EXTENT.z0, EXTENT.z1)

    /* compass, tilt and 2D/3D readouts */
    off.subVectors(camera.position, controls.target)
    sph.setFromVector3(off)
    const hdg = ((((-sph.theta * 180) / Math.PI) % 360) + 360) % 360
    const tiltDeg = Math.round((sph.phi * 180) / Math.PI)
    ui.needle.setAttribute('transform', `rotate(${((sph.theta * 180) / Math.PI).toFixed(1)} 20 20)`)
    if (!this.tiltDrag) ui.tilt.value = String(tiltDeg)
    const rd = `${tiltDeg}°`
    if (ui.tiltRead.textContent !== rd) ui.tiltRead.textContent = rd
    const hd = `Heading ${Math.round(hdg) % 360}° · click to face north, drag to rotate`
    if (ui.compass.title !== hd) ui.compass.title = hd
    const is2D = sph.phi < 0.05
    if (ui.twoDTxt.textContent !== (is2D ? '3D' : '2D')) {
      ui.twoDTxt.textContent = is2D ? '3D' : '2D'
      ui.twoD.setAttribute('aria-pressed', String(is2D))
    }

    /* sky: ease towards the replay clock, jump on big changes */
    if (this.sky) {
      if (this.envT == null || Math.abs(this.envTarget - this.envT) > 90) this.envT = this.envTarget
      else this.envT += (this.envTarget - this.envT) * Math.min(1, dt * 3)
      applyEnv({ scene: this.scene, renderer: this.renderer, camera, target: controls.target, hemi: this.hemi, sun: this.sun, moon: this.moon, bloom: this.bloom, city: this.city }, this.sky, this.envT)
    }

    /* heatmap: at most five redraws a second, and only when the numbers changed */
    this.heatWait -= dt
    if (this.heatOn && this.heatDirty && this.heatWait <= 0 && this.live && this.model && this.crowd) {
      this.heatDirty = false
      this.heatWait = 0.2
      this.cb.onHeat(this.heat.update(this.live, this.model, this.crowd.routes))
    }

    this.crowd?.animate(dt, this.reduce)
    this.tags?.declutter(camera)
    if (this.bloom.strength > 0.02) this.composer.render()
    else this.renderer.render(this.scene, camera)
    this.labels.render(this.scene, camera)
  }

  dispose() {
    this.d.run()
    this.crowd?.dispose()
    this.tags?.dispose()
    this.heat.dispose()
    this.controls.dispose()
    disposeObject(this.scene)
    this.dotTex.dispose()
    this.bloom.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.labels.domElement.remove()
    this.ui.stage.classList.remove('grabbing')
  }
}
