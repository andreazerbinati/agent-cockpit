import type { ClassVerdict, Millis, WorktreeFacts } from '@shared/model'
import { ageDays, isWithinDays, type ClassifyOptions } from './options'
import { verdict } from './verdict'

export interface WorktreeInput {
  worktree: WorktreeFacts
  /** The verdict of the worktree's branch as it stands now; undefined for a detached HEAD or an unknown branch. */
  branchVerdict: ClassVerdict | undefined
  now: Millis
  options: ClassifyOptions
}

/** tidy.py lines 391-443 for one extra worktree, rules in the script's order. */
export function classifyWorktree(input: WorktreeInput): ClassVerdict {
  const { worktree: w, branchVerdict, now, options } = input

  // 1: only the git record is left
  if (w.missing) return verdict('safe', 'worktree-missing')

  const tree = w.tree
  let result: ClassVerdict
  if (w.origin === 'claude-app') {
    // 2: before the dirty check, a dirty app worktree stays `keep`
    result = verdict('keep', 'claude-app-managed')
  } else if (w.locked) {
    result = verdict('keep', 'locked')
  } else if (tree === null || !tree.statusOk) {
    result = verdict('review', 'status-failed')
  } else if (tree.modified > 0 || tree.untracked > 0 || tree.ops.length > 0) {
    result = verdict('pending', 'uncommitted-work', {
      modified: tree.modified > 0 ? tree.modified : undefined,
      untracked: tree.untracked > 0 ? tree.untracked : undefined,
      ops: tree.ops.length > 0 ? tree.ops.join('/') : undefined
    })
  } else if (branchVerdict) {
    result = {
      class: branchVerdict.class,
      reason: 'clean-branch',
      data: { ...branchVerdict.data, branchReason: branchVerdict.reason }
    }
    if (branchVerdict.class === 'keep') {
      const idle = ageDays(tree.activityAt, now)
      if (idle > options.staleDays) {
        result = {
          class: 'review',
          reason: 'clean-idle-branch',
          data: { ...branchVerdict.data, branchReason: branchVerdict.reason, idleDays: idle }
        }
      }
    }
  } else if (w.localOnlyCommits === 0) {
    result = verdict('safe', 'detached-on-remote')
  } else {
    // tidy.py: a failed count (null) is `n == 0` false, so the worktree is pending with "0 commits"
    result = verdict('pending', 'detached-local-commits', { commits: w.localOnlyCommits ?? 0 })
  }

  // 9: a safe worktree used recently is left alone
  if (result.class === 'safe' && tree !== null && isWithinDays(tree.activityAt, now, options.recentDays)) {
    return {
      class: 'keep',
      reason: 'recently-used',
      data: { ...result.data, wrapped: result.reason, recentDays: options.recentDays }
    }
  }
  return result
}
