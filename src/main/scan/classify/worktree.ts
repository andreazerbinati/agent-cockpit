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

/** The class of one extra worktree: the first matching rule wins, then recent use may keep it. */
export function classifyWorktree(input: WorktreeInput): ClassVerdict {
  const { worktree: w, branchVerdict, now, options } = input

  // 1: only the git record is left. Git does not remove the record of a locked one
  if (w.missing && !w.locked) return verdict('safe', 'worktree-missing')

  const tree = w.tree
  let result: ClassVerdict
  if (!w.missing && w.appManaged !== null) {
    // 2: a session of the app works in the folder, so it is not the developer's to clean up.
    // Checked before the tree: uncommitted files in it do not change that
    result = verdict('keep', 'claude-app-managed', { by: w.appManaged })
  } else if (w.locked) {
    result = verdict('keep', 'locked', { lockReason: w.lockReason ?? undefined })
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
    // Only a count of 0 proves that every commit is on a remote. A count that could not be read
    // (null) proves nothing, so the worktree stays pending, with 0 as the number to show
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
