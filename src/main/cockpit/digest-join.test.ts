import { describe, expect, it } from 'vitest'
import { chooseAgeRef, placeDigest } from './digest-join'
import { checkoutsOf } from './session-join'
import { makeBranch, makeProject, makeWorktree } from './testing'

describe('placeDigest', () => {
  const checkouts = [
    ...checkoutsOf(makeProject('/dev/app', { worktrees: [makeWorktree('/dev/app/.wt/one'), makeWorktree('/dev/app-wt')] })),
    ...checkoutsOf(makeProject('/dev/other'))
  ]

  it('finds the project of its main checkout, of a folder inside it and of a worktree', () => {
    expect(placeDigest('/dev/app', checkouts)).toBe('/dev/app')
    expect(placeDigest('/dev/app/src/x', checkouts)).toBe('/dev/app')
    expect(placeDigest('/dev/app-wt', checkouts)).toBe('/dev/app')
    expect(placeDigest('/dev/other', checkouts)).toBe('/dev/other')
  })

  it('lets the longest checkout win, so a worktree nested in a main checkout is the same project here and a nested project wins', () => {
    const nested = [...checkouts, ...checkoutsOf(makeProject('/dev/app/packages/lib'))]
    expect(placeDigest('/dev/app/.wt/one', checkouts)).toBe('/dev/app')
    expect(placeDigest('/dev/app/packages/lib/src', nested)).toBe('/dev/app/packages/lib')
    expect(placeDigest('/dev/app/packages', nested)).toBe('/dev/app')
  })

  it('compares by path segments, never by prefix', () => {
    expect(placeDigest('/dev/app-three', checkouts)).toBeNull()
    expect(placeDigest('/dev/ap', checkouts)).toBeNull()
  })

  it('gives null for a null path and for a path of no project', () => {
    expect(placeDigest(null, checkouts)).toBeNull()
    expect(placeDigest('/etc', checkouts)).toBeNull()
    expect(placeDigest('/dev/app', [])).toBeNull()
  })
})

describe('chooseAgeRef', () => {
  const project = (overrides: Parameters<typeof makeProject>[1] = {}) =>
    makeProject('/dev/app', { branches: [makeBranch('feat-x'), makeBranch('main')], ...overrides })

  it('uses the digest branch when the project has that local branch', () => {
    expect(chooseAgeRef(project(), 'feat-x')).toEqual({ gitRef: 'refs/heads/feat-x', shown: 'feat-x' })
    expect(chooseAgeRef(project(), 'main')).toEqual({ gitRef: 'refs/heads/main', shown: 'main' })
  })

  it('compares the branch name exactly', () => {
    for (const branch of ['feat', 'FEAT-X', 'feat-x ', 'refs/heads/feat-x', 'origin/main']) {
      expect(chooseAgeRef(project(), branch).shown).toBe('origin/main')
    }
  })

  it('falls back to origin/<default branch> when the branch is gone or absent', () => {
    expect(chooseAgeRef(project(), 'gone')).toEqual({ gitRef: 'refs/remotes/origin/main', shown: 'origin/main' })
    expect(chooseAgeRef(project(), null)).toEqual({ gitRef: 'refs/remotes/origin/main', shown: 'origin/main' })
  })

  it('prefers the default branch over the other long-lived ones, and takes the first when the default is not among them', () => {
    const both = project({ defaultBranch: 'main', longLivedBranches: ['origin/develop', 'origin/main'] })
    expect(chooseAgeRef(both, null).shown).toBe('origin/main')
    const neither = project({ defaultBranch: 'trunk', longLivedBranches: ['origin/develop', 'origin/main'] })
    expect(chooseAgeRef(neither, null)).toEqual({ gitRef: 'refs/remotes/origin/develop', shown: 'origin/develop' })
    const unknown = project({ defaultBranch: null, longLivedBranches: ['origin/develop'] })
    expect(chooseAgeRef(unknown, null).shown).toBe('origin/develop')
  })

  it('falls back to HEAD without a long-lived branch', () => {
    const bare = project({ longLivedBranches: [] })
    expect(chooseAgeRef(bare, 'gone')).toEqual({ gitRef: 'HEAD', shown: 'HEAD' })
    expect(chooseAgeRef(bare, null)).toEqual({ gitRef: 'HEAD', shown: 'HEAD' })
  })
})
