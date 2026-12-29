import { describe, expect, it } from 'vitest'
import { checkoutsOf, followAppWorktrees, isActiveProject, isInside, placeCloudSession, placeSession, workOf } from './session-join'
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

describe('workOf', () => {
  const app = makeProject('/dev/app', {
    worktrees: [
      makeWorktree('/dev/app/.claude/worktrees/feat', { branch: 'feat' }),
      makeWorktree('/dev/app-gone', { branch: 'gone', missing: true })
    ]
  })
  app.mainCheckout.branch = 'main'
  const checkouts = [...checkoutsOf(app), ...checkoutsOf(makeProject('/dev/other'))]
  const work = (lastPlace: { cwd: string; branch: string | null } | null, cwd = '/dev/app', branch: string | null = null) =>
    workOf({ branch, lastPlace }, placeSession({ cwd, worktreePath: null }, checkouts), checkouts)

  it('takes the branch of the transcript in the checkout of the session, with the one there now', () => {
    expect(work({ cwd: '/dev/app/src', branch: 'fix/a' })).toEqual({
      branch: 'fix/a',
      path: '/dev/app',
      missing: false,
      branchNow: 'main'
    })
  })

  it('takes the branch git has in another worktree: the transcript names the one of the session', () => {
    expect(work({ cwd: '/dev/app/.claude/worktrees/feat/src', branch: 'fix/a' })).toEqual({
      branch: 'feat',
      path: '/dev/app/.claude/worktrees/feat',
      missing: false,
      branchNow: 'feat'
    })
  })

  it('names a removed worktree of Claude Code instead of the checkout around it', () => {
    expect(work({ cwd: '/dev/app/.claude/worktrees/old/src', branch: 'old' })).toEqual({
      branch: 'old',
      path: '/dev/app/.claude/worktrees/old',
      missing: true,
      branchNow: null
    })
  })

  it('marks a worktree git still lists but whose folder is gone', () => {
    expect(work({ cwd: '/dev/app-gone', branch: 'x' })).toMatchObject({ branch: 'gone', missing: true, branchNow: null })
  })

  it('stays in the checkout of the session when the shell went to another project or outside', () => {
    expect(work({ cwd: '/dev/other', branch: 'fix/a' })).toMatchObject({ branch: 'fix/a', path: '/dev/app' })
    expect(work({ cwd: '/tmp', branch: 'fix/a' })).toMatchObject({ branch: 'fix/a', path: '/dev/app' })
  })

  it('falls back to the branch of the record without a transcript', () => {
    expect(work(null, '/dev/app', 'rec')).toMatchObject({ branch: 'rec', path: '/dev/app' })
    expect(work(null)).toMatchObject({ branch: null, path: '/dev/app' })
  })

  it('is null outside every project', () => {
    expect(work({ cwd: '/dev/app', branch: 'main' }, '/tmp')).toBeNull()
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

  it('is not made active by a branch kept as reference, only by one whose mark no longer holds', () => {
    const withMark = (held: boolean) =>
      makeProject('/dev/a', { branches: [makeBranch('x', { unmerged: true, reference: { note: '', held } })] })
    expect(isActiveProject(withMark(true), 0)).toBe(false)
    expect(isActiveProject(withMark(false), 0)).toBe(true)
  })
})

describe('placeCloudSession', () => {
  const ssh = makeProject('/dev/a', { origin: 'git@github.com:Acme/App.git' })
  const https = makeProject('/dev/b', {
    origin: 'https://github.com/acme/app',
    branches: [makeBranch('claude/feat')]
  })
  const other = makeProject('/dev/c', { origin: 'git@gitlab.example.com:acme/app.git' })
  const projects = [other, makeProject('/dev/none', { origin: null }), ssh, https]
  const place = (repository: string | null, branch: string | null = null) =>
    placeCloudSession({ repository, branch }, projects)

  it('finds the project by its repository, whatever the form of the URL and the case', () => {
    expect(place('github.com/acme/App')).toEqual({ projectId: '/dev/a', checkoutPath: null })
    expect(place('gitlab.example.com/acme/app').projectId).toBe('/dev/c')
  })

  it('prefers the clone that has the branch', () => {
    expect(place('github.com/acme/app', 'claude/feat').projectId).toBe('/dev/b')
  })

  it('places nothing without a repository or without a clone of it', () => {
    expect(place(null).projectId).toBeNull()
    expect(place('github.com/acme/other').projectId).toBeNull()
  })
})

describe('followAppWorktrees', () => {
  const facts = makeProject('/dev/app', {
    worktrees: [
      makeWorktree('/wt/used'),
      makeWorktree('/wt/archived', { origin: 'claude-app', appManaged: 'name' }),
      makeWorktree('/wt/free', { origin: 'claude-app', appManaged: 'name' }),
      makeWorktree('/wt/by-hand', { origin: 'claude', appManaged: 'name' })
    ]
  })
  const of = (listed: Parameters<typeof followAppWorktrees>[1]): unknown[] =>
    followAppWorktrees(facts, listed, (id) => id === 'local_open').worktrees.map((w) => [w.origin, w.appManaged])

  it('lets the list of the app decide, and an open session only keep a worktree', () => {
    const listed = new Map([
      ['/wt/used', 'local_open'],
      ['/wt/archived', 'local_archived'],
      ['/wt/free', null]
    ])
    expect(of(listed)).toEqual([
      ['claude-app', 'session'],
      ['claude-app', null],
      ['claude-app', null],
      ['claude', null]
    ])
  })

  it('goes by the folder names without the list', () => {
    expect(of(null)).toEqual([
      ['other', null],
      ['claude-app', 'name'],
      ['claude-app', 'name'],
      ['claude', 'name']
    ])
  })
})
