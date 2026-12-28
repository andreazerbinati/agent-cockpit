import { describe, expect, it } from 'vitest'
import { longLivedMerges } from './branch'
import { branch, classifyBranchOf as run, daysAgo, mainCheckout, mergeRequest, NOW } from './factories'
import type { BranchFacts } from '@shared/model'
import type { ReferenceMark } from '@shared/references'

const merged = (overrides: Parameters<typeof mergeRequest>[0] = {}) =>
  mergeRequest({ state: 'merged', mergedAt: Date.UTC(2026, 4, 2, 9, 30), ...overrides })

describe('branch rule 1: long-lived branch with commits not pushed', () => {
  it('is pending', () => {
    const b = run({ name: 'main', isLongLived: true, ahead: 2 })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'unpushed-on-long-lived', data: { commits: 2 } })
  })
})

describe('branch rule 2: long-lived branch', () => {
  it('is keep', () => {
    const b = run({ name: 'release/1.0', isLongLived: true })
    expect(b.verdict).toEqual({ class: 'keep', reason: 'long-lived' })
  })

  it('wins over an open merge request', () => {
    const b = run({ isLongLived: true, mergeRequests: [mergeRequest()] })
    expect(b.verdict.reason).toBe('long-lived')
  })
})

describe('branch rule 3: open merge request', () => {
  it('is pending with the MR number', () => {
    const b = run({ mergeRequests: [mergeRequest({ iid: 42 })] })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'mr-open', data: { iid: 42 } })
  })

  it('adds the commits not pushed', () => {
    const b = run({ ahead: 3, mergeRequests: [mergeRequest({ iid: 42 })] })
    expect(b.verdict.data).toEqual({ iid: 42, commits: 3 })
  })

  it('wins over a tip that is already in a long-lived branch', () => {
    const b = run({ mergedInto: 'origin/main', mergeRequests: [mergeRequest()] })
    expect(b.verdict.reason).toBe('mr-open')
  })
})

describe('branch rule 4: tip in a long-lived branch and a merged MR exists', () => {
  it('comes after an open MR', () => {
    const b = run({ mergedInto: 'origin/main', mergeRequests: [mergeRequest({ iid: 2 }), merged({ iid: 1 })] })
    expect(b.verdict.reason).toBe('mr-open')
  })

  it('wins over a merged MR that covers the tip', () => {
    const b = run({ mergedInto: 'origin/main', mergeRequests: [merged({ tipCovered: true })] })
    expect(b.verdict.reason).toBe('mr-merged-tip-in-long-lived')
  })

  it.each([
    ['a recent reflog', 1],
    ['no commits of its own', 10]
  ])('wins over %s, without an upstream', (_, days) => {
    const b = run({
      mergedInto: 'origin/main',
      upstream: null,
      lastReflogAt: daysAgo(days),
      mergeRequests: [merged({ iid: 7 })]
    })
    expect(b.verdict.reason).toBe('mr-merged-tip-in-long-lived')
  })

  it('is safe', () => {
    const b = run({ mergedInto: 'origin/main', mergeRequests: [merged({ iid: 7 })] })
    expect(b.verdict).toEqual({
      class: 'safe',
      reason: 'mr-merged-tip-in-long-lived',
      data: { iid: 7, target: 'origin/main' }
    })
  })

  it('names the newest merged MR', () => {
    const b = run({
      mergedInto: 'origin/main',
      mergeRequests: [merged({ iid: 7, mergedAt: daysAgo(20) }), merged({ iid: 9, mergedAt: daysAgo(2) })]
    })
    expect(b.verdict.data).toMatchObject({ iid: 9 })
  })
})

describe('branch rule 5: tip in a long-lived branch, no merged MR, has an upstream', () => {
  it('is safe', () => {
    const b = run({ mergedInto: 'origin/main', upstream: 'origin/feat-x' })
    expect(b.verdict).toEqual({ class: 'safe', reason: 'merged-into-long-lived', data: { target: 'origin/main' } })
  })

  it('wins over a recent reflog', () => {
    const b = run({ mergedInto: 'origin/main', lastReflogAt: daysAgo(1) })
    expect(b.verdict.reason).toBe('merged-into-long-lived')
  })

  it('also holds when the upstream was deleted on the remote', () => {
    const b = run({ mergedInto: 'origin/main', upstream: 'origin/feat-x', upstreamGone: true })
    expect(b.verdict.reason).toBe('merged-into-long-lived')
  })
})

