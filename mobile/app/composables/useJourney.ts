import type { Destination, Journey, Option } from '~~/shared/types'

const KEY = 'orbitkl.journey'

interface Saved {
  id: string
  token: string
}

// One route per phone, kept in this browser. That is the whole "account".
export function useJourney() {
  const journey = useState<Journey | null>('journey', () => null)
  const loaded = useState('journey-loaded', () => false)

  const saved = (): Saved | null => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || 'null')
    } catch {
      return null
    }
  }
  const headers = () => ({ 'x-journey-token': saved()?.token || '' })

  async function load() {
    const s = saved()
    if (!s) {
      loaded.value = true
      return null
    }
    try {
      journey.value = await $fetch<Journey>(`/api/journeys/${s.id}`, { headers: headers() })
    } catch {
      localStorage.removeItem(KEY)
      journey.value = null
    }
    loaded.value = true
    return journey.value
  }

  async function start(dest: Destination, option: Option) {
    const j = await $fetch<Journey & { token: string }>('/api/journeys', { method: 'POST', body: { dest: dest.id, option } })
    localStorage.setItem(KEY, JSON.stringify({ id: j.id, token: j.token }))
    journey.value = j
    return j
  }

  async function scan(code: string, relaxed = false) {
    const id = saved()?.id
    if (!id) throw new Error('No route on this phone')
    const res = await $fetch<{ journey: Journey; scanned?: Journey['option']['checkpoints'][number]; already?: boolean }>(
      `/api/journeys/${id}/scan`,
      { method: 'POST', body: { code, relaxed }, headers: headers() },
    )
    journey.value = res.journey
    return res
  }

  async function claim(email: string) {
    journey.value = await $fetch<Journey>(`/api/journeys/${saved()!.id}/claim`, { method: 'POST', body: { email }, headers: headers() })
    return journey.value
  }

  async function release(reason: string) {
    journey.value = await $fetch<Journey>(`/api/journeys/${saved()!.id}/release`, { method: 'POST', body: { reason }, headers: headers() })
    return journey.value
  }

  function forget() {
    localStorage.removeItem(KEY)
    journey.value = null
  }

  return { journey, loaded, load, start, scan, claim, release, forget }
}

/** Pull a readable message out of a server error */
export function errorText(e: any) {
  return e?.data?.statusMessage || e?.statusMessage || e?.message || 'Something went wrong'
}
