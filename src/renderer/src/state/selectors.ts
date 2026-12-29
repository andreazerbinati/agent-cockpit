// Pure functions over the snapshot: counts, sorting and filtering for the overview and the detail.
import { forgeOf } from '@shared/forge'
import { countsAsUnmerged } from '@shared/references'
import type {
  Branch,
  Digest,
  ItemClass,
  MergeRequest,
  Millis,
  Project,
  SessionView,
  Snapshot,
  Worktree
} from '@shared/model'

export const CLASS_ORDER: readonly ItemClass[] = ['pending', 'review', 'safe', 'keep']

export type ClassCounts = Record<ItemClass, number>

/** `waiting`, `running` and `idle` leave the snoozed sessions out; `total` does not. */
export interface SessionCounts {
  waiting: number
  running: number
  idle: number
  snoozed: number
  total: number
}

export interface ProjectCounts {
  sessions: SessionCounts
  extraWorktrees: number
  /** Extra worktrees with modified or untracked files. */
  dirtyWorktrees: number
  /** Unmerged branches not kept as reference, plus detached extra worktrees with local-only commits. */
  unmergedBranches: number
  /** Over the branches and the extra worktrees that are on no branch (a branch worktree takes its branch's class). */
  classes: ClassCounts
  stashes: number
  /** Digests about the project. They never make it active or a problem. */
  digests: number
  openMergeRequests: number
  lastActivityAt: Millis
}

export interface ProjectRow {
  project: Project
  /** The open sessions that are not snoozed. */
  sessions: SessionView[]
  snoozed: SessionView[]
  digests: Digest[]
  counts: ProjectCounts
}

export interface Summary {
  waiting: number
  running: number
  idle: number
  snoozed: number
  activeProjects: number
  /** Projects with at least one problem (see `projectProblems`). */
  problems: number
}

export interface Overview {
  /** Active projects, plus any project with a problem even when it is not active. */
  active: ProjectRow[]
  quiet: ProjectRow[]
  /**
   * Sessions that belong to no project, by their working directory or, for a cloud session, by their
   * repository; without the snoozed ones.
   */
  outside: SessionView[]
  outsideSnoozed: SessionView[]
  /** Digests that name no project of the list. */
  outsideDigests: Digest[]
  summary: Summary
  /** True when a filter text was given. */
  filtered: boolean
}

export type ProjectProblemKind = 'read' | 'fetch' | 'merge-requests' | 'issues'

/** The short name of each kind of problem, shared by the project mark and the problem lines. */
export const PROBLEM_LABEL: Record<ProjectProblemKind, string> = {
  read: 'Read failed',
  fetch: 'Fetch failed',
  'merge-requests': 'Merge requests not read',
  issues: 'Issues not read'
}

export interface ProjectProblem {
  kind: ProjectProblemKind
  message: string
}

/** The local read of the project failed. */
export interface ReadFailure {
  message: string
  /** When the data shown comes from an earlier successful read: the time of that read. Null when the data is what the failed read gave. */
  earlierReadAt: Millis | null
}

/** Set also while the project is read again, as long as the error stands. */
export function readFailure(project: Project): ReadFailure | null {
  const { local, notes } = project
  const note = notes.find((n) => n.code === 'read-failed')
  if (local.state !== 'failed' && !local.error && !note) return null
  return {
    message: local.error ?? note?.detail ?? 'The local read failed',
    earlierReadAt: note ? null : project.readAt
  }
}

/** What went wrong with a project, in the order read, fetch, merge requests, issues. Empty when nothing did. */
export function projectProblems(project: Project): ProjectProblem[] {
  const problems: ProjectProblem[] = []
  const { network } = project
  const failure = readFailure(project)
  if (failure) problems.push({ kind: 'read', message: failure.message })
  if (network.fetchError) problems.push({ kind: 'fetch', message: network.fetchError })
  if (network.mergeRequestsError) {
    problems.push({ kind: 'merge-requests', message: network.mergeRequestsError })
  }
  if (network.issuesError) problems.push({ kind: 'issues', message: network.issuesError })
  return problems
}

const SESSION_RANK: Record<SessionView['state'], number> = { waiting: 0, running: 1, idle: 2 }

export function emptyClassCounts(): ClassCounts {
  return { pending: 0, review: 0, safe: 0, keep: 0 }
}

export function countSessions(sessions: readonly SessionView[]): SessionCounts {
  const counts: SessionCounts = { waiting: 0, running: 0, idle: 0, snoozed: 0, total: sessions.length }
  for (const session of sessions) counts[session.snooze === null ? session.state : 'snoozed']++
  return counts
}

/**
 * Waiting first, then running, then idle; the most recent first inside each state. The snoozed ones
 * come last, whatever their state: the first to come back first, then those without an end.
 */
