import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenSession, SessionsRead } from '@shared/model'
import { snoozeEnd } from '@shared/snooze'
import { createCockpit, SESSION_INTERVAL_MS, type Cockpit } from './cockpit'
import { createHarness, makeSession, type Harness } from './testing'

const NOW = 1_000_000
let h: Harness
let cockpit: Cockpit

const read = (sessions: OpenSession[], rest: Partial<SessionsRead> = {}): SessionsRead => ({
  sessions,
  readAt: 1,
  storeFound: true,
  warnings: [],
  cloud: { state: 'read', readAt: 1, partial: false },
  ...rest
})
const waiting = (overrides: Partial<OpenSession> = {}) =>
  makeSession('local_1', '/dev/a', { state: 'waiting', stateDetail: 'blocked', ...overrides })
const snoozeOf = (id = 'local_1') => cockpit.getSnapshot().sessions.find((s) => s.id === id)?.snooze
const nextRead = () => vi.advanceTimersByTimeAsync(SESSION_INTERVAL_MS)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  h = createHarness()
  h.world.paths = ['/dev/a']
  h.world.sessions = read([waiting()])
  cockpit = createCockpit(h.deps)
})

afterEach(async () => {
  await cockpit.stop()
  vi.useRealTimers()
})

describe('snoozing', () => {
  it('saves the snooze, emits it and leaves the project quiet', async () => {
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(cockpit.getSnapshot().projects[0]?.active).toBe(true)
    const before = h.emitted.length

    await cockpit.snoozeSession('local_1', 'tomorrow')
    const snooze = { at: NOW + 1000, until: snoozeEnd('tomorrow', NOW + 1000) }
    expect(h.world.snoozes.get('local_1')).toEqual(snooze)
    expect(h.emitted.length).toBe(before + 1)
    const { sessions, projects } = h.emitted.at(-1)!
    expect(sessions[0]?.snooze).toEqual(snooze)
    expect(projects[0]).toMatchObject({ active: false, sessionIds: ['local_1'] })
  })

  it('leaves the project active when another of its sessions is not snoozed', async () => {
    h.world.sessions = read([waiting(), makeSession('local_2', '/dev/a')])
    await cockpit.start()
    await cockpit.snoozeSession('local_1', 'week')
    expect(cockpit.getSnapshot().projects[0]?.active).toBe(true)
  })

  it('refuses a running session and one that is not open', async () => {
    h.world.sessions = read([waiting({ state: 'running' })])
    await cockpit.start()
    await expect(cockpit.snoozeSession('local_1', 'week')).rejects.toThrow(/running/)
    await expect(cockpit.snoozeSession('local_9', 'week')).rejects.toThrow(/no longer open/)
    expect(h.world.snoozes.size).toBe(0)
  })

  it('shows no snooze that could not be saved, and keeps one that could not be removed', async () => {
    await cockpit.start()
    h.world.failSnoozes = true
    await expect(cockpit.snoozeSession('local_1', 'week')).rejects.toThrow(/cannot be read/)
    expect(snoozeOf()).toBeNull()

    h.world.failSnoozes = false
    await cockpit.snoozeSession('local_1', 'week')
    h.world.failSnoozes = true
    await expect(cockpit.unsnoozeSession('local_1')).rejects.toThrow(/cannot be read/)
    expect(snoozeOf()).not.toBeNull()
  })

  it('is ended by the developer', async () => {
    await cockpit.start()
    await cockpit.snoozeSession('local_1', 'until-unsnoozed')
    expect(snoozeOf()).toEqual({ at: NOW, until: null })
    await cockpit.unsnoozeSession('local_1')
    expect(snoozeOf()).toBeNull()
    expect(h.world.snoozes.size).toBe(0)
    await expect(cockpit.unsnoozeSession('local_1')).resolves.toBeUndefined()
  })
})

describe('the end of a snooze', () => {
  it('comes with its time, and is emitted though the sessions did not change', async () => {
    h.world.snoozes.set('local_1', { at: NOW, until: NOW + 7000 })
    await cockpit.start()
    await nextRead()
    expect(snoozeOf()).not.toBeNull()
    const before = h.emitted.length
    await nextRead()
    expect(h.emitted.length).toBe(before + 1)
    expect(h.emitted.at(-1)).toMatchObject({ sessions: [{ snooze: null }], projects: [{ active: true }] })
    expect(h.world.snoozes.size).toBe(0)
  })

  it.each([
    ['newer activity', { lastActivityAt: NOW + 1 }],
    ['a run', { state: 'running' as const }]
  ])('comes with %s, and the session is not snoozed again when it stops', async (_name, change) => {
    h.world.snoozes.set('local_1', { at: NOW, until: null })
    await cockpit.start()
    h.world.sessions = read([waiting(change)])
    await nextRead()
    expect(snoozeOf()).toBeNull()
    h.world.sessions = read([waiting()])
    await nextRead()
    expect(snoozeOf()).toBeNull()
    expect(h.world.snoozes.size).toBe(0)
  })

  it('comes when the session is no longer open', async () => {
    h.world.snoozes.set('local_1', { at: NOW, until: null }).set('local_9', { at: NOW, until: null })
    await cockpit.start()
    expect([...h.world.snoozes.keys()]).toEqual(['local_1'])
  })

  it.each([
    ['the store was not found', { storeFound: false }],
    ['a record could not be read', { warnings: ['unreadable-record'] }]
  ])('does not come when the session is missing because %s', async (_name, rest) => {
    h.world.snoozes.set('local_1', { at: NOW, until: null })
    h.world.sessions = read([], rest)
    await cockpit.start()
    expect(h.world.snoozes.size).toBe(1)
    h.world.sessions = read([waiting()])
    await nextRead()
    expect(snoozeOf()).toEqual({ at: NOW, until: null })
  })

  it('comes for a missing cloud session only when the whole list of cloud sessions was read', async () => {
    h.world.snoozes.set('local_1', { at: NOW, until: null })
    h.world.snoozes.set('session_1', { at: NOW, until: null })
    h.world.sessions = read([], { cloud: { state: 'absent', readAt: null, partial: false } })
    await cockpit.start()
    expect([...h.world.snoozes.keys()]).toEqual(['session_1'])
    h.world.sessions = read([], { cloud: { state: 'read', readAt: 1, partial: true } })
    await nextRead()
    expect([...h.world.snoozes.keys()]).toEqual(['session_1'])
    h.world.sessions = read([])
    await nextRead()
    expect(h.world.snoozes.size).toBe(0)
  })
})
