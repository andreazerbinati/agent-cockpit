import { describe, expect, it } from 'vitest'
import { canSnooze, isSnoozeChoice, SNOOZE_CHOICES, snoozeEnd, snoozeHolds } from './snooze'

const local = (...args: [number, number, number, number?, number?]): number => new Date(...args).getTime()

describe('snoozeEnd', () => {
  // 28 December 2026 is a Monday.
  const monday = local(2026, 11, 28, 14, 30)

  it('ends tomorrow at eight in the morning, across the end of a year', () => {
    expect(snoozeEnd('tomorrow', monday)).toBe(local(2026, 11, 29, 8))
    expect(snoozeEnd('tomorrow', local(2026, 11, 31, 23, 59))).toBe(local(2027, 0, 1, 8))
  })

  it.each([
    ['Monday, never the same day', 28, local(2027, 0, 4, 8)],
    ['Tuesday', 29, local(2027, 0, 4, 8)],
    ['Saturday', 26, local(2026, 11, 28, 8)],
    ['Sunday', 27, local(2026, 11, 28, 8)]
  ])('ends next Monday morning from a %s', (_day, date, end) => {
    expect(snoozeEnd('next-monday', local(2026, 11, date, 7))).toBe(end)
  })

  it('ends a week later at the same time of the day', () => {
    expect(snoozeEnd('week', monday)).toBe(local(2027, 0, 4, 14, 30))
  })

  it('has no end until the developer brings the session back', () => {
    expect(snoozeEnd('until-unsnoozed', monday)).toBeNull()
  })
})

describe('snoozeHolds', () => {
  const snooze = { at: 100, until: 200 }
  const idle = { state: 'idle', lastActivityAt: 100 } as const

  it('holds until its time comes', () => {
    expect(snoozeHolds(snooze, idle, 199)).toBe(true)
    expect(snoozeHolds(snooze, idle, 200)).toBe(false)
    expect(snoozeHolds({ at: 100, until: null }, idle, Number.MAX_SAFE_INTEGER)).toBe(true)
  })

  it('ends with activity newer than the moment it was snoozed', () => {
    expect(snoozeHolds(snooze, { ...idle, lastActivityAt: 101 }, 150)).toBe(false)
  })

  it('ends when the session runs, before its record says so', () => {
    expect(snoozeHolds(snooze, { ...idle, state: 'running' }, 150)).toBe(false)
  })
})

it('allows a waiting and an idle session, not a running one', () => {
  expect(canSnooze({ state: 'waiting' })).toBe(true)
  expect(canSnooze({ state: 'idle' })).toBe(true)
  expect(canSnooze({ state: 'running' })).toBe(false)
})

it('knows its own choices only', () => {
  expect(SNOOZE_CHOICES.every(isSnoozeChoice)).toBe(true)
  expect(['', 'toString', null, undefined, 1].some(isSnoozeChoice)).toBe(false)
})
