// Builders for model objects with sensible defaults. They feed the mock snapshot and the tests.
import type {
  Branch,
  BranchMergeRequest,
  ClassVerdict,
  Digest,
  ItemClass,
  MergeRequest,
  Project,
  SessionView,
  Snapshot,
  Stash,
  TreeState,
  Worktree
} from '@shared/model'

export const HOME = '/Users/alex'
export const ROOT = `${HOME}/dev`

/** A deterministic 40-character hex string derived from `seed`. */
export function fakeSha(seed: string): string {
  let h = 2166136261
  let out = ''
  for (let round = 0; round < 5; round++) {
    for (const ch of `${seed}:${round}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    out += (h >>> 0).toString(16).padStart(8, '0')
  }
  return out
}
const hex = fakeSha

export function verdict(cls: ItemClass, reason?: string, data?: ClassVerdict['data']): ClassVerdict {
  const defaults: Record<ItemClass, string> = {
    pending: 'unpushed',
    safe: 'merged-into-long-lived',
    review: 'upstream-gone',
    keep: 'in-sync'
  }
  return { class: cls, reason: reason ?? defaults[cls], ...(data ? { data } : {}) }
}

export function makeTree(partial: Partial<TreeState> = {}): TreeState {
  return { statusOk: true, modified: 0, untracked: 0, ops: [], activityAt: 0, ...partial }
}

export function makeMergeRequest(partial: Partial<MergeRequest> = {}): MergeRequest {
  const iid = partial.iid ?? 100
  const source = partial.sourceBranch ?? 'feature'
  return {
    iid,
    state: 'opened',
    title: `Merge request ${iid}`,
    sourceBranch: source,
    targetBranch: 'main',
    sha: hex(source),
    draft: false,
    hasConflicts: false,
    mergeStatus: 'can_be_merged',
    mergedAt: null,
    updatedAt: null,
    webUrl: `https://gitlab.example.com/acme/project/-/merge_requests/${iid}`,
    ...partial
  }
}

export function makeBranchMergeRequest(partial: Partial<BranchMergeRequest> = {}): BranchMergeRequest {
  return { ...makeMergeRequest(partial), tipCovered: null, commitsAfter: null, ...partial }
}

export function makeBranch(partial: Partial<Branch> & { name: string }): Branch {
  return {
    sha: hex(partial.name),
    upstream: null,
    upstreamGone: false,
    ahead: 0,
    tipDate: 0,
    worktreePath: null,
    checkedOutInMain: false,
    isLongLived: false,
    mergedInto: null,
    localOnlyCommits: null,
    lastReflogAt: null,
    mergeRequests: [],
    verdict: verdict('keep'),
    unmerged: false,
    mergeRequest: null,
    ...partial
  }
}

export function makeWorktree(partial: Partial<Worktree> & { path: string }): Worktree {
  const missing = partial.missing ?? false
  return {
    sha: missing ? null : hex(partial.path),
    branch: null,
    detached: false,
    locked: false,
    missing,
    origin: 'other',
    tree: missing ? null : makeTree(),
    localOnlyCommits: null,
    verdict: verdict('keep'),
    unmerged: false,
    ...partial
  }
}

export function makeStash(partial: Partial<Stash> = {}): Stash {
  return {
    ref: 'stash@{0}',
    sha: hex(`stash:${partial.ref ?? 'stash@{0}'}`),
    date: 0,
    branch: null,
    message: 'WIP',
    branchExists: null,
    verdict: verdict('review', 'stash'),
    ...partial
  }
}

export function makeSession(partial: Partial<SessionView> & { id: string }): SessionView {
  return {
    cliSessionId: null,
    source: 'desktop',
    title: 'Untitled session',
    cwd: ROOT,
    worktreePath: null,
    branch: null,
    state: 'idle',
    stateDetail: null,
    live: false,
    lastActivityAt: 0,
    mergeRequests: [],
    projectId: null,
    checkoutPath: null,
    ...partial
  }
}

export function makeDigest(partial: Partial<Digest> & { path: string }): Digest {
  return {
    title: 'Untitled digest',
    summary: null,
    projectPath: null,
    branch: null,
    commit: null,
    sessionIds: [],
    artifactUrl: null,
    updatedAt: 0,
    projectId: null,
    age: null,
    ...partial
  }
}

export function makeProject(partial: Partial<Project> & { name: string }): Project {
  const path = partial.path ?? `${ROOT}/${partial.name}`
  return {
    id: path,
    path,
    origin: `git@gitlab.example.com:acme/${partial.name}.git`,
    defaultBranch: 'main',
    longLivedBranches: ['origin/main'],
    mainCheckout: { path, branch: 'main', sha: hex(path), tree: makeTree() },
    worktrees: [],
    branches: [],
    stashes: [],
    mergeRequestData: null,
    notes: [],
    readAt: 0,
    active: false,
    sessionIds: [],
    local: { state: 'idle', error: null },
    network: { state: 'idle', fetchedAt: null, fetchError: null, mergeRequestsError: null },
    ...partial
  }
}

/**
 * A snapshot whose derived project fields are consistent: `sessionIds` come from the sessions'
 * `projectId`, `active` follows the glossary (open session, extra worktree or unmerged branch).
 */
export function makeSnapshot(partial: Partial<Snapshot> = {}): Snapshot {
  const sessions = partial.sessions ?? []
  const projects = (partial.projects ?? []).map((project) => {
    const sessionIds = sessions.filter((s) => s.projectId === project.id).map((s) => s.id)
    const active =
      sessionIds.length > 0 ||
      project.worktrees.length > 0 ||
      project.branches.some((b) => b.unmerged)
    return { ...project, sessionIds, active }
  })
  return {
    generatedAt: 0,
    reading: false,
    fromDisk: false,
    perimeter: { root: ROOT, maxDepth: 5 },
    tools: { git: '/usr/bin/git', glab: '/opt/homebrew/bin/glab' },
    sessionsRead: { readAt: 0, storeFound: true, warnings: [] },
    digests: [],
    digestsRead: { readAt: 0, root: `${ROOT}/knowledge`, folderFound: true, warnings: [] },
    ...partial,
    projects,
    sessions
  }
}
