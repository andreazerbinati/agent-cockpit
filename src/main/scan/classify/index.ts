import type { Branch, ClassifiedProject, Millis, ProjectFacts, Stash, Worktree } from '@shared/model'
import { canKeepAsReference, type ReferenceMarks } from '@shared/references'
import {
  adjustForMainCheckout,
  adjustForWorktreeThatStays,
  classifyBranch,
  isUnmergedBranch,
  longLivedMerges
} from './branch'
import { groupMergeRequests, pickMergeRequest } from './merge-request'
import { DEFAULT_CLASSIFY_OPTIONS, type ClassifyOptions } from './options'
import { verdict } from './verdict'
import { classifyWorktree } from './worktree'

export { REASON_CODES, type ReasonCode } from '@shared/reasons'
export { DEFAULT_CLASSIFY_OPTIONS, type ClassifyOptions } from './options'

/**
 * Gives every branch, extra worktree and stash of a project its class. Branches follow
 * `classifyBranch`, then `adjustForMainCheckout`; worktrees follow `classifyWorktree`, then a
 * branch whose worktree stays is adjusted; every stash needs a look. `marks` are the branches kept
 * as reference. Pure: the same facts, time, options and marks always give the same result.
 */
export function classifyProject(
  facts: ProjectFacts,
  now: Millis,
  options?: Partial<ClassifyOptions>,
  marks?: ReferenceMarks
): ClassifiedProject {
  const resolved: ClassifyOptions = {
    staleDays: options?.staleDays ?? DEFAULT_CLASSIFY_OPTIONS.staleDays,
    recentDays: options?.recentDays ?? DEFAULT_CLASSIFY_OPTIONS.recentDays
  }
  const hasMergeRequestData = facts.mergeRequestData !== null
  const mainBranch = facts.mainCheckout.branch

  // Branches first: the worktree loop reads their verdicts and may change them.
  const branches: Branch[] = facts.branches.map((branch) => {
    const mergeRequests = groupMergeRequests(branch.mergeRequests)
    const unmerged = isUnmergedBranch(branch)
    const mark = marks?.get(branch.name)
    const reference =
      mark === undefined
        ? null
        : {
            note: mark.note,
            held: mark.tip === branch.sha && canKeepAsReference({ unmerged, mergeRequests: branch.mergeRequests })
          }
    const keptAsReference = reference?.held === true
    let result = classifyBranch({ branch, mergeRequests, hasMergeRequestData, keptAsReference, now, options: resolved })
    if (branch.checkedOutInMain || branch.name === mainBranch) result = adjustForMainCheckout(result)
    return {
      ...branch,
      verdict: result,
      unmerged,
      reference,
      mergeRequest: pickMergeRequest(mergeRequests),
      longLivedMerges: longLivedMerges(branch, facts.longLivedBranches)
    }
  })
  const branchByName = new Map(branches.map((branch) => [branch.name, branch]))

  const worktrees: Worktree[] = facts.worktrees.map((worktree) => {
    const branch = worktree.branch === null ? undefined : branchByName.get(worktree.branch)
    const result = classifyWorktree({ worktree, branchVerdict: branch?.verdict, now, options: resolved })
    // A worktree whose folder is gone holds no work, so the class of its branch stays.
    if (branch && !worktree.missing && branch.verdict.class === 'safe' && result.class !== 'safe') {
      branch.verdict = adjustForWorktreeThatStays(branch.verdict)
    }
    const unmerged = worktree.missing ? false : (branch?.unmerged ?? (worktree.localOnlyCommits ?? 0) > 0)
    return { ...worktree, verdict: result, unmerged }
  })

  const stashes: Stash[] = facts.stashes.map((stash) => ({ ...stash, verdict: verdict('review', 'stash') }))

  return { ...facts, worktrees, branches, stashes }
}