export function sortSessions(sessions: readonly SessionView[]): SessionView[] {
  const rank = (s: SessionView): number => (s.snooze === null ? SESSION_RANK[s.state] : 3)
  const back = (s: SessionView): number => (s.snooze === null ? 0 : (s.snooze.until ?? Number.MAX_SAFE_INTEGER))
  return [...sessions].sort(
    (a, b) => rank(a) - rank(b) || back(a) - back(b) || b.lastActivityAt - a.lastActivityAt
  )
}

/** The snoozed sessions apart from the others, each in the order given. */
export function splitSnoozed(sessions: readonly SessionView[]): { awake: SessionView[]; snoozed: SessionView[] } {
  return {
    awake: sessions.filter((s) => s.snooze === null),
    snoozed: sessions.filter((s) => s.snooze !== null)
  }
}

/** Open sessions grouped by project id; `null` collects the ones outside any project. */
export function groupSessionsByProject(
  sessions: readonly SessionView[]
): Map<string | null, SessionView[]> {
  const groups = new Map<string | null, SessionView[]>()
  for (const session of sortSessions(sessions)) {
    const list = groups.get(session.projectId)
    if (list) list.push(session)
    else groups.set(session.projectId, [session])
  }
  return groups
}

/** Digests grouped by project id, in the order they arrive; `null` collects the ones about no project. */
export function groupDigestsByProject(digests: readonly Digest[]): Map<string | null, Digest[]> {
  const groups = new Map<string | null, Digest[]>()
  for (const digest of digests) {
    const list = groups.get(digest.projectId)
    if (list) list.push(digest)
    else groups.set(digest.projectId, [digest])
  }
  return groups
}

export function classCountsOfBranches(branches: readonly Branch[]): ClassCounts {
  const counts = emptyClassCounts()
  for (const branch of branches) counts[branch.verdict.class]++
  return counts
}

/** The opened merge requests of a project, once each, newest first. */
export function openMergeRequests(project: Project): MergeRequest[] {
  const byIid = new Map<number, MergeRequest>()
  for (const branch of project.branches) {
    for (const mr of branch.mergeRequests) if (mr.state === 'opened') byIid.set(mr.iid, mr)
  }
  return [...byIid.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.iid - a.iid)
}

export function lastActivityAt(project: Project, sessions: readonly SessionView[]): Millis {
  let latest = project.mainCheckout.tree.activityAt
  for (const session of sessions) latest = Math.max(latest, session.lastActivityAt)
  for (const worktree of project.worktrees) latest = Math.max(latest, worktree.tree?.activityAt ?? 0)
  for (const branch of project.branches) latest = Math.max(latest, branch.lastReflogAt ?? branch.tipDate)
  return latest
}

/** The worktree has modified or untracked files. */
export function isDirty(worktree: Worktree): boolean {
  return worktree.tree !== null && worktree.tree.modified + worktree.tree.untracked > 0
}

export function countProject(
  project: Project,
  sessions: readonly SessionView[],
  digests: readonly Digest[]
): ProjectCounts {
  const classes = emptyClassCounts()
  for (const branch of project.branches) classes[branch.verdict.class]++
  for (const worktree of project.worktrees) {
    if (worktree.branch === null) classes[worktree.verdict.class]++
  }
  const dirty = project.worktrees.filter(isDirty).length
  const unmerged =
    project.branches.filter(countsAsUnmerged).length +
    project.worktrees.filter((w) => w.branch === null && w.unmerged).length
  return {
    sessions: countSessions(sessions),
    extraWorktrees: project.worktrees.length,
    dirtyWorktrees: dirty,
    unmergedBranches: unmerged,
    classes,
    stashes: project.stashes.length,
    digests: digests.length,
    openMergeRequests: openMergeRequests(project).length,
    lastActivityAt: lastActivityAt(project, sessions)
  }
}

/** Projects with a waiting session first, then running ones, then by most recent activity. */
export function sortRows(rows: readonly ProjectRow[]): ProjectRow[] {
  const rank = (row: ProjectRow): number =>
    row.counts.sessions.waiting > 0 ? 0 : row.counts.sessions.running > 0 ? 1 : 2
  return [...rows].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.counts.lastActivityAt - a.counts.lastActivityAt ||
      a.project.name.localeCompare(b.project.name)
  )
}

/** The branch of a cloud session, which has no `work`; empty for any other session. */
function cloudBranch(session: SessionView): string {
  return session.source === 'cloud' ? (session.branch ?? '') : ''
}

