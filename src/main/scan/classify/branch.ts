import type { BranchFacts, ClassVerdict, LongLivedMerge, Millis } from '@shared/model'
import { ageDays, isWithinDays, type ClassifyOptions } from './options'
import { groupMergeRequests, type BranchMergeRequests } from './merge-request'
import { verdict } from './verdict'

export interface BranchInput {
  branch: BranchFacts
  mergeRequests: BranchMergeRequests
  /** `facts.mergeRequestData !== null`. Without that data an empty list does not mean there is no MR. */
  hasMergeRequestData: boolean
  /** True while the mark of a branch kept as reference holds. */
  keptAsReference: boolean
  now: Millis
  options: ClassifyOptions
}

function isoDate(timestamp: Millis | null): string | undefined {
  return timestamp === null ? undefined : new Date(timestamp).toISOString().slice(0, 10)
}

/** The class of one branch before any adjustment: the first matching rule wins. */
export function classifyBranch(input: BranchInput): ClassVerdict {
  const { branch: b, mergeRequests: mrs, hasMergeRequestData, keptAsReference, now, options } = input
  const { opened, merged, closed } = mrs
  const localOnly = b.localOnlyCommits ?? 0

  // 1, 2: a long-lived branch is never cleaned up; only its commits not pushed are work to do
  if (b.isLongLived) {
    return b.ahead > 0
      ? verdict('pending', 'unpushed-on-long-lived', { commits: b.ahead })
      : verdict('keep', 'long-lived')
  }

  // 3: an open merge request is work under review, wherever the tip already is
  const firstOpened = opened[0]
  if (firstOpened) {
    return verdict('pending', 'mr-open', { iid: firstOpened.iid, commits: b.ahead > 0 ? b.ahead : undefined })
  }

  const newestMerged = merged[0]

  // 4-7: the tip is already in a long-lived branch. Without a merged MR or an upstream, a recent
  // reflog entry tells a branch just created, where work has not started, from a leftover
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

  // 9: the developer keeps it for what it explored. After the merged checks: merged work needs no
  // mark, and whether the mark holds is decided by the caller
  if (keptAsReference) return verdict('keep', 'kept-as-reference')

  // 10: an MR was merged, but none of the merged ones is known to cover the tip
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

  // 11: the remote branch was deleted
  if (b.upstreamGone) {
    return verdict('review', 'upstream-gone', { commits: localOnly, closedIid, noMr })
  }

  // 12, 13: no upstream. Commits on no remote would be lost with the branch; a count that could
  // not be read is taken as 0
  if (!b.upstream) {
    return localOnly > 0
      ? verdict('pending', 'never-pushed', { commits: localOnly, closedIid })
      : verdict('review', 'no-upstream-on-remote', { closedIid })
  }

  // 14: commits not pushed
  if (b.ahead > 0) return verdict('pending', 'unpushed', { commits: b.ahead, closedIid })

  // 15: pushed and untouched
  const days = ageDays(b.tipDate, now)
  if (days > options.staleDays) return verdict('review', 'stale', { days, closedIid, noMr })

  // 16: pushed, no MR opened yet
  if (noMr !== undefined) return verdict('pending', 'pushed-no-mr')

  // 17
  return verdict('keep', 'in-sync', { closedIid })
}

/**
 * A `safe` branch checked out in the main checkout cannot be deleted before switching to another
 * one. Without commits of its own it is where the next work goes, so it is kept; any other one
 * needs a look.
 */
export function adjustForMainCheckout(current: ClassVerdict): ClassVerdict {
  if (current.class !== 'safe') return current
  if (current.reason === 'no-own-commits') return verdict('keep', 'main-checkout-no-commits')
  return { class: 'review', reason: 'checked-out-in-main', data: { ...current.data, wrapped: current.reason } }
}

/** A `safe` branch checked out in a worktree that is not `safe` cannot be deleted while it stays. */
export function adjustForWorktreeThatStays(current: ClassVerdict): ClassVerdict {
  return { class: 'keep', reason: 'worktree-stays', data: { ...current.data, wrapped: current.reason } }
}

/** Glossary "Unmerged branch". */
export function isUnmergedBranch(branch: BranchFacts): boolean {
  if (branch.isLongLived || branch.mergedInto !== null) return false
  return !branch.mergeRequests.some((mr) => mr.state === 'merged' && mr.tipCovered === true)
}

/**
 * Glossary "In a long-lived branch", for every long-lived remote branch of the project. A merged
 * merge request counts only when it covers the tip, as for "Unmerged branch"; among several the
 * newest wins.
 */
export function longLivedMerges(
  branch: Pick<BranchFacts, 'longLivedIn' | 'mergeRequests'>,
  longLivedBranches: readonly string[]
): LongLivedMerge[] {
  const covering = groupMergeRequests(branch.mergeRequests).merged.filter((mr) => mr.tipCovered === true)
  return longLivedBranches.map((longLived): LongLivedMerge => {
    if (branch.longLivedIn.includes(longLived)) return { longLived, state: 'tip' }
    const mr = covering.find((m) => m.squashIn?.includes(longLived) || `origin/${m.targetBranch}` === longLived)
    return mr ? { longLived, state: 'merge-request', iid: mr.iid } : { longLived, state: 'no' }
  })
}