describe('branch rule 6: tip in a long-lived branch, no upstream, reflog younger than the recent days', () => {
  it('is keep (new branch)', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(1) })
    expect(b.verdict).toEqual({ class: 'keep', reason: 'new-branch' })
  })

  it('is keep just under the recent-days age', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(3) + 1 })
    expect(b.verdict.reason).toBe('new-branch')
  })

  it('honors the recentDays option', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(5) }, {}, { recentDays: 7 })
    expect(b.verdict.reason).toBe('new-branch')
  })
})

describe('branch rule 7: tip in a long-lived branch, no upstream, older', () => {
  it('is safe', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(10) })
    expect(b.verdict).toEqual({ class: 'safe', reason: 'no-own-commits', data: { target: 'origin/main' } })
  })

  it('is safe when the reflog could not be read', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: null })
    expect(b.verdict.reason).toBe('no-own-commits')
  })

  it('is safe at exactly the recent-days age', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(3) })
    expect(b.verdict.class).toBe('safe')
  })
})

describe('branch rule 8: squash merge, merged MR covers the tip', () => {
  it('is safe with the target and the merge date', () => {
    const b = run({ mergeRequests: [merged({ iid: 11, targetBranch: 'develop', tipCovered: true })] })
    expect(b.verdict).toEqual({
      class: 'safe',
      reason: 'mr-merged',
      data: { iid: 11, target: 'develop', date: '2026-05-02' }
    })
  })

  it('looks at every merged MR, not only the newest', () => {
    const b = run({
      mergeRequests: [
        merged({ iid: 1, mergedAt: daysAgo(30), tipCovered: true }),
        merged({ iid: 2, mergedAt: daysAgo(2), tipCovered: false })
      ]
    })
    expect(b.verdict).toMatchObject({ class: 'safe', reason: 'mr-merged', data: { iid: 1 } })
  })

  it('does not trust an unknown cover', () => {
    const b = run({ mergeRequests: [merged({ tipCovered: null })] })
    expect(b.verdict.reason).not.toBe('mr-merged')
  })

  it('needs the MR sha', () => {
    const b = run({ mergeRequests: [merged({ sha: null, tipCovered: true })] })
    expect(b.verdict.reason).not.toBe('mr-merged')
  })

  it('leaves the date out when the merge time is unknown', () => {
    const b = run({ mergeRequests: [merged({ mergedAt: null, tipCovered: true })] })
    expect(b.verdict.data).toEqual({ iid: 1, target: 'main' })
  })
})

