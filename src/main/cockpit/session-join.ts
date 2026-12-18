import { normalize } from 'node:path'
import type { ClassifiedProject, OpenSession } from '@shared/model'

/** A folder a session can work in: the main checkout or a worktree of a project. */
export interface Checkout {
  projectId: string
  path: string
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
    { projectId: project.path, path: project.mainCheckout.path },
    ...project.worktrees.map((worktree) => ({ projectId: project.path, path: worktree.path }))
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
    bestMatch(session.cwd, checkouts)
  return match === null
    ? { projectId: null, checkoutPath: null }
    : { projectId: match.projectId, checkoutPath: match.path }
}

/** Glossary "Active project": an open session, an extra worktree that is not missing, or an unmerged branch. */
export function isActiveProject(project: ClassifiedProject, sessionCount: number): boolean {
  return (
    sessionCount > 0 ||
    project.worktrees.some((worktree) => !worktree.missing) ||
    project.branches.some((branch) => branch.unmerged)
  )
}
