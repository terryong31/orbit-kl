import * as THREE from 'three'
import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { Sky } from '../sky'
import type { City } from './city'

/* Light map dress, to match the light app: a pale sky and ground at every hour, so the crowd and the load
   colours always read. The real sun for the night replayed still sets the light's direction and shadows while
   it is up; after sunset a soft fixed key light from the north-west keeps the buildings shaded. */
const D2R = Math.PI / 180
const SKY = 0xe9eef3
const GROUND = 0xe6eaee
/** Key light after dark: azimuth and elevation */
const NIGHT_KEY = { az: 315 * D2R, el: 55 * D2R }

const dirOf = (az: number, el: number, R: number, v: THREE.Vector3) =>
  v.set(Math.sin(az) * Math.cos(el) * R, Math.sin(el) * R, -Math.cos(az) * Math.cos(el) * R)

export interface EnvRig {
  scene: THREE.Scene
  renderer: THREE.WebGLRenderer
  camera: THREE.Camera
  target: THREE.Vector3
  hemi: THREE.HemisphereLight
  sun: THREE.DirectionalLight
  moon: THREE.DirectionalLight
  bloom: UnrealBloomPass
  city: City
}

export function applyEnv(rig: EnvRig, sky: Sky, minOfDay: number) {
  const { scene, renderer, hemi, sun, moon, bloom, city } = rig
  ;(scene.background as THREE.Color).setHex(SKY)
  ;(scene.fog as THREE.Fog).color.setHex(SKY)
  city.ground.material.color.setHex(GROUND)
  hemi.color.setHex(0xffffff)
  hemi.groundColor.setHex(0xb9c1cb)
  hemi.intensity = 2.1
  renderer.toneMappingExposure = 1.0

  const s = sky.sunAt(minOfDay)
  const up = s.el > 8 * D2R
  /* low sun: blend towards the fixed key so dusk does not throw shadows across the whole precinct */
  const az = up ? s.az : NIGHT_KEY.az
  const el = up ? Math.max(20 * D2R, s.el) : NIGHT_KEY.el
  sun.color.setHex(up ? 0xfff6ea : 0xffffff)
  sun.intensity = up ? 2.2 : 1.6
  dirOf(az, el, 2400, sun.position).add(sun.target.position)
  sun.castShadow = true
  moon.intensity = 0

  /* fog only beyond the mapped area, at any zoom */
  const camD = rig.camera.position.distanceTo(rig.target)
  ;(scene.fog as THREE.Fog).near = camD + 3000
  ;(scene.fog as THREE.Fog).far = camD + 7500

  /* the night-only glow (lit windows, street lamps, LED outlines, bloom) stays off on a light map */
  city.bldMat.emissiveIntensity = 0
  for (const [pts] of city.nightPts) (pts.material as THREE.Material).opacity = 0
  city.glow.intensity = 0
  city.nightU.value = 0
  bloom.strength = 0
  city.finMat.emissiveIntensity = 0
}