describe('branch rule 9: kept as reference', () => {
  const marked = (mark: Partial<ReferenceMark> = {}) =>
    new Map([['feat-x', { tip: 'a'.repeat(40), note: 'Canvas or SVG', ...mark }]])
  const kept = (branchFacts: Partial<BranchFacts>, marks = marked(), withMergeRequestData = false) =>
    run(branchFacts, { withMergeRequestData }, undefined, marks)

  it('is keep, with the note, and still unmerged', () => {
    const b = kept({})
    expect(b.verdict).toEqual({ class: 'keep', reason: 'kept-as-reference' })
    expect(b.reference).toEqual({ note: 'Canvas or SVG', held: true })
    expect(b.unmerged).toBe(true)
  })

  it('is keep with an empty note', () => {
    expect(kept({}, marked({ note: '' })).reference).toEqual({ note: '', held: true })
  })

  it('has no reference without marks, or without a mark of its own', () => {
    expect(run({}).reference).toBeNull()
    expect(kept({ name: 'other' }).reference).toBeNull()
    expect(kept({ name: 'other' }).verdict.reason).toBe('in-sync')
  })

  it.each([
    ['a branch never pushed', { upstream: null, localOnlyCommits: 3 }],
    ['commits not pushed', { ahead: 2 }],
    ['an upstream that is gone', { upstreamGone: true }],
    ['a stale tip', { tipDate: daysAgo(90) }],
    ['a merged MR that does not cover the tip', { mergeRequests: [merged({ commitsAfter: 2 })] }],
    ['a closed MR', { mergeRequests: [mergeRequest({ state: 'closed' })] }]
  ])('wins over %s', (_name, branchFacts) => {
    expect(kept(branchFacts, marked(), true).verdict).toEqual({ class: 'keep', reason: 'kept-as-reference' })
  })

  it('lapses when the branch moves, and leaves the note', () => {
    const b = kept({ sha: 'f'.repeat(40), ahead: 1 })
    expect(b.verdict.reason).toBe('unpushed')
    expect(b.reference).toEqual({ note: 'Canvas or SVG', held: false })
  })

  it.each([
    ['has an open MR', { mergeRequests: [mergeRequest()] }, 'mr-open'],
    ['is in a long-lived branch', { mergedInto: 'origin/main' }, 'merged-into-long-lived'],
    ['is covered by a merged MR', { mergeRequests: [merged({ tipCovered: true })] }, 'mr-merged'],
    ['is long-lived', { isLongLived: true }, 'long-lived']
  ])('does not hold while the branch %s', (_name, branchFacts, reason) => {
    const b = kept(branchFacts)
    expect(b.verdict.reason).toBe(reason)
    expect(b.reference).toEqual({ note: 'Canvas or SVG', held: false })
  })

  it('stays keep in the main checkout', () => {
    expect(kept({ checkedOutInMain: true }).verdict).toEqual({ class: 'keep', reason: 'kept-as-reference' })
  })
})

describe('branch rule 10: merged MR that does not cover the tip', () => {
  it('is review with the commits made after the merge', () => {
    const b = run({ mergeRequests: [merged({ iid: 5, tipCovered: false, commitsAfter: 2 })] })
    expect(b.verdict).toEqual({
      class: 'review',
      reason: 'mr-merged-with-later-commits',
      data: { iid: 5, commits: 2 }
    })
  })

  it('is review with a differing tip when the count is unknown', () => {
    const b = run({ mergeRequests: [merged({ iid: 5, tipCovered: null, commitsAfter: null })] })
    expect(b.verdict).toEqual({ class: 'review', reason: 'mr-merged-tip-differs', data: { iid: 5 } })
  })

  it('counts the commits of the newest merged MR', () => {
    const b = run({
      mergeRequests: [
        merged({ iid: 5, mergedAt: daysAgo(30), commitsAfter: 9 }),
        merged({ iid: 6, mergedAt: daysAgo(1), commitsAfter: 1 })
      ]
    })
    expect(b.verdict.data).toEqual({ iid: 6, commits: 1 })
  })

  it('wins over an upstream that is gone', () => {
    const b = run({ upstreamGone: true, mergeRequests: [merged({ commitsAfter: 1 })] })
    expect(b.verdict.reason).toBe('mr-merged-with-later-commits')
  })
})

describe('branch rule 11: upstream gone', () => {
  it('is review with the local-only commits', () => {
    const b = run({ upstreamGone: true, localOnlyCommits: 4 })
    expect(b.verdict).toEqual({ class: 'review', reason: 'upstream-gone', data: { commits: 4 } })
  })

  it('counts an unknown number as 0', () => {
    const b = run({ upstreamGone: true, localOnlyCommits: null })
    expect(b.verdict.data).toEqual({ commits: 0 })
  })

  it('says no MR was found when MR data is present and there is no closed MR', () => {
    const b = run({ upstreamGone: true, localOnlyCommits: 1 }, { withMergeRequestData: true })
    expect(b.verdict.data).toEqual({ commits: 1, noMr: 1 })
  })

  it('wins over a missing upstream', () => {
    const b = run({ upstreamGone: true, upstream: null, localOnlyCommits: 2 })
    expect(b.verdict.reason).toBe('upstream-gone')
  })

  it('mentions a closed MR instead', () => {
    const b = run(
      { upstreamGone: true, localOnlyCommits: 1, mergeRequests: [mergeRequest({ iid: 3, state: 'closed' })] },
      { withMergeRequestData: true }
    )
    expect(b.verdict.data).toEqual({ commits: 1, closedIid: 3 })
  })
})

