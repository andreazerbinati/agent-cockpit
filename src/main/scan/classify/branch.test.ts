import { describe, expect, it } from 'vitest'
import { classifyBranchOf as run, daysAgo, mainCheckout, mergeRequest, NOW } from './factories'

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

describe('branch rule 9: merged MR that does not cover the tip', () => {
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

describe('branch rule 10: upstream gone', () => {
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

  it('mentions a closed MR instead', () => {
    const b = run(
      { upstreamGone: true, localOnlyCommits: 1, mergeRequests: [mergeRequest({ iid: 3, state: 'closed' })] },
      { withMergeRequestData: true }
    )
    expect(b.verdict.data).toEqual({ commits: 1, closedIid: 3 })
  })
})

describe('branch rule 11: no upstream, commits only local', () => {
  it('is pending (never pushed)', () => {
    const b = run({ upstream: null, localOnlyCommits: 2 })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'never-pushed', data: { commits: 2 } })
  })

  it('mentions a closed MR', () => {
    const b = run({ upstream: null, localOnlyCommits: 2, mergeRequests: [mergeRequest({ iid: 8, state: 'closed' })] })
    expect(b.verdict.data).toEqual({ commits: 2, closedIid: 8 })
  })
})

describe('branch rule 12: no upstream, all commits on a remote branch', () => {
  it('is review', () => {
    const b = run({ upstream: null, localOnlyCommits: 0 })
    expect(b.verdict).toEqual({ class: 'review', reason: 'no-upstream-on-remote' })
  })

  it('is review when the count is unknown (the script treats unknown as 0)', () => {
    const b = run({ upstream: null, localOnlyCommits: null })
    expect(b.verdict.reason).toBe('no-upstream-on-remote')
  })
})

describe('branch rule 13: commits not pushed', () => {
  it('is pending', () => {
    const b = run({ ahead: 3 })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'unpushed', data: { commits: 3 } })
  })
})

describe('branch rule 14: pushed and untouched for more than the stale days', () => {
  it('is review with the age in whole days', () => {
    const b = run({ tipDate: daysAgo(71) + 1000 })
    expect(b.verdict).toEqual({ class: 'review', reason: 'stale', data: { days: 70 } })
  })

  it('is not stale at 60 whole days (the script truncates, then compares with >)', () => {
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

describe('branch rule 15: pushed, recent, MR data present and no closed MR', () => {
  it('is pending (no MR opened yet)', () => {
    const b = run({}, { withMergeRequestData: true })
    expect(b.verdict).toEqual({ class: 'pending', reason: 'pushed-no-mr' })
  })
})

describe('branch rule 16: pushed and in sync', () => {
  it('is keep without MR data', () => {
    const b = run({})
    expect(b.verdict).toEqual({ class: 'keep', reason: 'in-sync' })
  })

  it('is keep with MR data when a closed MR exists, mentioning it', () => {
    const b = run({ mergeRequests: [mergeRequest({ iid: 4, state: 'closed' })] }, { withMergeRequestData: true })
    expect(b.verdict).toEqual({ class: 'keep', reason: 'in-sync', data: { closedIid: 4 } })
  })

  it('ignores a locked MR', () => {
    const b = run({ mergeRequests: [mergeRequest({ state: 'locked' })] })
    expect(b.verdict.reason).toBe('in-sync')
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
