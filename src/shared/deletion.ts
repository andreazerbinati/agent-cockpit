// Deleting local branches from the branch table: the types and the rule the main process and the
// renderer share. Pure.
import type { Branch } from './model'

/** Branches one call may name. */
export const MAX_DELETIONS = 1000

/** A local branch, on the commit the developer saw it on. */
export interface BranchAtTip {
  branch: string
  /** Full hash. */
  tip: string
}

export interface LostCommits {
  branch: string
  /** Commits that no other branch, tag, stash or worktree has; null when they could not be counted. */
  commits: number | null
}

/** What became of one branch the developer asked to delete. */
export interface BranchDeletion extends BranchAtTip {
  /** Why the branch is still there, in a sentence the interface can show; null when it was deleted. */
  refusal: string | null
}

/** Long-lived branches are never deleted. Git does not protect them: it refuses only what is checked out. */
export function canDelete(branch: Pick<Branch, 'isLongLived'>): boolean {
  return !branch.isLongLived
}
