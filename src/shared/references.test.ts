import { describe, expect, it } from 'vitest'
import type { BranchMergeRequest } from './model'
import { canKeepAsReference, countsAsUnmerged } from './references'

const mergeRequest = (state: BranchMergeRequest['state']): BranchMergeRequest => ({
  iid: 1,
  state,
  title: 'A change',
  sourceBranch: 'spike',
  targetBranch: 'main',
  sha: null,
  squashCommitSha: null,
  draft: false,
  hasConflicts: false,
  mergeStatus: null,
  mergedAt: null,
  updatedAt: null,
  webUrl: 'https://gitlab.example.com/g/p/-/merge_requests/1',
  tipCovered: null,
  commitsAfter: null,
  squashIn: null
})

describe('canKeepAsReference', () => {
  it('is true for an unmerged branch without an open merge request', () => {
    expect(canKeepAsReference({ unmerged: true, mergeRequests: [] })).toBe(true)
    expect(
      canKeepAsReference({ unmerged: true, mergeRequests: [mergeRequest('closed'), mergeRequest('merged')] })
    ).toBe(true)
  })

  it('is false for a branch that is not unmerged', () => {
    expect(canKeepAsReference({ unmerged: false, mergeRequests: [] })).toBe(false)
  })

  it('is false while a merge request is open', () => {
    expect(
      canKeepAsReference({ unmerged: true, mergeRequests: [mergeRequest('closed'), mergeRequest('opened')] })
    ).toBe(false)
  })
})

describe('countsAsUnmerged', () => {
  it('counts an unmerged branch without a mark, or with a mark that no longer holds', () => {
    expect(countsAsUnmerged({ unmerged: true, reference: null })).toBe(true)
    expect(countsAsUnmerged({ unmerged: true, reference: { note: '', held: false } })).toBe(true)
  })

  it('does not count a branch kept as reference, or one that is not unmerged', () => {
    expect(countsAsUnmerged({ unmerged: true, reference: { note: '', held: true } })).toBe(false)
    expect(countsAsUnmerged({ unmerged: false, reference: null })).toBe(false)
  })
})
