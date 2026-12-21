// The pure part of joining digests to the projects of the snapshot.
import type { ClassifiedProject } from '@shared/model'
import { isInside, type Checkout } from './session-join'

/**
 * The id of the project whose main checkout or worktree contains `projectPath`, the longest
 * checkout path winning as for sessions; null for a null path or no match.
 */
export function placeDigest(projectPath: string | null, checkouts: readonly Checkout[]): string | null {
  if (projectPath === null) return null
  let best: Checkout | null = null
  for (const checkout of checkouts) {
    if (!isInside(projectPath, checkout.path)) continue
    if (best === null || checkout.path.length > best.path.length) best = checkout
  }
  return best === null ? null : best.projectId
}

/** The ref a digest's age is counted on. `gitRef` is what git receives, `shown` is `DigestAge.ref`. */
export interface AgeRef {
  gitRef: string
  shown: string
}

/**
 * In this order: the digest's branch when the project has a local branch of exactly that name; the
 * remote default branch when it is long-lived; the first long-lived branch; `HEAD`. The digest's
 * text is only compared with the project's own names, never passed to git.
 */
export function chooseAgeRef(
  project: Pick<ClassifiedProject, 'branches' | 'longLivedBranches' | 'defaultBranch'>,
  branch: string | null
): AgeRef {
  if (branch !== null) {
    const local = project.branches.find((candidate) => candidate.name === branch)
    if (local !== undefined) return { gitRef: `refs/heads/${local.name}`, shown: local.name }
  }
  const preferred = project.defaultBranch === null ? undefined : `origin/${project.defaultBranch}`
  const trunk =
    preferred !== undefined && project.longLivedBranches.includes(preferred)
      ? preferred
      : project.longLivedBranches[0]
  if (trunk !== undefined) return { gitRef: `refs/remotes/${trunk}`, shown: trunk }
  return { gitRef: 'HEAD', shown: 'HEAD' }
}
