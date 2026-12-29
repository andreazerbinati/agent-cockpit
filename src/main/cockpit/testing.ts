// Fakes for the service tests: a world of projects that the fake readers return.
import type {
  Branch,
  ClassifiedProject,
  DigestFacts,
  DigestsRead,
  IssueData,
  MergeRequestData,
  OpenSession,
  Project,
  ProjectFacts,
  ProjectGraph,
  SessionsRead,
  Snapshot,
  Snooze,
  Worktree
} from '@shared/model'
import type { ReferenceMark } from '@shared/references'
import type { IssuesRead } from '../scan/network/issues'
import type { AppWorktrees } from '../sessions/app-worktrees'
import { systemTimers, type CockpitDeps, type PerimeterSettings } from './cockpit'
import { isInside } from './session-join'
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
    longLivedIn: [],
    localOnlyCommits: 0,
    lastReflogAt: null,
    mergeRequests: [],
    verdict: { class: 'keep', reason: 'long-lived' },
    unmerged: false,
    reference: null,
    mergeRequest: null,
    longLivedMerges: [],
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
    lockReason: null,
    missing: false,
    origin: 'other',
    appManaged: null,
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
    repository: null,
    branch: null,
    lastPlace: null,
    state: 'idle',
    stateDetail: null,
    live: false,
    lastActivityAt: 1,
    mergeRequests: [],
    subagents: [],
    ...overrides
  }
}

export function makeDigest(path: string, overrides: Partial<DigestFacts> = {}): DigestFacts {
  return {
    path,
    title: 'a digest',
    summary: null,
    projectPath: null,
    branch: null,
    commit: null,
    sessionIds: [],
    artifactUrl: null,
    updatedAt: 1,
    ...overrides
  }
}

export function makeMergeRequestData(readAt = 1): MergeRequestData {
  return { readAt, partial: false, mergeRequests: [] }
}

export function makeIssueData(readAt = 1, numbers: number[] = [1]): IssueData {
  return {
    readAt,
    partial: false,
    issues: numbers.map((number) => ({
      number,
      title: `Issue ${number}`,
      labels: [],
      assignees: [],
      author: null,
      createdAt: null,
      updatedAt: null,
      webUrl: `https://github.com/owner/repo/issues/${number}`
    }))
  }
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
  /** What the settings load gives; a test changes it as an edit of the settings file would. */
  settings: PerimeterSettings
  /** Whether the computer has a connection. */
  online: boolean
  /** Scanned folders that do not exist; every other one is found. */
  missingFolders: Set<string>
  /** The repositories on the disk: `discover` returns those inside the found folders it was asked for. */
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
  /** The branches kept as reference: by project path, then by branch name. */
  references: Map<string, Map<string, ReferenceMark>>
  /** The load of the marks of a path waits for its gate, and gives the marks of when it was asked. */
  referenceGates: Map<string, Deferred>
  /** The load of the marks throws, and a change rejects. */
  failReferences: boolean
  /** What `snoozes.json` holds, by session id. */
  snoozes: Map<string, Snooze>
  /** A change of the snoozes rejects. */
  failSnoozes: boolean
  /** `fetchPrune` result per path; defaults to success. */
  fetchResults: Map<string, { code: number; stderr: string }>
  mergeRequestResult: { data: MergeRequestData | null; error: string | null }
  pullRequestResult: { data: MergeRequestData | null; error: string | null }
  issuesResult: IssuesRead
  failSessions: boolean
  /** What the Claude app's own list of worktrees holds; null when it cannot be read. */
  appWorktrees: AppWorktrees | null
  digests: DigestsRead
  /** What the knowledge folder at each path holds; a path that is absent holds `digests`. */
  digestsByRoot: Map<string, DigestsRead>
  /** The digest read waits for the gate of its folder, when there is one. */
  digestGates: Map<string, Deferred>
  failDigests: boolean
  /** Why `deleteBranch` refuses, by branch name; any other branch is deleted from its project. */
  refusals: Map<string, string>
  /** `countLostCommits` result by tip; defaults to 0. */
  lost: Map<string, number | null>
  /** `countCommits` result per `<projectPath> <commit> <ref>`; defaults to `defaultCount`. */
  counts: Map<string, number | null>
  defaultCount: number | null
  /** `countCommits` waits for the gate of its key, when there is one. */
  countGates: Map<string, Deferred>
}

