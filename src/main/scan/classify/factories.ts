import type {
  Branch,
  BranchFacts,
  BranchMergeRequest,
  ClassifiedProject,
  MainCheckout,
  Millis,
  ProjectFacts,
  StashFacts,
  TreeState,
  WorktreeFacts
} from '@shared/model'
import type { ReferenceMarks } from '@shared/references'
import { classifyProject, type ClassifyOptions } from './index'

export const DAY = 86_400_000
/** Fixed clock of every test. */
export const NOW: Millis = Date.UTC(2026, 5, 15, 12, 0, 0)

export function daysAgo(days: number): Millis {
  return NOW - days * DAY
}

export function tree(overrides: Partial<TreeState> = {}): TreeState {
  return { statusOk: true, modified: 0, untracked: 0, ops: [], activityAt: daysAgo(30), ...overrides }
}

/** A pushed, in-sync, recent branch that no rule but the last one matches. */
export function branch(overrides: Partial<BranchFacts> = {}): BranchFacts {
  return {
    name: 'feat-x',
    sha: 'a'.repeat(40),
    upstream: 'origin/feat-x',
    upstreamGone: false,
    ahead: 0,
    tipDate: daysAgo(5),
    worktreePath: null,
    checkedOutInMain: false,
    isLongLived: false,
    mergedInto: null,
    longLivedIn: [],
    localOnlyCommits: 0,
    lastReflogAt: daysAgo(5),
    mergeRequests: [],
    ...overrides
  }
}

export function mergeRequest(overrides: Partial<BranchMergeRequest> = {}): BranchMergeRequest {
  return {
    iid: 1,
    state: 'opened',
    title: 'A change',
    sourceBranch: 'feat-x',
    targetBranch: 'main',
    sha: 'b'.repeat(40),
    squashCommitSha: null,
    draft: false,
    hasConflicts: false,
    mergeStatus: null,
    mergedAt: null,
    updatedAt: null,
    webUrl: 'https://gitlab.example.com/g/p/-/merge_requests/1',
    tipCovered: null,
    commitsAfter: null,
    squashIn: null,
    ...overrides
  }
}

export function worktree(overrides: Partial<WorktreeFacts> = {}): WorktreeFacts {
  return {
    path: '/work/repo-wt',
    sha: 'c'.repeat(40),
    branch: null,
    detached: true,
    locked: false,
    lockReason: null,
    missing: false,
    origin: 'other',
    appManaged: null,
    tree: tree(),
    localOnlyCommits: 0,
    ...overrides
  }
}

export function stash(overrides: Partial<StashFacts> = {}): StashFacts {
  return {
    ref: 'stash@{0}',
    sha: 'd'.repeat(40),
    date: daysAgo(10),
    branch: 'feat-x',
    message: 'half done',
    branchExists: true,
    ...overrides
  }
}

export function mainCheckout(overrides: Partial<MainCheckout> = {}): MainCheckout {
  return { path: '/work/repo', branch: 'main', sha: 'e'.repeat(40), tree: tree(), ...overrides }
}

export function facts(overrides: Partial<ProjectFacts> = {}): ProjectFacts {
  return {
    path: '/work/repo',
    name: 'repo',
    origin: 'git@gitlab.example.com:g/p.git',
    defaultBranch: 'main',
    longLivedBranches: ['origin/main'],
    mainCheckout: mainCheckout(),
    worktrees: [],
    branches: [],
    stashes: [],
    mergeRequestData: null,
    notes: [],
    readAt: NOW,
    ...overrides
  }
}

/** Classifies one branch inside a project. `data` true means merge request data is present. */
export function classifyBranchOf(
  branchFacts: Partial<BranchFacts>,
  project: Partial<ProjectFacts> & { withMergeRequestData?: boolean } = {},
  options?: Partial<ClassifyOptions>,
  marks?: ReferenceMarks
): Branch {
  const { withMergeRequestData, ...rest } = project
  const result = classifyProject(
    facts({
      branches: [branch(branchFacts)],
      mergeRequestData: withMergeRequestData ? { readAt: NOW, partial: false } : null,
      ...rest
    }),
    NOW,
    options,
    marks
  )
  const first = result.branches[0]
  if (!first) throw new Error('no branch in the result')
  return first
}

/** Classifies a project with the given worktrees and branches. */
export function classifyWith(
  worktrees: WorktreeFacts[],
  branches: BranchFacts[] = [],
  options?: Partial<ClassifyOptions>,
  marks?: ReferenceMarks
): ClassifiedProject {
  return classifyProject(facts({ worktrees, branches }), NOW, options, marks)
}