describe('branch rule 12: no upstream, commits only local', () => {
  it('is pending (never pushed)', () => {
    const b = run({ upstream: null, localOnlyCommits: 2 })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'never-pushed', data: { commits: 2 } })
  })

  it('mentions a closed MR', () => {
    const b = run({ upstream: null, localOnlyCommits: 2, mergeRequests: [mergeRequest({ iid: 8, state: 'closed' })] })
    expect(b.verdict.data).toEqual({ commits: 2, closedIid: 8 })
  })
})

describe('branch rule 13: no upstream, all commits on a remote branch', () => {
  it('is review', () => {
    const b = run({ upstream: null, localOnlyCommits: 0 })
    expect(b.verdict).toEqual({ class: 'review', reason: 'no-upstream-on-remote' })
  })

  it('is review when the count is unknown (unknown counts as 0)', () => {
    const b = run({ upstream: null, localOnlyCommits: null })
    expect(b.verdict.reason).toBe('no-upstream-on-remote')
  })
})

describe('branch rule 14: commits not pushed', () => {
  it('comes after a missing upstream', () => {
    const b = run({ upstream: null, ahead: 2, localOnlyCommits: 0 })
    expect(b.verdict.reason).toBe('no-upstream-on-remote')
  })

  it('wins over an old tip', () => {
    const b = run({ ahead: 3, tipDate: daysAgo(90) })
    expect(b.verdict.reason).toBe('unpushed')
  })

  it('is pending', () => {
    const b = run({ ahead: 3 })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'unpushed', data: { commits: 3 } })
  })
})

describe('branch rule 15: pushed and untouched for more than the stale days', () => {
  it('is review with the age in whole days', () => {
    const b = run({ tipDate: daysAgo(71) + 1000 })
    expect(b.verdict).toEqual({ class: 'review', reason: 'stale', data: { days: 70 } })
  })

  it('is not stale at 60 whole days (whole days, more than the stale days)', () => {
    expect(run({ tipDate: daysAgo(60) - 1000 }).verdict.class).toBe('keep')
    expect(run({ tipDate: daysAgo(61) }).verdict.reason).toBe('stale')
  })

  it('says no MR when MR data is present', () => {
    const b = run({ tipDate: daysAgo(90) }, { withMergeRequestData: true })
    expect(b.verdict.data).toEqual({ days: 90, noMr: 1 })
  })

  it('honors the staleDays option', () => {
    const b = run({ tipDate: daysAgo(10) }, {}, { staleDays: 7 })
    expect(b.verdict.reason).toBe('stale')
  })

  it('treats a missing tip date as 0 days', () => {
    expect(run({ tipDate: 0 }).verdict.class).toBe('keep')
  })
})

describe('branch rule 16: pushed, recent, MR data present and no closed MR', () => {
  it('is pending (no MR opened yet)', () => {
    const b = run({}, { withMergeRequestData: true })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'pushed-no-mr' })
  })
})

describe('branch rule 17: pushed and in sync', () => {
  it('is keep without MR data', () => {
    const b = run({})
    expect(b.verdict).toEqual({ class: 'keep', reason: 'in-sync' })
  })

  it('is keep with MR data when a closed MR exists, mentioning it', () => {
    const b = run({ mergeRequests: [mergeRequest({ iid: 4, state: 'closed' })] }, { withMergeRequestData: true })
    expect(b.verdict).toEqual({ class: 'keep', reason: 'in-sync', data: { closedIid: 4 } })
  })

  it('ignores a locked MR', () => {
    const locked = { mergeRequests: [mergeRequest({ state: 'locked' })] }
    expect(run(locked).verdict.reason).toBe('in-sync')
    expect(run(locked, { withMergeRequestData: true }).verdict.reason).toBe('pushed-no-mr')
  })
})

