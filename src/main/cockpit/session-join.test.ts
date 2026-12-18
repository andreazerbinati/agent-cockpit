import { describe, expect, it } from 'vitest'
import { checkoutsOf, isActiveProject, isInside, placeSession } from './session-join'
import { makeBranch, makeProject, makeWorktree } from './testing'

describe('isInside', () => {
  it('matches the folder itself and anything below it', () => {
    expect(isInside('/dev/a', '/dev/a')).toBe(true)
    expect(isInside('/dev/a/src/x', '/dev/a')).toBe(true)
    expect(isInside('/dev/a/', '/dev/a')).toBe(true)
  })

  it('compares by segments, not by prefix', () => {
    expect(isInside('/dev/app-two', '/dev/app')).toBe(false)
    expect(isInside('/dev/app-two/src', '/dev/app')).toBe(false)
    expect(isInside('/dev', '/dev/app')).toBe(false)
  })
})

describe('placeSession', () => {
  const project = makeProject('/dev/app', {
    worktrees: [makeWorktree('/dev/app/.claude/worktrees/feat'), makeWorktree('/dev/app-wt')]
  })
  const sibling = makeProject('/dev/app-two')
  const checkouts = [...checkoutsOf(project), ...checkoutsOf(sibling)]

  it('finds the main checkout from the cwd', () => {
    expect(placeSession({ cwd: '/dev/app', worktreePath: null }, checkouts)).toEqual({
      projectId: '/dev/app',
      checkoutPath: '/dev/app'
    })
  })

  it('finds a subfolder of the main checkout', () => {
    expect(placeSession({ cwd: '/dev/app/src/deep', worktreePath: null }, checkouts)).toEqual({
      projectId: '/dev/app',
      checkoutPath: '/dev/app'
    })
  })

  it('finds a worktree outside the main checkout, also from a subfolder', () => {
    expect(placeSession({ cwd: '/dev/app-wt/src', worktreePath: null }, checkouts)).toEqual({
      projectId: '/dev/app',
      checkoutPath: '/dev/app-wt'
    })
  })

  it('lets the longest checkout win when a worktree is nested in the main checkout', () => {
    expect(placeSession({ cwd: '/dev/app/.claude/worktrees/feat/src', worktreePath: null }, checkouts)).toEqual({
      projectId: '/dev/app',
      checkoutPath: '/dev/app/.claude/worktrees/feat'
    })
  })

  it('prefers the worktree path the session entered over its cwd', () => {
    expect(
      placeSession({ cwd: '/dev/app', worktreePath: '/dev/app/.claude/worktrees/feat' }, checkouts)
    ).toEqual({ projectId: '/dev/app', checkoutPath: '/dev/app/.claude/worktrees/feat' })
  })

  it('does not join a sibling folder that shares a name prefix', () => {
    expect(placeSession({ cwd: '/dev/app-three', worktreePath: null }, checkouts)).toEqual({
      projectId: null,
      checkoutPath: null
    })
    expect(placeSession({ cwd: '/dev/app-two/src', worktreePath: null }, checkouts).projectId).toBe('/dev/app-two')
  })

  it('leaves a session outside every project unjoined', () => {
    expect(placeSession({ cwd: '/Users/someone', worktreePath: null }, checkouts)).toEqual({
      projectId: null,
      checkoutPath: null
    })
  })
})

describe('isActiveProject', () => {
  it('is inactive with nothing in flight', () => {
    const project = makeProject('/dev/a', { branches: [makeBranch('main')] })
    expect(isActiveProject(project, 0)).toBe(false)
  })

  it('is active with an open session', () => {
    expect(isActiveProject(makeProject('/dev/a'), 1)).toBe(true)
  })

  it('is active with an extra worktree that is not missing', () => {
    expect(isActiveProject(makeProject('/dev/a', { worktrees: [makeWorktree('/dev/a-wt')] }), 0)).toBe(true)
  })

  it('ignores a missing worktree', () => {
    const project = makeProject('/dev/a', { worktrees: [makeWorktree('/dev/a-wt', { missing: true })] })
    expect(isActiveProject(project, 0)).toBe(false)
  })

  it('is active with an unmerged branch', () => {
    expect(isActiveProject(makeProject('/dev/a', { branches: [makeBranch('x', { unmerged: true })] }), 0)).toBe(true)
  })
})
