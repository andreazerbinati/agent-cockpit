import type { BranchFacts, ClassVerdict, Millis } from '@shared/model'
import { ageDays, isWithinDays, type ClassifyOptions } from './options'
import type { BranchMergeRequests } from './merge-request'
import { verdict } from './verdict'

export interface BranchInput {
  branch: BranchFacts
  mergeRequests: BranchMergeRequests
  /** `facts.mergeRequestData !== null`: tidy.py's `mrs is not None`. */
  hasMergeRequestData: boolean
  now: Millis
  options: ClassifyOptions
}

function isoDate(timestamp: Millis | null): string | undefined {
  return timestamp === null ? undefined : new Date(timestamp).toISOString().slice(0, 10)
}

/** tidy.py `classify_branch`: first matching rule wins, in the script's order. */
export function classifyBranch(input: BranchInput): ClassVerdict {
  const { branch: b, mergeRequests: mrs, hasMergeRequestData, now, options } = input
  const { opened, merged, closed } = mrs
  const localOnly = b.localOnlyCommits ?? 0

  // 1, 2: long-lived branches
  if (b.isLongLived) {
    return b.ahead > 0
      ? verdict('pending', 'unpushed-on-long-lived', { commits: b.ahead })
      : verdict('keep', 'long-lived')
  }

  // 3: open merge request
  const firstOpened = opened[0]
  if (firstOpened) {
    return verdict('pending', 'mr-open', { iid: firstOpened.iid, commits: b.ahead > 0 ? b.ahead : undefined })
  }

  const newestMerged = merged[0]

  // 4-7: the tip is already in a long-lived branch
  if (b.mergedInto !== null) {
    if (newestMerged) {
      return verdict('safe', 'mr-merged-tip-in-long-lived', { iid: newestMerged.iid, target: b.mergedInto })
    }
    if (b.upstream) return verdict('safe', 'merged-into-long-lived', { target: b.mergedInto })
    if (b.lastReflogAt !== null && isWithinDays(b.lastReflogAt, now, options.recentDays)) {
      return verdict('keep', 'new-branch')
    }
    return verdict('safe', 'no-own-commits', { target: b.mergedInto })
  }

  // 8: squash merge, the merged MR covers the tip
  for (const mr of merged) {
    if (mr.sha && mr.tipCovered === true) {
      return verdict('safe', 'mr-merged', {
        iid: mr.iid,
        target: mr.targetBranch,
        date: isoDate(mr.mergedAt)
      })
    }
  }

  // 9: merged, but the branch has more than the MR had
  if (newestMerged) {
    return newestMerged.commitsAfter !== null
      ? verdict('review', 'mr-merged-with-later-commits', {
          iid: newestMerged.iid,
          commits: newestMerged.commitsAfter
        })
      : verdict('review', 'mr-merged-tip-differs', { iid: newestMerged.iid })
  }

  const closedIid = closed[0]?.iid
  const noMr = hasMergeRequestData && closed.length === 0 ? 1 : undefined

  // 10: the remote branch was deleted
  if (b.upstreamGone) {
    return verdict('review', 'upstream-gone', { commits: localOnly, closedIid, noMr })
  }

  // 11, 12: never pushed
  if (!b.upstream) {
    return localOnly > 0
      ? verdict('pending', 'never-pushed', { commits: localOnly, closedIid })
      : verdict('review', 'no-upstream-on-remote', { closedIid })
  }

  // 13: commits not pushed
  if (b.ahead > 0) return verdict('pending', 'unpushed', { commits: b.ahead, closedIid })

  // 14: pushed and untouched
  const days = ageDays(b.tipDate, now)
  if (days > options.staleDays) return verdict('review', 'stale', { days, closedIid, noMr })

  // 15: pushed, no MR opened yet
  if (noMr !== undefined) return verdict('pending', 'pushed-no-mr')

  // 16
  return verdict('keep', 'in-sync', { closedIid })
}

/** tidy.py lines 383-388: a `safe` branch still checked out in the main checkout. */
export function adjustForMainCheckout(current: ClassVerdict): ClassVerdict {
  if (current.class !== 'safe') return current
  if (current.reason === 'no-own-commits') return verdict('keep', 'main-checkout-no-commits')
  return { class: 'review', reason: 'checked-out-in-main', data: { ...current.data, wrapped: current.reason } }
}

/** tidy.py lines 440-442: a `safe` branch whose worktree stays. */
export function adjustForWorktreeThatStays(current: ClassVerdict): ClassVerdict {
  return { class: 'keep', reason: 'worktree-stays', data: { ...current.data, wrapped: current.reason } }
}

/** Glossary "Unmerged branch". */
export function isUnmergedBranch(branch: BranchFacts): boolean {
  if (branch.isLongLived || branch.mergedInto !== null) return false
  return !branch.mergeRequests.some((mr) => mr.state === 'merged' && mr.tipCovered === true)
}
