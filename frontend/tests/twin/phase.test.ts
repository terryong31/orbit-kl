import { describe, expect, it } from 'vitest'
import { clearedAt, exitPhases, phaseCard } from '~/utils/twin/phase'
import { minutesOfDay } from '~/utils/twin/sky'
import { frame, playback } from './fixtures'

const C = 10000
const n = (status: 'green' | 'controlled', walking = 0) => ({ code: 'A', lat: 0, lng: 0, queue_count: 0, wait_mins: 0, status, walking })

const planPb = playback([
  frame(0, { held_in_venue: 4000, nodes: [n('green')] }),
  frame(10, { held_in_venue: 2000, cleared_total: 2000, nodes: [n('green', 1000)] }),
  frame(20, { cleared_total: 7000, queued_total: 2500, nodes: [n('controlled', 200)] }),
  frame(30, { cleared_total: 9500, queued_total: 400, nodes: [n('green')] }),
  frame(40, { cleared_total: 9950, queued_total: 0, nodes: [n('green')] }),
])
const nonePb = playback([
  frame(0, { nodes: [n('green')] }),
  frame(10, { cleared_total: 1000, queued_total: 2000, nodes: [n('green', 3000)] }),
  frame(20, { cleared_total: 4000, queued_total: 5500, nodes: [n('controlled', 200)] }),
])

const live = { held: 0, inside: 0, queued: 0, walking: 0, limited: ['Bukit Jalil LRT'] }

describe('exitPhases', () => {
  it('runs releasing → holding → clearing → cleared with the plan', () => {
    expect(exitPhases(planPb, 'plan', C).map((p) => [p.kind, p.start, p.end])).toEqual([
      ['releasing', 0, 20],
      ['holding', 20, 30],
      ['clearing', 30, 40],
      ['cleared', 40, 40],
    ])
  })

  it('starts with everyone leaving at once without a plan', () => {
    expect(exitPhases(nonePb, 'none', C).map((p) => p.kind)).toEqual(['rush', 'holding'])
  })

  it('finds the first clear minute, or null', () => {
    expect(clearedAt(planPb, C)).toBe(40)
    expect(clearedAt(nonePb, C)).toBeNull()
  })
})

describe('phaseCard', () => {
  it('shows progress and what comes next', () => {
    const card = phaseCard(exitPhases(planPb, 'plan', C), 25, '23:00', live, 0)
    expect(card.name).toBe('Stations holding people')
    expect(card.alert).toBe(true)
    expect(card.since).toBe('5 min in')
    expect(card.progress).toBeCloseTo(50)
    expect(card.sub).toContain('Bukit Jalil LRT')
    expect(card.next).toBe('Next: clearing the stations at 23:30')
    expect(card.clock).toBe('23:25')
  })

  it('says when the precinct is expected clear', () => {
    expect(phaseCard(exitPhases(planPb, 'plan', C), 31, '23:00', live, 0).next).toBe('Precinct expected clear at 23:40')
  })

  it('says the precinct is not clear by the end of the replay', () => {
    const card = phaseCard(exitPhases(nonePb, 'none', C), 20, '23:00', live, 6000)
    expect(card.next).toBe('Not clear by 23:20, end of the replay · 6,000 still to leave')
  })

  it('crosses midnight on the clock', () => {
    expect(phaseCard(exitPhases(planPb, 'plan', C), 40, '23:30', live, 0).clock).toBe('00:10')
    expect(minutesOfDay('23:30', 40)).toBe(1450)
  })
})
