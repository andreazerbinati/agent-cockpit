import { describe, expect, it } from 'vitest'
import { branch, classifyWith, daysAgo, mergeRequest, tree, worktree } from './factories'
import type { TreeState } from '@shared/model'
import { describeReason } from '@shared/reasons'

describe('worktree rule 1: missing', () => {
  it('is safe', () => {
    const p = classifyWith([worktree({ missing: true, sha: null, tree: null })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'safe', reason: 'worktree-missing' })
    expect(p.worktrees[0]?.unmerged).toBe(false)
  })

  it('wins over a worktree of the Claude app', () => {
    const p = classifyWith([worktree({ missing: true, sha: null, tree: null, appManaged: 'session' })])
    expect(p.worktrees[0]?.verdict.reason).toBe('worktree-missing')
  })

  it('is keep when it is locked, since git does not remove its record', () => {
    const p = classifyWith([worktree({ missing: true, sha: null, tree: null, appManaged: 'name', locked: true })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'keep', reason: 'locked' })
  })

  it('is not made keep by recent use and does not touch its branch', () => {
    const p = classifyWith(
      [worktree({ missing: true, sha: null, tree: null, branch: 'feat-x', detached: false })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.worktrees[0]?.verdict.class).toBe('safe')
    expect(p.branches[0]?.verdict.reason).toBe('merged-into-long-lived')
  })
})

describe('worktree rule 2: managed by the Claude app', () => {
  it('is keep', () => {
    const p = classifyWith([worktree({ appManaged: 'session' })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'keep', reason: 'claude-app-managed', data: { by: 'session' } })
  })

  it('does not hold for one the app created and does not use', () => {
    const p = classifyWith([
      worktree({ origin: 'claude-app' }),
      worktree({ origin: 'claude-app', tree: tree({ modified: 1 }) })
    ])
    expect(p.worktrees.map((w) => w.verdict.reason)).toEqual(['detached-on-remote', 'uncommitted-work'])
  })

  it('wins over a lock', () => {
    const p = classifyWith([worktree({ appManaged: 'name', locked: true })])
    expect(p.worktrees[0]?.verdict.reason).toBe('claude-app-managed')
  })

  it('stays keep when dirty', () => {
    const p = classifyWith([worktree({ appManaged: 'session', tree: tree({ modified: 4 }) })])
    expect(p.worktrees[0]?.verdict.reason).toBe('claude-app-managed')
  })
})

describe('worktree rule 3: locked', () => {
  it('is keep', () => {
    const p = classifyWith([worktree({ locked: true })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'keep', reason: 'locked' })
  })

  it('has the reason of the lock', () => {
    const { verdict } = classifyWith([worktree({ locked: true, lockReason: 'on a USB disk' })]).worktrees[0]!
    expect(describeReason(verdict)).toBe('Locked: on a USB disk')
  })

  it('wins over a failed git status', () => {
    const p = classifyWith([worktree({ locked: true, tree: tree({ statusOk: false }) })])
    expect(p.worktrees[0]?.verdict.reason).toBe('locked')
  })

  it('wins over a dirty tree', () => {
    const p = classifyWith([worktree({ locked: true, tree: tree({ untracked: 1 }) })])
    expect(p.worktrees[0]?.verdict.reason).toBe('locked')
  })
})

describe('worktree rule 4: git status failed', () => {
  it('is review', () => {
    const p = classifyWith([worktree({ tree: tree({ statusOk: false }) })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'review', reason: 'status-failed' })
  })

  it('wins over an operation in progress', () => {
    const p = classifyWith([worktree({ tree: tree({ statusOk: false, ops: ['merge'] }) })])
    expect(p.worktrees[0]?.verdict.reason).toBe('status-failed')
  })
})

describe('worktree rule 5: uncommitted work', () => {
  it('is pending with the counts', () => {
    const p = classifyWith([worktree({ tree: tree({ modified: 2, untracked: 3 }) })])
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'pending',
      reason: 'uncommitted-work',
      data: { modified: 2, untracked: 3 }
    })
  })

  it('is pending for an operation in progress alone', () => {
    const p = classifyWith([worktree({ tree: tree({ ops: ['merge', 'rebase'] }) })])
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'pending',
      reason: 'uncommitted-work',
      data: { ops: 'merge/rebase' }
    })
  })

  it('wins over the branch verdict', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ modified: 1 }) })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.worktrees[0]?.verdict.reason).toBe('uncommitted-work')
  })
})