export const countKey = (projectPath: string, commit: string, ref: string): string => `${projectPath} ${commit} ${ref}`

export interface Harness {
  world: World
  deps: CockpitDeps
  emitted: Snapshot[]
  calls: {
    settingsLoads: number
    discover: number
    /** One entry per `discover` call: what it was given. */
    discoverArgs: { folders: string[]; maxDepth: number; exclude: string[] }[]
    readFacts: string[]
    /** One entry per `readFacts` call: the long-lived names and prefixes it was given. */
    readFactsRules: { longLivedNames: string[]; longLivedPrefixes: string[] }[]
    /** One entry per `classify` call: the thresholds it was given. */
    classifyThresholds: { staleDays: number; recentDays: number }[]
    readGraph: string[]
    fetchPrune: string[]
    /** One entry per call: `<projectPath> <branch> <tip>`. */
    deleteBranch: string[]
    /** One entry per call: `<projectPath> <tip> <deleted branches, comma separated>`. */
    countLostCommits: string[]
    readMergeRequests: string[]
    readPullRequests: string[]
    readIssues: string[]
    classify: number
    sessionReads: number
    digestReads: number
    /** One entry per digest read: the folder it was given. */
    digestRoots: string[]
    /** One entry per call: `<projectPath> <commit> <ref>`, as the git reader received them. */
    countCommits: string[]
    snapshotSaves: Project[][]
    mergeRequestSaves: string[]
    mergeRequestLoads: string[]
  }
}

export interface HarnessOptions {
  glab?: boolean
  gh?: boolean
  git?: boolean
}

