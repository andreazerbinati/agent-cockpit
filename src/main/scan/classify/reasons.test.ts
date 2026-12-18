import { describe, expect, it } from 'vitest'
import { describeReason, REASON_CODES } from '@shared/reasons'
import { REASON_CODES as EXPORTED_CODES } from './index'
import { branch, classifyWith, daysAgo, facts, mergeRequest, NOW, stash, tree, worktree } from './factories'
import { classifyProject } from './index'

const SAMPLE_DATA = {
  commits: 2,
  iid: 12,
  target: 'origin/main',
  date: '2026-05-02',
  days: 70,
  closedIid: 3,
  noMr: 1,
  modified: 1,
  untracked: 2,
  ops: 'merge',
  idleDays: 80,
  recentDays: 3
}

describe('describeReason', () => {
  it('is exported from the classify directory too', () => {
    expect(EXPORTED_CODES).toBe(REASON_CODES)
  })

  it.each(REASON_CODES)('has a template for %s', (code) => {
    const data = { ...SAMPLE_DATA, wrapped: 'in-sync', branchReason: 'in-sync' }
    const text = describeReason({ class: 'keep', reason: code, data })
    expect(text).not.toBe(code)
    expect(text).not.toMatch(/undefined|NaN|\[object/)
    expect(text.length).toBeGreaterThan(3)
  })

  it('shows an unknown code as it is', () => {
    expect(describeReason({ class: 'keep', reason: 'from-the-future' })).toBe('From-the-future')
  })

  it('fills the data', () => {
    expect(describeReason({ class: 'pending', reason: 'mr-open', data: { iid: 42, commits: 1 } })).toBe(
      'MR !42 is open, 1 commit not pushed'
    )
    expect(describeReason({ class: 'review', reason: 'stale', data: { days: 70, noMr: 1, closedIid: 5 } })).toBe(
      'MR !5 closed without merging; pushed, no MR, untouched for 70 days'
    )
    expect(
      describeReason({ class: 'safe', reason: 'mr-merged', data: { iid: 7, target: 'develop', date: '2026-05-02' } })
    ).toBe('MR !7 merged into develop on 2026-05-02')
  })

  it('composes the wrapped reasons like the script does', () => {
    const p = classifyWith(
      [worktree({ branch: 'feat-x', detached: false, tree: tree({ activityAt: daysAgo(1) }) })],
      [branch({ mergedInto: 'origin/main', upstream: 'origin/feat-x' })]
    )
    expect(describeReason(p.worktrees[0]!.verdict)).toBe(
      'Clean; branch: merged into origin/main; used in the last 3 days, left alone'
    )
    const main = classifyProject(
      facts({ branches: [branch({ mergedInto: 'origin/main', checkedOutInMain: true })] }),
      NOW
    )
    expect(describeReason(main.branches[0]!.verdict)).toBe(
      'Merged into origin/main; still checked out in the main checkout, switch branch to delete it'
    )
  })

  it('describes every verdict the classifier produces for a mixed project', () => {
    const p = classifyProject(
      facts({
        mergeRequestData: { readAt: NOW, partial: false },
        branches: [
          branch({ name: 'a', mergeRequests: [mergeRequest()] }),
          branch({ name: 'b', ahead: 1 }),
          branch({ name: 'c', upstream: null, localOnlyCommits: 3 })
        ],
        worktrees: [worktree({ tree: tree({ modified: 2, ops: ['rebase'] }) })],
        stashes: [stash()]
      }),
      NOW
    )
    const sentences = [...p.branches, ...p.worktrees, ...p.stashes].map((item) => describeReason(item.verdict))
    expect(sentences).toEqual([
      'MR !1 is open',
      '1 commit not pushed',
      'Never pushed: 3 commits only local',
      'Uncommitted work: 2 modified, rebase in progress',
      'Stash, worth a look before it is dropped'
    ])
  })
})
