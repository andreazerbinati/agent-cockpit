// Builders for model objects with sensible defaults. They feed the mock snapshot and the tests.
import type {
  Branch,
  BranchMergeRequest,
  ClassVerdict,
  Digest,
  ItemClass,
  LongLivedMerge,
  MergeRequest,
  Project,
  SessionView,
  Subagent,
  Snapshot,
  Stash,
  TreeState,
  Worktree
} from '@shared/model'
import type { WorktreeInspection, WorktreeRef } from '@shared/worktree-deletion'
import {
  DEFAULT_AUTO_FETCH_MINUTES,
  DEFAULT_EDITOR_APP,
  DEFAULT_LONG_LIVED_NAMES,
  DEFAULT_LONG_LIVED_PREFIXES,
  DEFAULT_RECENT_DAYS,
  DEFAULT_SCAN_DEPTH,
  DEFAULT_SCAN_EXCLUDE,
  DEFAULT_STALE_DAYS,
  DEFAULT_TERMINAL_APP,
  type SettingsView
} from '@shared/settings'
import { countsAsUnmerged } from '@shared/references'

export const HOME = '/Users/alex'
export const ROOT = `${HOME}/dev`

/** True for `folder` itself and for every path below it. */
export function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}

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
    squashCommitSha: null,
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
  return { ...makeMergeRequest(partial), tipCovered: null, commitsAfter: null, squashIn: null, ...partial }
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
    longLivedIn: partial.mergedInto ? [partial.mergedInto] : [],
    localOnlyCommits: null,
    lastReflogAt: null,
    mergeRequests: [],
    verdict: verdict('keep'),
    unmerged: false,
    reference: null,
    mergeRequest: null,
    longLivedMerges: [],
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
    lockReason: null,
    missing,
    origin: 'other',
    appManaged: null,
    tree: missing ? null : makeTree(),
    localOnlyCommits: null,
    verdict: verdict('keep'),
    unmerged: false,
    ...partial
  }
}