export function createHarness(options: HarnessOptions = {}): Harness {
  const world: World = {
    settings: {
      folders: ['/dev'],
      foldersFromFile: true,
      maxDepth: 5,
      exclude: ['archive', 'node_modules'],
      knowledgeFolder: '/dev/knowledge',
      branches: { longLivedNames: ['main'], longLivedPrefixes: ['release/'], staleDays: 60, recentDays: 3 },
      autoFetchMinutes: 0
    },
    online: true,
    missingFolders: new Set(),
    paths: [],
    projects: new Map(),
    failing: new Set(),
    gates: new Map(),
    sessions: { sessions: [], readAt: 1, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } },
    savedProjects: null,
    stored: new Map(),
    references: new Map(),
    referenceGates: new Map(),
    failReferences: false,
    snoozes: new Map(),
    failSnoozes: false,
    fetchResults: new Map(),
    mergeRequestResult: { data: makeMergeRequestData(), error: null },
    pullRequestResult: { data: makeMergeRequestData(), error: null },
    issuesResult: { kind: 'read', data: makeIssueData(), error: null },
    failSessions: false,
    appWorktrees: null,
    digests: { digests: [], readAt: 1, folderFound: true, warnings: [] },
    digestsByRoot: new Map(),
    digestGates: new Map(),
    failDigests: false,
    refusals: new Map(),
    lost: new Map(),
    counts: new Map(),
    defaultCount: 0,
    countGates: new Map()
  }
  const emitted: Snapshot[] = []
  const calls: Harness['calls'] = {
    settingsLoads: 0,
    discover: 0,
    discoverArgs: [],
    readFacts: [],
    readFactsRules: [],
    classifyThresholds: [],
    readGraph: [],
    fetchPrune: [],
    deleteBranch: [],
    countLostCommits: [],
    readMergeRequests: [],
    readPullRequests: [],
    readIssues: [],
    classify: 0,
    sessionReads: 0,
    digestReads: 0,
    digestRoots: [],
    countCommits: [],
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
    settings: {
      load: () => {
        calls.settingsLoads += 1
        return Promise.resolve(structuredClone(world.settings))
      }
    },
    git:
      options.git === false
        ? null
        : {
            path: '/usr/bin/git',
            discover: (folders, { maxDepth, exclude }) => {
              calls.discover += 1
              calls.discoverArgs.push({ folders: [...folders], maxDepth, exclude: [...exclude] })
              const found = folders.filter((folder) => !world.missingFolders.has(folder))
              return Promise.resolve({
                projects: world.paths.filter((path) => found.some((folder) => isInside(path, folder))),
                folders: folders.map((path) => ({ path, found: found.includes(path) }))
              })
            },
            readFacts: async (path, _mergeRequests, now, { longLivedNames, longLivedPrefixes }): Promise<ProjectFacts> => {
              calls.readFacts.push(path)
              calls.readFactsRules.push({ longLivedNames, longLivedPrefixes })
              await world.gates.get(path)?.promise
              if (world.failing.has(path)) throw new Error(`boom ${path}\n    at stack frame`)
              const project = world.projects.get(path) ?? makeProject(path)
              return { ...project, readAt: now }
            },
            readGraph: (project, now, withKept): Promise<ProjectGraph> => {
              calls.readGraph.push(withKept ? `${project.path} with kept` : project.path)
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
            },
            deleteBranch: (path, branch, tip) => {
              calls.deleteBranch.push(`${path} ${branch} ${tip}`)
              const refusal = world.refusals.get(branch)
              if (refusal !== undefined) return Promise.resolve(refusal)
              const project = world.projects.get(path)
              if (project) {
                const branches = project.branches.filter((b) => b.name !== branch)
                world.projects.set(path, { ...project, branches })
              }
              return Promise.resolve(null)
            },
            countLostCommits: (path, tip, deleted) => {
              calls.countLostCommits.push(`${path} ${tip} ${deleted.join(',')}`)
              return Promise.resolve(world.lost.has(tip) ? (world.lost.get(tip) ?? null) : 0)
            },
            // Deleting worktrees is tested over real repositories: see `delete-worktrees.test.ts`.
            readWorktreeState: () => Promise.reject(new Error('no worktrees here')),
            removeWorktree: () => Promise.reject(new Error('no worktrees here')),
            countCommitsLostWith: () => Promise.resolve(null),
            countCommits: async (path, from, to) => {
              const key = countKey(path, from, to)
              calls.countCommits.push(key)
              await world.countGates.get(key)?.promise
              return world.counts.has(key) ? (world.counts.get(key) ?? null) : world.defaultCount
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
    gh: options.gh
      ? {
          path: '/usr/bin/gh',
          readPullRequests: (origin) => {
            calls.readPullRequests.push(origin)
            return Promise.resolve(world.pullRequestResult)
          },
          readIssues: (origin) => {
            calls.readIssues.push(origin)
            return Promise.resolve(world.issuesResult)
          }
        }
      : null,
    classify: (facts, _now, { staleDays, recentDays }) => {
      calls.classify += 1
      calls.classifyThresholds.push({ staleDays, recentDays })
      return facts as ClassifiedProject
    },
    sessionReader: {
      read: () => {
        calls.sessionReads += 1
        return world.failSessions ? Promise.reject(new Error('no store')) : Promise.resolve(world.sessions)
      }
    },
    appWorktreeReader: { read: () => Promise.resolve(world.appWorktrees) },
    digestReader: {
      read: async (root) => {
        calls.digestReads += 1
        calls.digestRoots.push(root)
        await world.digestGates.get(root)?.promise
        if (world.failDigests) throw new Error('no folder')
        return world.digestsByRoot.get(root) ?? world.digests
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
    referenceStore: {
      load: async (path) => {
        if (world.failReferences) throw new Error('no marks')
        const marks = new Map(world.references.get(path))
        await world.referenceGates.get(path)?.promise
        return marks
      },
      set: (path, branch, mark) => {
        if (world.failReferences) return Promise.reject(new Error('references.json cannot be read'))
        world.references.set(path, new Map(world.references.get(path)).set(branch, mark))
        return Promise.resolve()
      },
      remove: (path, branch) => {
        if (world.failReferences) return Promise.reject(new Error('references.json cannot be read'))
        world.references.get(path)?.delete(branch)
        return Promise.resolve()
      }
    },
    snoozeStore: {
      load: () => Promise.resolve(new Map(world.snoozes)),
      set: (sessionId, snooze) => {
        if (world.failSnoozes) return Promise.reject(new Error('snoozes.json cannot be read'))
        world.snoozes.set(sessionId, snooze)
        return Promise.resolve()
      },
      remove: (sessionIds) => {
        if (world.failSnoozes) return Promise.reject(new Error('snoozes.json cannot be read'))
        for (const id of sessionIds) world.snoozes.delete(id)
        return Promise.resolve()
      }
    },
    snapshotStore: store,
    now: () => Date.now(),
    timers: systemTimers,
    isOnline: () => world.online,
    emit: (snapshot) => {
      emitted.push(snapshot)
    }
  }
  return { world, deps, emitted, calls }
}
