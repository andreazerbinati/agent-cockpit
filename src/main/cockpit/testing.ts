// Fakes for the service tests: a world of projects that the fake readers return.
import type {
  Branch,
  ClassifiedProject,
  MergeRequestData,
  OpenSession,
  Project,
  ProjectFacts,
  ProjectGraph,
  SessionsRead,
  Snapshot,
  Worktree
} from '@shared/model'
import { systemTimers, type CockpitDeps } from './cockpit'
import type { SnapshotStore } from './snapshot-store'

export function makeBranch(name: string, overrides: Partial<Branch> = {}): Branch {
  return {
    name,
    sha: `sha-${name}`,
    upstream: null,
    upstreamGone: false,
    ahead: 0,
    tipDate: 0,
    worktreePath: null,
    checkedOutInMain: false,
    isLongLived: false,
    mergedInto: null,
    localOnlyCommits: 0,
    lastReflogAt: null,
    mergeRequests: [],
    verdict: { class: 'keep', reason: 'long-lived' },
    unmerged: false,
    mergeRequest: null,
    ...overrides
  }
}

export function makeWorktree(path: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    path,
    sha: 'abc',
    branch: null,
    detached: true,
    locked: false,
    missing: false,
    origin: 'other',
    tree: { statusOk: true, modified: 0, untracked: 0, ops: [], activityAt: 0 },
    localOnlyCommits: 0,
    verdict: { class: 'keep', reason: 'locked' },
    unmerged: false,
    ...overrides
  }
}

export function makeProject(path: string, overrides: Partial<ClassifiedProject> = {}): ClassifiedProject {
  return {
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    origin: null,
    defaultBranch: 'main',
    longLivedBranches: ['origin/main'],
    mainCheckout: {
      path,
      branch: 'main',
      sha: 'abc',
      tree: { statusOk: true, modified: 0, untracked: 0, ops: [], activityAt: 0 }
    },
    worktrees: [],
    branches: [],
    stashes: [],
    mergeRequestData: null,
    notes: [],
    readAt: 0,
    ...overrides
  }
}

export function makeSession(id: string, cwd: string, overrides: Partial<OpenSession> = {}): OpenSession {
  return {
    id,
    cliSessionId: null,
    source: 'desktop',
    title: 'a title',
    cwd,
    worktreePath: null,
    branch: null,
    state: 'idle',
    stateDetail: null,
    live: false,
    lastActivityAt: 1,
    mergeRequests: [],
    ...overrides
  }
}

export function makeMergeRequestData(readAt = 1): MergeRequestData {
  return { readAt, partial: false, mergeRequests: [] }
}

export interface Deferred {
  promise: Promise<void>
  release(): void
}

export function deferred(): Deferred {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

export interface World {
  /** What `discover` returns. */
  paths: string[]
  /** The project each path reads as. A path that is absent reads as a plain project. */
  projects: Map<string, ClassifiedProject>
  /** `readFacts` throws for these. */
  failing: Set<string>
  /** `readFacts` waits for the gate of its path, when there is one. */
  gates: Map<string, Deferred>
  sessions: SessionsRead
  savedProjects: Project[] | null
  stored: Map<string, MergeRequestData>
  /** `fetchPrune` result per path; defaults to success. */
  fetchResults: Map<string, { code: number; stderr: string }>
  mergeRequestResult: { data: MergeRequestData | null; error: string | null }
  failSessions: boolean
}

export interface Harness {
  world: World
  deps: CockpitDeps
  emitted: Snapshot[]
  calls: {
    discover: number
    readFacts: string[]
    readGraph: string[]
    fetchPrune: string[]
    readMergeRequests: string[]
    classify: number
    sessionReads: number
    snapshotSaves: Project[][]
    mergeRequestSaves: string[]
    mergeRequestLoads: string[]
  }
}

export interface HarnessOptions {
  glab?: boolean
  git?: boolean
}

export function createHarness(options: HarnessOptions = {}): Harness {
  const world: World = {
    paths: [],
    projects: new Map(),
    failing: new Set(),
    gates: new Map(),
    sessions: { sessions: [], readAt: 1, storeFound: true, warnings: [] },
    savedProjects: null,
    stored: new Map(),
    fetchResults: new Map(),
    mergeRequestResult: { data: makeMergeRequestData(), error: null },
    failSessions: false
  }
  const emitted: Snapshot[] = []
  const calls: Harness['calls'] = {
    discover: 0,
    readFacts: [],
    readGraph: [],
    fetchPrune: [],
    readMergeRequests: [],
    classify: 0,
    sessionReads: 0,
    snapshotSaves: [],
    mergeRequestSaves: [],
    mergeRequestLoads: []
  }
  const store: SnapshotStore = {
    load: () => Promise.resolve(world.savedProjects),
    save: (projects) => {
      calls.snapshotSaves.push(projects)
      return Promise.resolve()
    }
  }
  const deps: CockpitDeps = {
    root: '/dev',
    maxDepth: 5,
    git:
      options.git === false
        ? null
        : {
            path: '/usr/bin/git',
            discover: () => {
              calls.discover += 1
              return Promise.resolve([...world.paths])
            },
            readFacts: async (path, _mergeRequests, now): Promise<ProjectFacts> => {
              calls.readFacts.push(path)
              await world.gates.get(path)?.promise
              if (world.failing.has(path)) throw new Error(`boom ${path}\n    at stack frame`)
              const project = world.projects.get(path) ?? makeProject(path)
              return { ...project, readAt: now }
            },
            readGraph: (project, now): Promise<ProjectGraph> => {
              calls.readGraph.push(project.path)
              return Promise.resolve({
                projectId: project.path,
                commits: [],
                tips: [],
                longLived: [],
                truncated: false,
                readAt: now
              })
            },
            fetchPrune: (path) => {
              calls.fetchPrune.push(path)
              return Promise.resolve(world.fetchResults.get(path) ?? { code: 0, stderr: '' })
            }
          },
    glab: options.glab
      ? {
          path: '/usr/bin/glab',
          readMergeRequests: (origin) => {
            calls.readMergeRequests.push(origin)
            return Promise.resolve(world.mergeRequestResult)
          }
        }
      : null,
    classify: (facts) => {
      calls.classify += 1
      return facts as ClassifiedProject
    },
    sessionReader: {
      read: () => {
        calls.sessionReads += 1
        return world.failSessions ? Promise.reject(new Error('no store')) : Promise.resolve(world.sessions)
      }
    },
    mergeRequestStore: {
      load: (path) => {
        calls.mergeRequestLoads.push(path)
        return Promise.resolve(world.stored.get(path) ?? null)
      },
      save: (path, data) => {
        calls.mergeRequestSaves.push(path)
        world.stored.set(path, data)
        return Promise.resolve()
      }
    },
    snapshotStore: store,
    now: () => Date.now(),
    timers: systemTimers,
    emit: (snapshot) => {
      emitted.push(snapshot)
    }
  }
  return { world, deps, emitted, calls }
}
