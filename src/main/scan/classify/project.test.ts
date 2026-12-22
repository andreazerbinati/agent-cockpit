import { describe, expect, it } from 'vitest'
import { classifyProject, DEFAULT_CLASSIFY_OPTIONS } from './index'
import { branch, facts, NOW, stash, worktree } from './factories'

describe('stashes', () => {
  it('are always review with the code stash', () => {
    const p = classifyProject(
      facts({ stashes: [stash(), stash({ ref: 'stash@{1}', sha: 'f'.repeat(40), branch: null, branchExists: null })] }),
      NOW
    )
    expect(p.stashes.map((s) => s.verdict)).toEqual([
      { class: 'review', reason: 'stash' },
      { class: 'review', reason: 'stash' }
    ])
    expect(p.stashes[0]?.message).toBe('half done')
  })
})

describe('classifyProject', () => {
  it('has the default thresholds', () => {
    expect(DEFAULT_CLASSIFY_OPTIONS).toEqual({ staleDays: 60, recentDays: 3 })
  })

  it('keeps the facts and the order of the items', () => {
    const input = facts({
      branches: [branch({ name: 'b' }), branch({ name: 'a' })],
      worktrees: [worktree({ path: '/z' }), worktree({ path: '/y' })]
    })
    const p = classifyProject(input, NOW)
    expect(p.branches.map((b) => b.name)).toEqual(['b', 'a'])
    expect(p.worktrees.map((w) => w.path)).toEqual(['/z', '/y'])
    expect(p.name).toBe(input.name)
    expect(p.mainCheckout).toEqual(input.mainCheckout)
  })

  it('does not change its input and is deterministic', () => {
    const input = facts({
      branches: [branch({ mergedInto: 'origin/main' })],
      worktrees: [worktree({ branch: 'feat-x', detached: false, locked: true })]
    })
    const copy = structuredClone(input)
    const first = classifyProject(input, NOW)
    const second = classifyProject(input, NOW)
    expect(input).toEqual(copy)
    expect(second).toEqual(first)
  })

  it('ignores options set to undefined', () => {
    const p = classifyProject(
      facts({ branches: [branch({ tipDate: NOW - 70 * 86_400_000 })] }),
      NOW,
      { staleDays: undefined }
    )
    expect(p.branches[0]?.verdict.reason).toBe('stale')
  })
})
