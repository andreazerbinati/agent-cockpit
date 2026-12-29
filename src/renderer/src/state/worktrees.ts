// The page of the worktrees: the extra worktrees of every project, and what its filters leave.
import type { ItemClass, Project, SessionView, Snapshot, Worktree } from '@shared/model'
import { sessionsUnder, worktreeProtection } from '@shared/worktree-deletion'
import { CLASS_ORDER, emptyClassCounts, isDirty, sortSessions, type ClassCounts } from './selectors'

export interface WorktreeRow {
  /** Unique among the rows of every project. */
  key: string
  project: Project
  worktree: Worktree
  /** Every open session with a tie to its folder, which is what decides whether it can be deleted. */
  sessions: SessionView[]
  /** Why it cannot be selected; null when it can. */
  protection: string | null
}

export interface WorktreeFilters {
  /** Null for every project. */
  projectId: string | null
  classes: ReadonlySet<ItemClass>
  /** Only those with modified or untracked files, as the overview counts them. */
  dirtyOnly: boolean
}

export const worktreeKey = ({ projectId, path }: { projectId: string; path: string }): string => `${projectId}\n${path}`

/** By project, then Pending, Needs a look, Safe to clean and Keep, then by path. */
export function listWorktrees(snapshot: Snapshot): WorktreeRow[] {
  const sessions = sortSessions(snapshot.sessions)
  return snapshot.projects
    .flatMap((project) =>
      project.worktrees.map((worktree) => ({
        key: worktreeKey({ projectId: project.id, path: worktree.path }),
        project,
        worktree,
        sessions: sessionsUnder(sessions, worktree.path),
        protection: worktreeProtection(worktree, sessions)
      }))
    )
    .sort(
      (a, b) =>
        a.project.name.localeCompare(b.project.name) ||
        a.project.id.localeCompare(b.project.id) ||
        CLASS_ORDER.indexOf(a.worktree.verdict.class) - CLASS_ORDER.indexOf(b.worktree.verdict.class) ||
        a.worktree.path.localeCompare(b.worktree.path)
    )
}

export interface WorktreesView {
  rows: WorktreeRow[]
  /** Of the rows the other filters leave: what each class button would show. */
  classCounts: ClassCounts
  /** Of the rows of the chosen project and classes. */
  dirtyCount: number
}

export function filterWorktrees(all: readonly WorktreeRow[], filters: WorktreeFilters): WorktreesView {
  const { projectId, classes, dirtyOnly } = filters
  const ofProject = all.filter((row) => projectId === null || row.project.id === projectId)
  const ofChanges = ofProject.filter((row) => !dirtyOnly || isDirty(row.worktree))
  const classCounts = emptyClassCounts()
  for (const { worktree } of ofChanges) classCounts[worktree.verdict.class]++
  return {
    rows: ofChanges.filter((row) => classes.has(row.worktree.verdict.class)),
    classCounts,
    dirtyCount: ofProject.filter((row) => classes.has(row.worktree.verdict.class) && isDirty(row.worktree)).length
  }
}
