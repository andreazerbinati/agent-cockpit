// Deleting extra worktrees from the page that lists those of every project: the types and the rules
// the main process and the renderer share. Pure.
import type { BranchAtTip, BranchDeletion } from './deletion'
import type { ClassVerdict, GitOperation, OpenSession, Worktree } from './model'

/** An extra worktree of a project of the snapshot. */
export interface WorktreeRef {
  projectId: string
  path: string
}

/** Names to show, cut to a few, with how many there are. */
export interface NameList {
  names: string[]
  total: number
}

/** A worktree as it is now, and what deleting it would lose. */
export interface WorktreeInspection extends WorktreeRef {
  /** Why it cannot be deleted, in a sentence the interface can show; null when it can. */
  refusal: string | null
  /** Its class now; null when the project has no such worktree any more. */
  verdict: ClassVerdict | null
  /** Stands for what was read here: a deletion that gives it back is refused when the worktree has changed. */
  state: string
  modified: number
  untracked: number
  ops: GitOperation[]
  /** Ignored files that are in no ignored folder, such as `.env`. Git deletes them without a warning. */
  ignoredFiles: NameList
  /** Ignored folders, such as `node_modules`, without the final slash. */
  ignoredFolders: NameList
  /**
   * Commits that nothing would hold any more once the inspected worktrees are gone and their branches
   * stay; null when they could not be counted.
   */
  lostCommits: number | null
  /** The branch that can be deleted with it; null when it has none, or a long-lived one. */
  branch: BranchAtTip | null
  /** As `lostCommits`, once the branches of the inspected worktrees are gone too. */
  lostCommitsWithBranches: number | null
}

/** A worktree the developer confirmed. */
export interface WorktreeTarget extends WorktreeRef {
  /** The `state` of the inspection the developer saw. */
  state: string
  /** The branch to delete once the worktree is gone; null to leave it. */
  branch: BranchAtTip | null
}

/** What became of one worktree the developer asked to delete. */
export interface WorktreeDeletion extends WorktreeRef {
  /** Why it is still there, in a sentence the interface can show; null when it was deleted. */
  refusal: string | null
  /** The commit it was on, full hash; null when it had none or was not deleted. */
  head: string | null
  /** What became of its branch; null when it was not asked for, or the worktree is still there. */
  branch: BranchDeletion | null
}

type SessionPlaces = Pick<OpenSession, 'state' | 'cwd' | 'worktreePath' | 'lastPlace' | 'subagents'>

/** True when `path` is `folder` or lies below it. Both are absolute, without a final slash. */
export function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}

/** The sessions with any tie to a folder: they work there, their shell is there, or a subagent of theirs is. */
export function sessionsUnder<S extends SessionPlaces>(sessions: readonly S[], folder: string): S[] {
  return sessions.filter((session) =>
    [
      session.cwd,
      session.worktreePath,
      session.lastPlace?.cwd ?? null,
      ...session.subagents.map((subagent) => subagent.worktreePath)
    ].some((path) => path !== null && isUnder(path, folder))
  )
}

/** The sessions running in a folder. A subagent is always running, whatever the state of its session. */
export function runningUnder<S extends SessionPlaces>(sessions: readonly S[], folder: string): S[] {
  return sessionsUnder(sessions, folder).filter(
    (session) =>
      session.state === 'running' ||
      session.subagents.some(({ worktreePath }) => worktreePath !== null && isUnder(worktreePath, folder))
  )
}

/**
 * Why a worktree cannot even be selected, or null. A running session protects it, whoever created it;
 * git refuses a locked one, also with `--force`.
 */
export function worktreeProtection(
  worktree: Pick<Worktree, 'path' | 'locked' | 'lockReason'>,
  sessions: readonly SessionPlaces[]
): string | null {
  if (worktree.locked) {
    return `it is locked${worktree.lockReason ? ` (${worktree.lockReason})` : ''}: unlock it first with git worktree unlock`
  }
  return runningUnder(sessions, worktree.path).length > 0 ? 'a session is running in it' : null
}