describe('post-adjustment: safe branch checked out in the main checkout', () => {
  it('becomes keep when it has no commits of its own', () => {
    const b = run({ mergedInto: 'origin/main', upstream: null, lastReflogAt: daysAgo(10), checkedOutInMain: true })
    expect(b.verdict).toEqual({ class: 'keep', reason: 'main-checkout-no-commits' })
  })

  it('becomes review for any other safe reason, keeping its data', () => {
    const b = run({ mergedInto: 'origin/main', checkedOutInMain: true })
    expect(b.verdict).toEqual({
      class: 'review',
      reason: 'checked-out-in-main',
      data: { target: 'origin/main', wrapped: 'merged-into-long-lived' }
    })
  })

  it('also applies when only the main checkout names the branch', () => {
    const b = run({ mergedInto: 'origin/main' }, { mainCheckout: mainCheckout({ branch: 'feat-x' }) })
    expect(b.verdict.reason).toBe('checked-out-in-main')
  })

  it('leaves a non-safe branch alone', () => {
    const b = run({ ahead: 2, checkedOutInMain: true })
    expect(b.verdict.reason).toBe('unpushed')
  })
})

describe('Branch.unmerged', () => {
  it('is true for a plain branch', () => {
    expect(run({}).unmerged).toBe(true)
  })

  it('is false for a long-lived branch', () => {
    expect(run({ isLongLived: true }).unmerged).toBe(false)
  })

  it('is false when the tip is in a long-lived branch', () => {
    expect(run({ mergedInto: 'origin/main' }).unmerged).toBe(false)
  })

  it('is false when a merged MR covers the tip', () => {
    expect(run({ mergeRequests: [merged({ tipCovered: true })] }).unmerged).toBe(false)
  })

  it('is true when the merged MR does not cover the tip, or the cover is unknown', () => {
    expect(run({ mergeRequests: [merged({ tipCovered: false })] }).unmerged).toBe(true)
    expect(run({ mergeRequests: [merged({ tipCovered: null })] }).unmerged).toBe(true)
  })

  it('is true when only an open MR exists', () => {
    expect(run({ mergeRequests: [mergeRequest({ tipCovered: true })] }).unmerged).toBe(true)
  })
})

describe('Branch.mergeRequest pick', () => {
  const opened = mergeRequest({ iid: 1, state: 'opened' })
  const olderMerged = merged({ iid: 2, mergedAt: daysAgo(20) })
  const newerMerged = merged({ iid: 3, mergedAt: daysAgo(2) })
  const closed = mergeRequest({ iid: 4, state: 'closed' })

  it('prefers an opened MR', () => {
    expect(run({ mergeRequests: [closed, newerMerged, opened] }).mergeRequest?.iid).toBe(1)
  })

  it('then the newest merged MR', () => {
    expect(run({ mergeRequests: [olderMerged, closed, newerMerged] }).mergeRequest?.iid).toBe(3)
  })

  it('puts a merged MR with an unknown merge time last', () => {
    const unknown = merged({ iid: 5, mergedAt: null })
    expect(run({ mergeRequests: [unknown, olderMerged] }).mergeRequest?.iid).toBe(2)
  })

  it('then the first closed MR', () => {
    expect(run({ mergeRequests: [closed, mergeRequest({ iid: 6, state: 'closed' })] }).mergeRequest?.iid).toBe(4)
  })

  it('is null without a merge request, or with only a locked one', () => {
    expect(run({}).mergeRequest).toBeNull()
    expect(run({ mergeRequests: [mergeRequest({ state: 'locked' })] }).mergeRequest).toBeNull()
  })

  it('is a plain MergeRequest, without the branch-relative facts', () => {
    const picked = run({ mergeRequests: [merged({ tipCovered: true, commitsAfter: 0 })] }).mergeRequest
    expect(picked).not.toBeNull()
    expect(picked).not.toHaveProperty('tipCovered')
    expect(picked).not.toHaveProperty('commitsAfter')
    expect(picked).toHaveProperty('webUrl')
  })
})

describe('time', () => {
  it('uses the given clock only', () => {
    const b = run({ tipDate: NOW - 100 * 86_400_000 })
    expect(b.verdict.data).toEqual({ days: 100 })
  })
})

