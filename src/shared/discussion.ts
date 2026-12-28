// "Discuss in Claude": from one commit of the lane graph, the branch the discussion is about, the
// checkout a new Claude Code session starts in, and the prompt it starts with. Pure: the renderer
// uses it to say what the action will do, the main process to build what it opens.
import { forgeOf } from './forge'
import type { GraphTip, ProjectGraph } from './model'

/** `open` starts a new session in the Claude app; `copy` puts the prompt on the clipboard. */
export type DiscussAction = 'open' | 'copy'

/** Where the session starts, relative to the branch. */
export type DiscussionFolderKind = 'worktree' | 'main-checkout' | 'branch-not-checked-out' | 'detached-worktree'

export interface DiscussionTarget {
  hash: string
  /** The unmerged branch nearest to the commit; null for the detached HEAD of a worktree. */
  branch: string | null
  /** Absolute path of a checkout of the project. */
  folder: string
  folderKind: DiscussionFolderKind
}

export type DiscussionRejection = 'unknown-commit' | 'fork-point' | 'no-tip' | 'worktree-gone' | 'unsafe-name'

export const DISCUSSION_REJECTION_TEXT: Record<DiscussionRejection, string> = {
  'unknown-commit': 'The commit is no longer in the graph',
  'fork-point': 'A fork point on a long-lived branch is not unmerged work',
  'no-tip': 'No unmerged branch contains the commit',
  'worktree-gone': 'The worktree of the commit is gone',
  'unsafe-name': 'The branch or folder name has characters a prompt cannot carry'
}

export type DiscussionResolution =
  | { ok: true; target: DiscussionTarget }
  | { ok: false; rejection: DiscussionRejection }

/** The part of a project the discussion needs; a `Project` is one. */
export interface DiscussionProject {
  /** URL of the `origin` remote; null without one. */
  origin: string | null
  longLivedBranches: string[]
  mainCheckout: { path: string; branch: string | null }
  worktrees: { path: string; branch: string | null; missing: boolean }[]
}

/**
 * A ref name that may be written into a prompt: no space, quote or backtick, so that a name read
 * from a repository cannot carry a sentence of its own.
 */
const SAFE_REF = /^\w[\w.@+/-]*$/