/** A worktree that can be deleted and would lose nothing. */
export function makeInspection(partial: Partial<WorktreeInspection> & WorktreeRef): WorktreeInspection {
  return {
    refusal: null,
    verdict: null,
    state: `state of ${partial.path}`,
    modified: 0,
    untracked: 0,
    ops: [],
    ignoredFiles: { names: [], total: 0 },
    ignoredFolders: { names: [], total: 0 },
    lostCommits: 0,
    branch: null,
    lostCommitsWithBranches: 0,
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

export function makeSubagent(partial: Partial<Subagent> & { id: string }): Subagent {
  return {
    type: 'general-purpose',
    description: null,
    parentId: null,
    depth: 1,
    background: true,
    worktreePath: null,
    worktreeBranch: null,
    startedAt: 0,
    lastActivityAt: 0,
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
    repository: null,
    branch: null,
    lastPlace: null,
    state: 'idle',
    stateDetail: null,
    live: false,
    lastActivityAt: 0,
    mergeRequests: [],
    subagents: [],
    projectId: null,
    checkoutPath: null,
    work: null,
    snooze: null,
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

/**
 * `longLivedMerges` of a branch as the classification derives it, without the squash commit: the
 * long-lived branches that contain the tip, then the target of a merged merge request that covers it.
 */
function mockLongLivedMerges(branch: Branch, longLivedBranches: readonly string[]): LongLivedMerge[] {
  const covering = branch.mergeRequests.filter((mr) => mr.state === 'merged' && mr.tipCovered === true)
  return longLivedBranches.map((longLived): LongLivedMerge => {
    if (branch.longLivedIn.includes(longLived)) return { longLived, state: 'tip' }
    const mr = covering.find((m) => `origin/${m.targetBranch}` === longLived)
    return mr ? { longLived, state: 'merge-request', iid: mr.iid } : { longLived, state: 'no' }
  })
}

/** A branch given without `longLivedMerges` gets them from the project's long-lived branches. */
export function makeProject(partial: Partial<Project> & { name: string }): Project {
  const path = partial.path ?? `${ROOT}/${partial.name}`
  const longLivedBranches = partial.longLivedBranches ?? ['origin/main']
  const branches = (partial.branches ?? []).map((b) =>
    b.longLivedMerges.length > 0 ? b : { ...b, longLivedMerges: mockLongLivedMerges(b, longLivedBranches) }
  )
  return {
    id: path,
    path,
    origin: `git@gitlab.example.com:acme/${partial.name}.git`,
    defaultBranch: 'main',
    mainCheckout: { path, branch: 'main', sha: hex(path), tree: makeTree() },
    worktrees: [],
    stashes: [],
    mergeRequestData: null,
    notes: [],
    readAt: 0,
    active: false,
    sessionIds: [],
    issues: null,
    local: { state: 'idle', error: null },
    network: { state: 'idle', fetchedAt: null, fetchError: null, mergeRequestsError: null, issuesError: null },
    ...partial,
    longLivedBranches,
    branches
  }
}

/** Glossary "Active project": an open session that is not snoozed, an extra worktree, or an unmerged branch not kept. */
export function isActive(project: Project, sessions: readonly SessionView[]): boolean {
  return sessions.some((s) => s.projectId === project.id && s.snooze === null) || project.worktrees.length > 0 || project.branches.some(countsAsUnmerged)
}

/**
 * A snapshot whose derived project fields are consistent: `sessionIds` come from the sessions'
 * `projectId`, `active` follows the glossary (see `isActive`).
 */
export function makeSnapshot(partial: Partial<Snapshot> = {}): Snapshot {
  const sessions = partial.sessions ?? []
  const projects = (partial.projects ?? []).map((project) => {
    const sessionIds = sessions.filter((s) => s.projectId === project.id).map((s) => s.id)
    return { ...project, sessionIds, active: isActive(project, sessions) }
  })
  return {
    generatedAt: 0,
    reading: false,
    fromDisk: false,
    perimeter: {
      folders: [{ path: ROOT, found: true, projectCount: projects.filter((p) => isInside(p.path, ROOT)).length }],
      maxDepth: DEFAULT_SCAN_DEPTH,
      fromSettings: false
    },
    autoFetch: { minutes: DEFAULT_AUTO_FETCH_MINUTES, nextAt: null },
    tools: { git: '/usr/bin/git', glab: '/opt/homebrew/bin/glab', gh: '/opt/homebrew/bin/gh' },
    sessionsRead: { readAt: 0, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 0, partial: false } },
    digests: [],
    digestsRead: { readAt: 0, root: `${ROOT}/knowledge`, folderFound: true, warnings: [] },
    ...partial,
    projects,
    sessions
  }
}

/** The settings that go with a snapshot: the same folders, depth and knowledge folder. */
export function makeSettings(snapshot: Snapshot, partial: Partial<SettingsView> = {}): SettingsView {
  return {
    file: `${HOME}/Library/Application Support/agent-cockpit/settings.json`,
    folders: snapshot.perimeter.folders.map((f) => f.path),
    foldersFromFile: snapshot.perimeter.fromSettings,
    maxDepth: snapshot.perimeter.maxDepth,
    exclude: [...DEFAULT_SCAN_EXCLUDE],
    knowledgeFolder: snapshot.digestsRead.root,
    branches: {
      longLivedNames: [...DEFAULT_LONG_LIVED_NAMES],
      longLivedPrefixes: [...DEFAULT_LONG_LIVED_PREFIXES],
      staleDays: DEFAULT_STALE_DAYS,
      recentDays: DEFAULT_RECENT_DAYS
    },
    autoFetchMinutes: snapshot.autoFetch.minutes,
    applications: { editorApp: DEFAULT_EDITOR_APP, terminalApp: DEFAULT_TERMINAL_APP },
    warnings: [],
    ...partial
  }
}
