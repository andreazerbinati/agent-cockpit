import { normalize } from 'node:path'
import type { ClassifiedProject, OpenSession, ProjectFacts, SessionWork } from '@shared/model'
import { repositoryOf } from '@shared/forge'
import { countsAsUnmerged } from '@shared/references'
import type { AppWorktrees } from '../sessions/app-worktrees'

/** A folder a session can work in: the main checkout or a worktree of a project. */
export interface Checkout {
  projectId: string
  path: string
  /** The branch checked out there; null when there is none. */
  branch: string | null
  missing: boolean
}

export interface SessionPlacement {
  projectId: string | null
  checkoutPath: string | null
}

function clean(path: string): string {
  const normalized = normalize(path)
  return normalized.length > 1 && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

/** True when `path` is `folder` or lies below it; compared by path segments, never by prefix. */
export function isInside(path: string, folder: string): boolean {
  const child = clean(path)
  const parent = clean(folder)
  if (child === parent) return true
  return child.startsWith(parent === '/' ? '/' : `${parent}/`)
}

/** The main checkout and every worktree of a project, as the join sees them. */
export function checkoutsOf(project: ClassifiedProject): Checkout[] {
  return [
    {
      projectId: project.path,
      path: project.mainCheckout.path,
      branch: project.mainCheckout.branch,
      missing: false
    },
    ...project.worktrees.map((worktree) => ({
      projectId: project.path,
      path: worktree.path,
      branch: worktree.branch,
      missing: worktree.missing
    }))
  ]
}

function bestMatch(path: string, checkouts: readonly Checkout[]): Checkout | null {
  let best: Checkout | null = null
  for (const checkout of checkouts) {
    if (!isInside(path, checkout.path)) continue
    if (best === null || clean(checkout.path).length > clean(best.path).length) best = checkout
  }
  return best
}

/**
 * Finds the project and checkout of a session: the checkout that contains the session's
 * `worktreePath` (when it has one), else its `cwd`. The longest checkout path wins, so a worktree
 * nested in a main checkout takes the sessions inside it.
 */
export function placeSession(
  session: Pick<OpenSession, 'cwd' | 'worktreePath'>,
  checkouts: readonly Checkout[]
): SessionPlacement {
  const match =
    (session.worktreePath !== null ? bestMatch(session.worktreePath, checkouts) : null) ??
    (session.cwd !== null ? bestMatch(session.cwd, checkouts) : null)
  return match === null
    ? { projectId: null, checkoutPath: null }
    : { projectId: match.projectId, checkoutPath: match.path }
}

/**
 * Finds the project of a cloud session: the one cloned from its repository. Of several clones, the
 * first that has the session's branch wins, else the first in the order of `projects`. It works in no
 * checkout of this computer.
 */
export function placeCloudSession(
  session: Pick<OpenSession, 'repository' | 'branch'>,
  projects: readonly Pick<ClassifiedProject, 'path' | 'origin' | 'branches'>[]
): SessionPlacement {
  const wanted = session.repository?.toLowerCase()
  const clones =
    wanted === undefined
      ? []
      : projects.filter((project) => project.origin !== null && repositoryOf(project.origin)?.toLowerCase() === wanted)
  const match = clones.find((project) => project.branches.some((branch) => branch.name === session.branch)) ?? clones[0]
  return { projectId: match?.path ?? null, checkoutPath: null }
}

/** True for the id of a cloud session; the sessions of this computer have ids of another form. */
export function isCloudSessionId(id: string): boolean {
  return id.startsWith('session_')
}

/** Where Claude Code creates the worktrees of a checkout, below it. */
const CLAUDE_WORKTREE = /^\/\.claude\/worktrees\/[^/]+/

/** The worktree of Claude Code that `path` was in, when `checkout` is only the one around it. */
function removedWorktree(path: string, checkout: Checkout): string | null {
  const parent = clean(checkout.path)
  const below = CLAUDE_WORKTREE.exec(clean(path).slice(parent.length))
  return below === null ? null : parent + below[0]
}

/**
 * Glossary "Last branch" of a session placed by `placeSession`. The transcript names the branch of
 * the folder the session works in, also while its shell is in another worktree: for a worktree
 * other than the session's own checkout, the branch is the one git has there.
 */
export function workOf(
  session: Pick<OpenSession, 'branch' | 'lastPlace'>,
  placement: SessionPlacement,
  checkouts: readonly Checkout[]
): SessionWork | null {
  const own = checkouts.find((checkout) => checkout.path === placement.checkoutPath)
  if (own === undefined) return null
  const { lastPlace } = session
  const branch = lastPlace === null ? session.branch : lastPlace.branch

  // A shell that went to another project does not take the session there.
  const last = lastPlace === null ? null : bestMatch(lastPlace.cwd, checkouts)
  if (lastPlace !== null && last !== null && last.projectId === own.projectId) {
    const removed = removedWorktree(lastPlace.cwd, last)
    if (removed !== null) return { branch, path: removed, missing: true, branchNow: null }
    if (last !== own) {
      const branchNow = last.missing ? null : last.branch
      return { branch: last.branch, path: last.path, missing: last.missing, branchNow }
    }
  }
  return { branch, path: own.path, missing: own.missing, branchNow: own.missing ? null : own.branch }
}

/**
 * Glossary "Active project": an open session that is not snoozed, an extra worktree that is not missing, or an unmerged
 * branch that is not kept as reference.
 */
export function isActiveProject(project: ClassifiedProject, awakeSessions: number): boolean {
  return (
    awakeSessions > 0 ||
    project.worktrees.some((worktree) => !worktree.missing) ||
    project.branches.some(countsAsUnmerged)
  )
}

/**
 * The facts with what the Claude app's own list says of each worktree: the app created those it
 * lists, and manages those an open session uses. `mayBeOpen` is asked with the id of that session.
 * Without the list, the facts stay as the folder names gave them.
 */
export function followAppWorktrees(
  facts: ProjectFacts,
  listed: AppWorktrees | null,
  mayBeOpen: (sessionId: string) => boolean
): ProjectFacts {
  if (listed === null) return facts
  return {
    ...facts,
    worktrees: facts.worktrees.map((worktree) => {
      const user = listed.get(worktree.path)
      return {
        ...worktree,
        origin: user === undefined ? worktree.origin : 'claude-app',
        appManaged: typeof user === 'string' && mayBeOpen(user) ? 'session' : null
      }
    })
  }
}