describe('worktree rule 6: on a branch', () => {
  it('copies the class of the branch and names its reason', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false })],
      [branch({ ahead: 2 })]
    )
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'pending',
      reason: 'clean-branch',
      data: { commits: 2, branchReason: 'unpushed' }
    })
  })

  it('takes unmerged from the branch', () => {
    const p = classifyWith(
      [
        worktree({ path: '/a', branch: 'merged', detached: false, localOnlyCommits: 5 }),
        worktree({ path: '/b', branch: 'open', detached: false })
      ],
      [branch({ name: 'merged', mergedInto: 'origin/main' }), branch({ name: 'open', ahead: 1 })]
    )
    expect(p.worktrees.map((w) => w.unmerged)).toEqual([false, true])
  })

  it('becomes review when the branch is keep and the worktree is idle longer than the stale days', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(80) }) })],
      [branch()]
    )
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'review',
      reason: 'clean-idle-branch',
      data: { branchReason: 'in-sync', idleDays: 80 }
    })
  })

  it('stays keep when the idle time is within the stale days', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(40) }) })],
      [branch()]
    )
    expect(p.worktrees[0]?.verdict.class).toBe('keep')
  })

  it('is not idle at 60 whole days, and is at 61', () => {
    const on = (activityAt: number) =>
      classifyWith([worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt }) })], [branch()])
    expect(on(daysAgo(61) + 1).worktrees[0]?.verdict.reason).toBe('clean-branch')
    expect(on(daysAgo(61)).worktrees[0]?.verdict.reason).toBe('clean-idle-branch')
  })

  it('honors the staleDays option', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(10) }) })],
      [branch()],
      { staleDays: 7 }
    )
    expect(p.worktrees[0]?.verdict.reason).toBe('clean-idle-branch')
  })

  it('does not turn a non-keep branch class into review by idleness', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(80) }) })],
      [branch({ ahead: 1 })]
    )
    expect(p.worktrees[0]?.verdict.class).toBe('pending')
  })
})

describe('worktree rule 6: on a branch kept as reference', () => {
  const marks = new Map([['feat-x', { tip: 'a'.repeat(40), note: '' }]])
  const on = (treeState: Partial<TreeState>) =>
    classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree(treeState) })],
      [branch({ ahead: 2 })],
      undefined,
      marks
    )

  it('takes the class of the branch when it is clean', () => {
    const p = on({})
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'keep',
      reason: 'clean-branch',
      data: { branchReason: 'kept-as-reference' }
    })
    expect(p.worktrees[0]?.unmerged).toBe(true)
  })

  it('needs a look when it is clean and idle longer than the stale days', () => {
    expect(on({ activityAt: daysAgo(80) }).worktrees[0]?.verdict).toEqual({
      class: 'review',
      reason: 'clean-idle-branch',
      data: { branchReason: 'kept-as-reference', idleDays: 80 }
    })
  })

  it('stays pending with uncommitted work', () => {
    const p = on({ modified: 1 })
    expect(p.worktrees[0]?.verdict.class).toBe('pending')
    expect(p.branches[0]?.verdict.reason).toBe('kept-as-reference')
  })
})

describe('worktree rule 7: detached, every commit is on a remote', () => {
  it('is safe', () => {
    const p = classifyWith([worktree({ localOnlyCommits: 0 })])
    expect(p.worktrees[0]?.verdict).toEqual({ class: 'safe', reason: 'detached-on-remote' })
    expect(p.worktrees[0]?.unmerged).toBe(false)
  })
})

describe('worktree rule 8: detached with local-only commits', () => {
  it('is pending and unmerged', () => {
    const p = classifyWith([worktree({ localOnlyCommits: 3 })])
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'pending',
      reason: 'detached-local-commits',
      data: { commits: 3 }
    })
    expect(p.worktrees[0]?.unmerged).toBe(true)
  })

  it('is pending with 0 commits when the count could not be read (only a count of 0 proves it is safe)', () => {
    const p = classifyWith([worktree({ localOnlyCommits: null })])
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'pending',
      reason: 'detached-local-commits',
      data: { commits: 0 }
    })
    expect(p.worktrees[0]?.unmerged).toBe(false)
  })

  it('is treated as detached when its branch is not among the branches', () => {
    const p = classifyWith([worktree({ branch: 'ghost', detached: false, localOnlyCommits: 2 })])
    expect(p.worktrees[0]?.verdict.reason).toBe('detached-local-commits')
    expect(p.worktrees[0]?.unmerged).toBe(true)
  })
})

