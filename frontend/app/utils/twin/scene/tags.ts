import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { LiveSnapshot } from '~/composables/usePlanModel'
import { gateTag, stationTag, type TagHtml } from '../labels'
import type { TwinModel } from '../model'
import type { LiveScene } from '../live'
import type { StadiumFit } from './core'

interface Tag {
  o: CSS2DObject
  d: HTMLDivElement
  html: TagHtml | null
  mode: 'compact' | 'full' | null
  /** Beyond this camera distance the tag shows its compact form */
  lim: number
}

const RAIL = new Set(['lrt_mrt', 'monorail', 'ktm_brt'])

/** HTML labels pinned in 3D: live station and gate tags, and landmark names. Clicking one flies there */
export class TagLayer {
  group = new THREE.Group()
  private stations = new Map<string, Tag>()
  private gates = new Map<string, Tag>()
  private selected: string | null = null

  constructor(
    scene: THREE.Scene,
    private model: TwinModel,
    SC: StadiumFit,
    arena: [number, number],
    private onPick: (id: string) => void,
    private forwardWheel: (e: WheelEvent) => void,
  ) {
    scene.add(this.group)
    for (const st of model.stations) {
      const t = this.make('tag', st.pos[0], RAIL.has(st.mode) ? 80 : 58, st.pos[1], `st-${st.code}`, 950)
      if (st.offMap) t.d.classList.add('offmap')
      this.stations.set(st.code, t)
    }
    for (const g of model.gates) {
      const t = this.make('gtag', g.pos[0] + (g.pos[0] - SC.x) * 0.1, 30, g.pos[1] + (g.pos[1] - SC.z) * 0.1, `gate-${g.id}`, 700)
      this.gates.set(g.id, t)
    }
    this.make('ptag', SC.x, 72, SC.z - SC.a * 0.4, 'stadium', 0).d.textContent = 'TM Stadium Nasional'
    this.make('ptag', arena[0], 44, arena[1], 'arena', 0).d.textContent = 'Unifi Arena'
  }

  private make(cls: string, x: number, y: number, z: number, id: string, lim: number): Tag {
    const d = document.createElement('div')
    d.className = cls
    d.dataset.place = id
    d.title = 'Click to fly here'
    d.addEventListener('click', (e) => {
      /* a live station tag flies only from its heading, so its numbers can be read without moving the map */
      if (d.classList.contains('tag') && !(e.target as HTMLElement).closest('.h')) return
      e.stopPropagation()
      this.onPick(id)
    })
    d.addEventListener('wheel', (e) => { e.preventDefault(); this.forwardWheel(e) }, { passive: false })
    const o = new CSS2DObject(d)
    o.position.set(x, y, z)
    this.group.add(o)
    return { o, d, html: null, mode: null, lim }
  }

  update(snap: LiveSnapshot, snap15: LiveSnapshot, live: LiveScene) {
    const set = (t: Tag, html: TagHtml) => {
      if (t.html && t.html.full === html.full && t.html.compact === html.compact) return
      t.html = html
      t.mode = null
    }
    for (const st of this.model.stations) set(this.stations.get(st.code)!, stationTag(st, snap.stations[st.code], snap15.stations[st.code]))
    for (const g of this.model.gates) set(this.gates.get(g.id)!, gateTag(g, live.routePeople, this.model))
  }

  setSelected(code: string | null) {
    if (this.selected) this.stations.get(this.selected)?.d.classList.remove('sel')
    this.selected = code
    if (code) this.stations.get(code)?.d.classList.add('sel')
  }

  /** Full tags close up, compact ones far away; the selected station always shows in full */
  declutter(camera: THREE.Camera) {
    const apply = (t: Tag, force: boolean) => {
      if (!t.html) return
      const want = force || camera.position.distanceTo(t.o.position) <= t.lim ? 'full' : 'compact'
      if (t.mode === want) return
      t.d.innerHTML = t.html[want]
      t.d.classList.toggle('mini', want === 'compact')
      t.mode = want
    }
    for (const [code, t] of this.stations) apply(t, code === this.selected)
    for (const t of this.gates.values()) apply(t, false)
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof CSS2DObject) o.element.remove()
    })
    this.group.parent?.remove(this.group)
    this.group.clear()
  }
}