/** A folder is written between backticks: it may hold spaces, not a backtick or a control character. */
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH = /[`\u0000-\u001f\u007f]/

/** Parent steps from `from` down to `target` inside the graph; null when `target` is not an ancestor. */
function stepsDown(parentsOf: ReadonlyMap<string, string[]>, from: string, target: string): number | null {
  const seen = new Set([from])
  let frontier = [from]
  for (let depth = 0; frontier.length > 0; depth++) {
    if (frontier.includes(target)) return depth
    const next: string[] = []
    for (const hash of frontier) {
      for (const parent of parentsOf.get(hash) ?? []) {
        if (!seen.has(parent)) {
          seen.add(parent)
          next.push(parent)
        }
      }
    }
    frontier = next
  }
  return null
}

/**
 * The tip a commit of the graph belongs to; null for a fork point and for a commit no tip reaches.
 *
 * It is the tip nearest to the commit, so a commit of the lower branch of a stack belongs to that
 * branch and not to the one built on it. At the same distance a branch wins over a detached worktree,
 * and the first tip of `graph.tips` wins among branches.
 */
export function tipOfCommit(graph: ProjectGraph, hash: string): GraphTip | null {
  if (graph.commits.find((c) => c.hash === hash)?.boundary !== false) return null
  const parentsOf = new Map(graph.commits.map((c) => [c.hash, c.parents]))
  let nearest: { tip: GraphTip; steps: number } | null = null
  for (const tip of graph.tips) {
    const steps = stepsDown(parentsOf, tip.sha, hash)
    if (steps === null) continue
    const closer = nearest === null || steps < nearest.steps
    const branchOverDetached =
      nearest !== null && steps === nearest.steps && tip.kind === 'branch' && nearest.tip.kind !== 'branch'
    if (closer || branchOverDetached) nearest = { tip, steps }
  }
  return nearest?.tip ?? null
}

/**
 * The branch and the folder of the discussion about one commit of the graph.
 *
 * The branch is that of `tipOfCommit`. The folder is where that branch
 * is checked out; a branch checked out nowhere starts in the main checkout, on another branch.
 */
export function resolveDiscussion(project: DiscussionProject, graph: ProjectGraph, hash: string): DiscussionResolution {
  const commit = graph.commits.find((c) => c.hash === hash)
  if (!commit) return { ok: false, rejection: 'unknown-commit' }
  if (commit.boundary) return { ok: false, rejection: 'fork-point' }

  const tip = tipOfCommit(graph, hash)
  if (tip === null) return { ok: false, rejection: 'no-tip' }

  let target: DiscussionTarget
  if (tip.kind === 'detached-worktree') {
    const worktree = project.worktrees.find((w) => !w.missing && w.path === tip.label)
    if (!worktree) return { ok: false, rejection: 'worktree-gone' }
    target = { hash, branch: null, folder: worktree.path, folderKind: 'detached-worktree' }
  } else {
    const branch = tip.label
    if (!SAFE_REF.test(branch)) return { ok: false, rejection: 'unsafe-name' }
    const worktree = project.worktrees.find((w) => !w.missing && w.branch === branch)
    if (project.mainCheckout.branch === branch) {
      target = { hash, branch, folder: project.mainCheckout.path, folderKind: 'main-checkout' }
    } else if (worktree) {
      target = { hash, branch, folder: worktree.path, folderKind: 'worktree' }
    } else {
      target = { hash, branch, folder: project.mainCheckout.path, folderKind: 'branch-not-checked-out' }
    }
  }
  if (UNSAFE_PATH.test(target.folder)) return { ok: false, rejection: 'unsafe-name' }
  return { ok: true, target }
}

/** What to read about the merge request of the branch, by the forge of the remote; null without a remote. */
function requestToRead(origin: string | null): string | null {
  if (origin === null) return null
  switch (forgeOf(origin)) {
    case 'gitlab':
      return 'its merge request, if there is one (use glab)'
    case 'github':
      return 'its pull request, if there is one (use gh)'
    case null:
      return 'its merge request or pull request, if there is one'
  }
}

/**
 * The prompt of the discussion. It asks Claude to read the state and to wait, and it holds names
 * only: the branch, the folder, the hash and the long-lived branches, never a commit subject or the
 * URL of the remote.
 */
export function discussionPrompt(
  project: Pick<DiscussionProject, 'origin' | 'longLivedBranches'>,
  target: DiscussionTarget
): string {
  const longLived = project.longLivedBranches.filter((name) => SAFE_REF.test(name))
  const against = longLived.length > 0 ? longLived.join(', ') : 'the long-lived branches'
  const subject =
    target.branch === null
      ? `the detached HEAD of the worktree at \`${target.folder}\``
      : `the branch \`${target.branch}\``
  const request = requestToRead(project.origin)
  const reading = [
    `the commits it has that ${against} do not`,
    `the working tree of the checkout at \`${target.folder}\``,
    ...(request === null ? [] : [request])
  ]
  const lines = [
    `Help me work out what is left to do to merge ${subject} and close it. I am looking at commit ${target.hash}.`,
    '',
    'First read the state, without changing anything:',
    ...reading.map((item, index) => `- ${item}${index === reading.length - 1 ? '.' : ';'}`),
    '',
    'Then tell me what is left to do to merge it, or why it should be dropped instead, and wait for my answer.'
  ]
  if (target.folderKind === 'branch-not-checked-out') {
    lines.push(
      '',
      'The branch is not checked out in this folder. Do not switch branch here; ask me before creating a worktree.'
    )
  }
  return lines.join('\n')
}