describe('worktree rule 9: safe worktree with recent activity', () => {
  it('becomes keep', () => {
    const p = classifyWith([worktree({ tree: tree({ activityAt: daysAgo(1) }) })])
    expect(p.worktrees[0]?.verdict).toEqual({
      class: 'keep',
      reason: 'recently-used',
      data: { wrapped: 'detached-on-remote', recentDays: 3 }
    })
  })

  it('also applies to a worktree whose branch is safe', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(1) }) })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.worktrees[0]?.verdict).toMatchObject({
      class: 'keep',
      reason: 'recently-used',
      data: { wrapped: 'clean-branch', branchReason: 'merged-into-long-lived', target: 'origin/main' }
    })
  })

  it('stays safe when the activity is older than the recent days', () => {
    const p = classifyWith([worktree({ tree: tree({ activityAt: daysAgo(4) }) })])
    expect(p.worktrees[0]?.verdict.class).toBe('safe')
  })

  it('applies just under the recent days, not at exactly that age', () => {
    const at = (activityAt: number) => classifyWith([worktree({ tree: tree({ activityAt }) })]).worktrees[0]?.verdict.reason
    expect(at(daysAgo(3) + 1)).toBe('recently-used')
    expect(at(daysAgo(3))).toBe('detached-on-remote')
  })

  it('leaves a worktree that is not safe alone', () => {
    const p = classifyWith([worktree({ localOnlyCommits: 3, tree: tree({ activityAt: daysAgo(1) }) })])
    expect(p.worktrees[0]?.verdict.reason).toBe('detached-local-commits')
  })

  it('does not apply when the activity time could not be read', () => {
    const p = classifyWith([worktree({ tree: tree({ activityAt: 0 }) })])
    expect(p.worktrees[0]?.verdict.class).toBe('safe')
  })

  it('honors the recentDays option', () => {
    const p = classifyWith([worktree({ tree: tree({ activityAt: daysAgo(5) }) })], [], { recentDays: 7 })
    expect(p.worktrees[0]?.verdict.reason).toBe('recently-used')
  })
})

describe('post-adjustment: safe branch whose worktree stays', () => {
  it('becomes keep when the worktree is not safe', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, locked: true })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.branches[0]?.verdict).toEqual({
      class: 'keep',
      reason: 'worktree-stays',
      data: { target: 'origin/main', wrapped: 'merged-into-long-lived' }
    })
    expect(p.worktrees[0]?.verdict.reason).toBe('locked')
  })

  it('becomes keep when the worktree was made keep by recent use', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(1) }) })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.branches[0]?.verdict.reason).toBe('worktree-stays')
  })

  it('stays safe when the worktree is safe too', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false })],
      [branch({ mergedInto: 'origin/main' })]
    )
    expect(p.worktrees[0]?.verdict.class).toBe('safe')
    expect(p.branches[0]?.verdict.class).toBe('safe')
  })

  it('leaves a branch that is not safe alone', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, locked: true })],
      [branch({ ahead: 1 })]
    )
    expect(p.branches[0]?.verdict.reason).toBe('unpushed')
  })

  it('uses the branch verdict as the main-checkout adjustment left it', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, locked: true })],
      [branch({ mergedInto: 'origin/main', checkedOutInMain: true })]
    )
    expect(p.branches[0]?.verdict.reason).toBe('checked-out-in-main')
  })
})

describe('worktree with a merged-MR branch', () => {
  it('copies the squash-merge verdict', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(20) }) })],
      [branch({ mergeRequests: [mergeRequest({ state: 'merged', tipCovered: true, mergedAt: daysAgo(10) })] })]
    )
    expect(p.worktrees[0]?.verdict.class).toBe('safe')
    expect(p.worktrees[0]?.verdict.data).toMatchObject({ branchReason: 'mr-merged', iid: 1 })
  })
})
