export type LineCode = 'SP' | 'KJ' | 'AG' | 'KG' | 'PY' | 'MR' | 'KTM' | 'BRT' | 'SA'
export type Status = 'quiet' | 'okay' | 'busy'
export type Stand = 'north' | 'east' | 'south' | 'west' | 'unsure'

export interface Destination {
  id: string
  name: string
  lat: number
  lng: number
  lines: LineCode[]
  sp?: number
}

export interface BoardStation {
  code: string
  name: string
  line: LineCode
  gate: string
  walkMin: number
  queue: number
  waitMin: number
  status: Status
  trend: 'rising' | 'steady' | 'falling'
  /** Which way trains run for this destination, and whether they arrive full */
  note?: string
  lat: number
  lng: number
}

export interface Checkpoint {
  id: string
  label: string
  place: string
  lat: number
  lng: number
  /** Minutes from the previous checkpoint at a normal walking pace */
  legMin: number
  notBefore?: number
}

export interface RouteStep {
  text: string
  type: string
  name: string
  distance: number
  loc: [number, number]
}

export interface Option {
  id: 'nearest' | 'recommended' | 'quieter' | 'stay' | 'stepfree'
  title: string
  gate: string
  station: BoardStation
  mode: 'walk' | 'shuttle'
  walkMin: number
  insideMin?: number
  waitMin: number
  rideMin: number
  arriveAt: string
  arriveMin: number
  transfer?: string
  voucher?: { label: string; value: string }
  placesLeft?: number
  checkpoints: Checkpoint[]
  route: { coords: [number, number][]; steps: RouteStep[]; distance: number; mode: 'walk' | 'shuttle' }
  why: string
  stayUntil?: string
  /** Live crowd at the station right now, for the list */
  capacity?: number
}

export interface Journey {
  id: string
  token?: string
  dest: Destination
  option: Option
  locked: boolean
  status: 'active' | 'complete' | 'claimed' | 'released' | 'expired'
  scans: { checkpointId: string; at: number; clock?: string }[]
  createdAt: number
  voucherCode?: string
  email?: string
}

export interface Bus {
  id: string
  route: string
  lat: number
  lng: number
  bearing: number
}
