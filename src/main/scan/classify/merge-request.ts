import type { BranchMergeRequest, MergeRequest } from '@shared/model'

/** The merge requests of one branch grouped like `classify_branch` in tidy.py groups them. */
export interface BranchMergeRequests {
  opened: BranchMergeRequest[]
  /** Newest `mergedAt` first; ties and unknown dates keep their input order. */
  merged: BranchMergeRequest[]
  closed: BranchMergeRequest[]
}

export function groupMergeRequests(mergeRequests: BranchMergeRequest[]): BranchMergeRequests {
  const mergedAt = (mr: BranchMergeRequest): number => mr.mergedAt ?? Number.NEGATIVE_INFINITY
  const merged = mergeRequests
    .filter((mr) => mr.state === 'merged')
    .sort((a, b) => {
      const left = mergedAt(a)
      const right = mergedAt(b)
      return left === right ? 0 : right > left ? 1 : -1
    })
  return {
    opened: mergeRequests.filter((mr) => mr.state === 'opened'),
    merged,
    closed: mergeRequests.filter((mr) => mr.state === 'closed')
  }
}

export function toPlainMergeRequest(mr: BranchMergeRequest): MergeRequest {
  return {
    iid: mr.iid,
    state: mr.state,
    title: mr.title,
    sourceBranch: mr.sourceBranch,
    targetBranch: mr.targetBranch,
    sha: mr.sha,
    squashCommitSha: mr.squashCommitSha ?? null,
    draft: mr.draft,
    hasConflicts: mr.hasConflicts,
    mergeStatus: mr.mergeStatus,
    mergedAt: mr.mergedAt,
    updatedAt: mr.updatedAt,
    webUrl: mr.webUrl
  }
}

/** tidy.py: `(opened or merged or closed or [None])[0]`. A `locked` merge request is never shown. */
export function pickMergeRequest(group: BranchMergeRequests): MergeRequest | null {
  const picked = group.opened[0] ?? group.merged[0] ?? group.closed[0]
  return picked ? toPlainMergeRequest(picked) : null
}