describe('long-lived branches that have the work of a branch', () => {
  const LONG_LIVED = ['origin/dev', 'origin/lab', 'origin/master']
  const states = (facts: Parameters<typeof branch>[0]) => longLivedMerges(branch(facts), LONG_LIVED)

  it('has one entry per long-lived branch, in their order', () => {
    expect(states({})).toEqual([
      { longLived: 'origin/dev', state: 'no' },
      { longLived: 'origin/lab', state: 'no' },
      { longLived: 'origin/master', state: 'no' }
    ])
    expect(longLivedMerges(branch(), [])).toEqual([])
  })

  it('marks every long-lived branch that contains the tip, not only the first', () => {
    expect(states({ mergedInto: 'origin/dev', longLivedIn: ['origin/dev', 'origin/master'] })).toEqual([
      { longLived: 'origin/dev', state: 'tip' },
      { longLived: 'origin/lab', state: 'no' },
      { longLived: 'origin/master', state: 'tip' }
    ])
  })

  it('marks the long-lived branches that contain the squash commit of a merged merge request', () => {
    const mr = merged({ iid: 7, targetBranch: 'dev', tipCovered: true, squashIn: ['origin/dev', 'origin/lab'] })
    expect(states({ mergeRequests: [mr] })).toEqual([
      { longLived: 'origin/dev', state: 'merge-request', iid: 7 },
      { longLived: 'origin/lab', state: 'merge-request', iid: 7 },
      { longLived: 'origin/master', state: 'no' }
    ])
  })

  it('marks the target of a merged merge request when the squash commit is unknown', () => {
    const mr = merged({ iid: 7, targetBranch: 'lab', tipCovered: true, squashIn: null })
    expect(states({ mergeRequests: [mr] }).map((m) => m.state)).toEqual(['no', 'merge-request', 'no'])
  })

  it('marks the target even when the squash commit is not in it yet, as before a fetch', () => {
    const mr = merged({ iid: 7, targetBranch: 'dev', tipCovered: true, squashIn: [] })
    expect(states({ mergeRequests: [mr] }).map((m) => m.state)).toEqual(['merge-request', 'no', 'no'])
  })

  it('prefers the tip to a merge request', () => {
    const mr = merged({ iid: 7, targetBranch: 'dev', tipCovered: true })
    expect(states({ mergedInto: 'origin/dev', longLivedIn: ['origin/dev'], mergeRequests: [mr] })[0]).toEqual({
      longLived: 'origin/dev',
      state: 'tip'
    })
  })

  it('ignores a merge request that is not merged or does not cover the tip', () => {
    const mrs = [
      mergeRequest({ iid: 1, state: 'opened', targetBranch: 'dev' }),
      mergeRequest({ iid: 2, state: 'closed', targetBranch: 'lab' }),
      merged({ iid: 3, targetBranch: 'master', tipCovered: false, commitsAfter: 2 }),
      merged({ iid: 4, targetBranch: 'master', tipCovered: null })
    ]
    expect(states({ mergeRequests: mrs }).map((m) => m.state)).toEqual(['no', 'no', 'no'])
  })

  it('names the newest of several merge requests', () => {
    const older = merged({ iid: 3, targetBranch: 'dev', tipCovered: true, mergedAt: Date.UTC(2026, 3, 1) })
    const newer = merged({ iid: 5, targetBranch: 'dev', tipCovered: true, mergedAt: Date.UTC(2026, 4, 1) })
    expect(states({ mergeRequests: [older, newer] })[0]).toEqual({ longLived: 'origin/dev', state: 'merge-request', iid: 5 })
  })

  it('is given to every classified branch, for the long-lived branches of the project', () => {
    const b = run(
      { mergedInto: 'origin/dev', longLivedIn: ['origin/dev'] },
      { longLivedBranches: ['origin/dev', 'origin/master'] }
    )
    expect(b.longLivedMerges).toEqual([
      { longLived: 'origin/dev', state: 'tip' },
      { longLived: 'origin/master', state: 'no' }
    ])
  })
})
