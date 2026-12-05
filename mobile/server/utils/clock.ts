// The night clock. Everything (loads, waits, places left) is a function of minutes since the show ended.
const SHOW_END = { h: 23, m: 0 }
const state = { anchorReal: Date.now(), anchorMinute: 6, speed: 1 }

export function nightMinute(): number {
  return state.anchorMinute + ((Date.now() - state.anchorReal) / 60000) * state.speed
}

export function setNightMinute(minute: number, speed = state.speed) {
  state.anchorReal = Date.now()
  state.anchorMinute = minute
  state.speed = speed
}

export function clockSpeed() {
  return state.speed
}

/** 23:00 + offset, as HH:MM */
export function clockAt(minuteFromEnd: number): string {
  const total = SHOW_END.h * 60 + SHOW_END.m + Math.round(minuteFromEnd)
  const h = Math.floor((((total % 1440) + 1440) % 1440) / 60)
  const m = (((total % 60) + 60) % 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export const EVENT = {
  name: 'Concert at Stadium Nasional Bukit Jalil',
  venue: 'Stadium Nasional Bukit Jalil',
  showEnds: '23:00',
  center: { lat: 3.0546, lng: 101.6914 },
}