/** Every term of the query (split on spaces) must appear in the project's searchable text. */
export function matchesQuery(row: ProjectRow, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const { project, sessions, snoozed, digests } = row
  const haystack = [
    project.name,
    project.path,
    ...project.branches.map((b) => b.name),
    // The note of a mark that no longer holds is shown nowhere, so it does not match.
    ...project.branches.map((b) => (b.reference?.held ? b.reference.note : '')),
    ...project.worktrees.flatMap((w) => [w.path, w.branch ?? '']),
    ...[...sessions, ...snoozed].flatMap((s) => [s.title, s.work?.branch ?? cloudBranch(s)]),
    ...digests.flatMap((d) => [d.title, d.summary ?? '', d.branch ?? ''])
  ]
    .join('\n')
    .toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

export function summarize(snapshot: Snapshot): Summary {
  const counts = countSessions(snapshot.sessions)
  return {
    waiting: counts.waiting,
    running: counts.running,
    idle: counts.idle,
    snoozed: counts.snoozed,
    activeProjects: snapshot.projects.filter((p) => p.active).length,
    problems: snapshot.projects.filter((p) => projectProblems(p).length > 0).length
  }
}

function isListedActive(row: ProjectRow): boolean {
  return row.project.active || projectProblems(row.project).length > 0
}

export function buildOverview(snapshot: Snapshot, query = ''): Overview {
  const groups = groupSessionsByProject(snapshot.sessions)
  const digestGroups = groupDigestsByProject(snapshot.digests)
  const rows = snapshot.projects
    .map((project): ProjectRow => {
      const sessions = groups.get(project.id) ?? []
      const digests = digestGroups.get(project.id) ?? []
      const { awake, snoozed } = splitSnoozed(sessions)
      return { project, sessions: awake, snoozed, digests, counts: countProject(project, sessions, digests) }
    })
    .filter((row) => matchesQuery(row, query))
  const sorted = sortRows(rows)
  const outsideDigests = digestGroups.get(null) ?? []
  const needle = query.trim().toLowerCase()
  const outside = splitSnoozed(
    (groups.get(null) ?? []).filter((s) =>
      `${s.title}\n${s.cwd ?? s.repository ?? ''}\n${cloudBranch(s)}`.toLowerCase().includes(needle))
  )
  return {
    active: sorted.filter(isListedActive),
    quiet: sorted.filter((r) => !isListedActive(r)),
    outside: outside.awake,
    outsideSnoozed: outside.snoozed,
    outsideDigests: needle
      ? outsideDigests.filter((d) =>
          `${d.title}\n${d.summary ?? ''}\n${d.projectPath ?? ''}`.toLowerCase().includes(needle)
        )
      : outsideDigests,
    summary: summarize(snapshot),
    filtered: needle.length > 0
  }
}

/**
 * When the oldest local read of a project that did not fail happened; falls back to the snapshot time.
 * A project whose read failed is left out also while it is read again: its `readAt` is an old one.
 */
export function oldestLocalRead(snapshot: Snapshot): Millis {
  const reads = snapshot.projects.filter((p) => readFailure(p) === null).map((p) => p.readAt)
  return reads.length > 0 ? Math.min(...reads) : snapshot.generatedAt
}

/** True when the remote of a project is a github.com repository: the only ones whose issues are read. */
export function hasGitHubProject(projects: readonly Project[]): boolean {
  return projects.some((p) => forgeOf(p.origin) === 'github')
}

/** The oldest merge request read among projects that have one; null when none has. */
export function oldestMergeRequestRead(projects: readonly Project[]): Millis | null {
  const reads = projects.flatMap((p) => (p.mergeRequestData ? [p.mergeRequestData.readAt] : []))
  return reads.length > 0 ? Math.min(...reads) : null
}

// ---------------------------------------------------------------------------
// Project detail
// ---------------------------------------------------------------------------

/** Pending, Needs a look, Safe to clean, Keep; the newest tip first inside a class. */
export function sortBranches(branches: readonly Branch[]): Branch[] {
  return [...branches].sort(
    (a, b) =>
      CLASS_ORDER.indexOf(a.verdict.class) - CLASS_ORDER.indexOf(b.verdict.class) ||
      b.tipDate - a.tipDate ||
      a.name.localeCompare(b.name)
  )
}

/** The classes the branch table shows by default: the ones that ask for a decision. */
export const DEFAULT_SHOWN_CLASSES: readonly ItemClass[] = ['pending', 'review']

export function filterBranches(branches: readonly Branch[], shown: ReadonlySet<ItemClass>): Branch[] {
  return sortBranches(branches.filter((b) => shown.has(b.verdict.class)))
}

/** Sessions whose working directory is in the given checkout. */
export function sessionsInCheckout(
  sessions: readonly SessionView[],
  checkoutPath: string
): SessionView[] {
  return sessions.filter((s) => s.checkoutPath === checkoutPath)
}

/** Cloud sessions of the project that work on the branch: on its own name, or on the one it has on the remote. */
export function cloudSessionsOnBranch(
  sessions: readonly SessionView[],
  branch: Pick<Branch, 'name' | 'upstream'>
): SessionView[] {
  return sessions.filter(
    (s) =>
      s.source === 'cloud' && s.branch !== null && (s.branch === branch.name || `origin/${s.branch}` === branch.upstream)
  )
}
