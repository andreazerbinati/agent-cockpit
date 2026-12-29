import { describe, expect, it } from 'vitest'
import type { OpenSession, Subagent } from './model'
import { isUnder, runningUnder, sessionsUnder, worktreeProtection } from './worktree-deletion'

type Session = Pick<OpenSession, 'state' | 'cwd' | 'worktreePath' | 'lastPlace' | 'subagents'>
const session = (overrides: Partial<Session>): Session => ({
  state: 'idle',
  cwd: '/dev/a',
  worktreePath: null,
  lastPlace: null,
  subagents: [],
  ...overrides
})
const subagentIn = (worktreePath: string | null): Subagent => ({ worktreePath }) as Subagent

it('compares folders by segments', () => {
  expect(isUnder('/wt/a', '/wt/a')).toBe(true)
  expect(isUnder('/wt/a/src', '/wt/a')).toBe(true)
  expect(isUnder('/wt/ab', '/wt/a')).toBe(false)
  expect(isUnder('/wt', '/wt/a')).toBe(false)
})

describe('the sessions of a worktree', () => {
  it.each([
    ['works there', { cwd: '/wt/a/src' }],
    ['entered it', { worktreePath: '/wt/a' }],
    ['has its shell there', { lastPlace: { cwd: '/wt/a', branch: null } }],
    ['has a subagent there', { subagents: [subagentIn(null), subagentIn('/wt/a')] }]
  ])('has one that %s', (_name, overrides) => {
    expect(sessionsUnder([session(overrides), session({})], '/wt/a')).toHaveLength(1)
  })

  it('leaves out a cloud session, which has no folder', () => {
    expect(sessionsUnder([session({ cwd: null, state: 'running' })], '/wt/a')).toEqual([])
  })

  it('counts a subagent as running also while its session waits', () => {
    const waiting = session({ state: 'waiting', subagents: [subagentIn('/wt/a')] })
    expect(runningUnder([waiting, session({ cwd: '/wt/a' })], '/wt/a')).toEqual([waiting])
  })
})

describe('worktreeProtection', () => {
  const free = { path: '/wt/a', locked: false, lockReason: null }

  it('protects a locked worktree and one where a session runs', () => {
    expect(worktreeProtection({ ...free, locked: true, lockReason: 'usb disk' }, [])).toBe(
      'it is locked (usb disk): unlock it first with git worktree unlock'
    )
    expect(worktreeProtection(free, [session({ cwd: '/wt/a', state: 'running' })])).toBe('a session is running in it')
  })

  it('does not protect one whose sessions are not running', () => {
    expect(worktreeProtection(free, [session({ cwd: '/wt/a', state: 'waiting' })])).toBeNull()
  })
})
