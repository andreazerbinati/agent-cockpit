import type {
  ClassifiedProject,
  Digest,
  DigestAge,
  DigestFacts,
  DigestsRead,
  IssueData,
  Millis,
  MergeRequestData,
  OpenSession,
  PerimeterFolder,
  Project,
  ProjectFacts,
  ProjectGraph,
  SessionView,
  SessionsRead,
  Snapshot,
  Snooze,
  Worktree
} from '@shared/model'
import { canDelete, type BranchAtTip, type BranchDeletion, type LostCommits } from '@shared/deletion'
import { forgeOf } from '@shared/forge'
import { canKeepAsReference, MAX_REFERENCE_NOTE, type ReferenceMarks } from '@shared/references'
import { DEFAULT_AUTO_FETCH_MINUTES, DEFAULT_SCAN_DEPTH, type AutoFetchMinutes, type BranchRules } from '@shared/settings'
import { canSnooze, snoozeEnd, snoozeHolds, type SnoozeChoice } from '@shared/snooze'
import {
  isUnder,
  worktreeProtection,
  type WorktreeDeletion,
  type WorktreeInspection,
  type WorktreeRef,
  type WorktreeTarget
} from '@shared/worktree-deletion'
import type { ReferenceStore } from '../references'
import type { PerimeterDiscovery, WorktreeStateRead } from '../scan/git'
import { mapLimit } from '../scan/git/concurrency'
import type { IssuesRead } from '../scan/network/issues'
import type { MergeRequestRead } from '../scan/network/merge-requests'
import { chooseAgeRef, placeDigest } from './digest-join'
import type { AppWorktrees } from '../sessions/app-worktrees'
import type { SnoozeStore } from '../snoozes'
import {
  checkoutsOf,
  followAppWorktrees,
  isActiveProject,
  isCloudSessionId,
  isInside,
  placeCloudSession,
  placeSession,
  workOf,
  type Checkout
} from './session-join'
import type { SnapshotStore } from './snapshot-store'

export const LOCAL_CONCURRENCY = 6
export const NETWORK_CONCURRENCY = 4
export const SESSION_INTERVAL_MS = 5_000
export const DIGEST_INTERVAL_MS = 30_000
export const LOCAL_INTERVAL_MS = 5 * 60_000
/** How often the automatic fetch checks whether it is due. */
export const AUTO_FETCH_CHECK_MS = 30_000
export const FOCUS_STALE_MS = 60_000
/** At most four snapshots per second. */
export const EMIT_MIN_INTERVAL_MS = 250
export const SAVE_DEBOUNCE_MS = 2_000

type TimerHandle = ReturnType<typeof setTimeout>

export interface Timers {
  setTimeout(callback: () => void, ms: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
  setInterval(callback: () => void, ms: number): TimerHandle
  clearInterval(handle: TimerHandle): void
}

export const systemTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle)
}

/** What the service needs from git. Absent when there is no git binary. */
export interface GitReaders {
  path: string
  discover(folders: readonly string[], options: { maxDepth: number; exclude: string[] }): Promise<PerimeterDiscovery>
  readFacts(
    projectPath: string,
    mergeRequests: MergeRequestData | null,
    now: Millis,
    longLived: Pick<BranchRules, 'longLivedNames' | 'longLivedPrefixes'>
  ): Promise<ProjectFacts>
  readGraph(project: ClassifiedProject, now: Millis, withKept: boolean): Promise<ProjectGraph>
  /** `git fetch --prune`. Called by the network refresh and nowhere else. With `deleteBranch` and `removeWorktree`, the only writing calls. */
  fetchPrune(projectPath: string): Promise<{ code: number; stderr: string }>
  /**
   * Deletes a local branch that is on `tip`, merged or not. Null when it was deleted, otherwise why it
   * was not. Called by `deleteBranches` and `deleteWorktrees` and nowhere else.
   */
  deleteBranch(projectPath: string, branch: string, tip: string): Promise<string | null>
  /** Commits reachable from `to` and not from `from`; null when git fails, e.g. `from` is not in the repository. Never throws. */
  countCommits(projectPath: string, from: string, to: string): Promise<number | null>
  /** Commits reachable from `tip` that no ref would reach any more without the branches of `deleted`; null when git fails. */
  countLostCommits(projectPath: string, tip: string, deleted: readonly string[]): Promise<number | null>
  /** What is in an extra worktree now, or why it cannot be deleted. */
  readWorktreeState(projectPath: string, path: string): Promise<WorktreeStateRead>
  /**
   * Removes an extra worktree that still is what `state` stands for, its changes included. `refusal`
   * is null when it was removed. Called by `deleteWorktrees` and nowhere else.
   */
  removeWorktree(projectPath: string, path: string, state: string): Promise<{ refusal: string | null; head: string | null }>
  /** Commits reachable from `tip` that nothing would hold without the worktrees and branches of `gone`; null when git fails. */
  countCommitsLostWith(
    projectPath: string,
    tip: string,
    gone: { worktrees: readonly string[]; branches: readonly string[] }
  ): Promise<number | null>
}

/** What the service needs from glab. Absent when there is no glab binary. */
export interface GlabReader {
  path: string
  readMergeRequests(
    originUrl: string,
    now: Millis
  ): Promise<MergeRequestRead>
}

/** What the service needs from gh. Absent when there is no gh binary. */
export interface GhReader {
  path: string
  /** The pull requests of a project, in the model of the merge requests. */
  readPullRequests(
    originUrl: string,
    now: Millis
  ): Promise<MergeRequestRead>
  readIssues(originUrl: string, now: Millis): Promise<IssuesRead>
}

export interface MergeRequestStorage {
  load(projectPath: string): Promise<MergeRequestData | null>
  save(projectPath: string, data: MergeRequestData): Promise<void>
}

/** What the service needs from the settings. Every path is absolute. */
export interface PerimeterSettings {
  /** The scanned folders, without duplicates. */
  folders: string[]
  /** False when the settings file names no folders and `folders` is the default. */
  foldersFromFile: boolean
  maxDepth: number
  exclude: string[]
  knowledgeFolder: string
  branches: BranchRules
  /** Minutes between two automatic fetches; 0 when they are off. */
  autoFetchMinutes: AutoFetchMinutes
}

export interface CockpitDeps {
  /** The settings of the perimeter, read from the settings file at each call. Never rejects. */
  settings: { load(): Promise<PerimeterSettings> }
  git: GitReaders | null
  glab: GlabReader | null
  gh: GhReader | null
  classify(
    facts: ProjectFacts,
    now: Millis,
    thresholds: Pick<BranchRules, 'staleDays' | 'recentDays'>,
    marks: ReferenceMarks
  ): ClassifiedProject
  sessionReader: { read(): Promise<SessionsRead> }
  /** The Claude app's own list of its worktrees; null when it cannot be read. Never rejects. */
  appWorktreeReader: { read(): Promise<AppWorktrees | null> }
  /** `root` is the absolute path of the knowledge folder. */
  digestReader: { read(root: string): Promise<DigestsRead> }
  mergeRequestStore: MergeRequestStorage
  referenceStore: ReferenceStore
  snoozeStore: SnoozeStore
  snapshotStore: SnapshotStore
  now(): Millis
  timers: Timers
  /** False only when the computer has no connection: the automatic fetch then waits. */
  isOnline(): boolean
  emit(snapshot: Snapshot): void
}

export interface Cockpit {
  /**
   * Loads the settings and the saved projects, then reads sessions and the whole perimeter. Resolves
   * when the first local read is done.
   */
  start(): Promise<void>
  /** Stops the timers and writes the pending copy to disk. */
  stop(): Promise<void>
  getSnapshot(): Snapshot
  /** Local read of one project (rejects for an unknown id) or of the whole perimeter. */
  refreshLocal(projectId?: string): Promise<void>
  /**
   * Loads the settings again after they were changed and applies them: emits a snapshot with the new
   * perimeter at once, then reads the whole perimeter and the digests with them. Resolves when that
   * read of the perimeter is done.
   */
  applySettings(): Promise<void>
  /** Fetch, merge request read and issue read of one project (rejects for an unknown id) or of every project with an origin. */
  refreshNetwork(projectId?: string): Promise<void>
  /** As `CockpitApi.getGraph`. */
  getGraph(projectId: string, withKept?: boolean): Promise<ProjectGraph>
  /** As `CockpitApi.keepAsReference`; the rules of what can be kept are checked against the snapshot. */
  keepAsReference(projectId: string, branch: string, tip: string, note: string): Promise<void>
  /** As `CockpitApi.stopKeeping`; rejects for an unknown project. */
  stopKeeping(projectId: string, branch: string): Promise<void>
  /** As `CockpitApi.countLostCommits`; rejects for an unknown project. */
  countLostCommits(projectId: string, branches: readonly BranchAtTip[]): Promise<LostCommits[]>
  /** As `CockpitApi.deleteBranches`; rejects for an unknown project, before anything is deleted. */
  deleteBranches(projectId: string, branches: readonly BranchAtTip[]): Promise<BranchDeletion[]>
  /** As `CockpitApi.inspectWorktrees`; rejects for an unknown project. */
  inspectWorktrees(worktrees: readonly WorktreeRef[]): Promise<WorktreeInspection[]>
  /** As `CockpitApi.deleteWorktrees`; rejects for an unknown project, before anything is deleted. */
  deleteWorktrees(targets: readonly WorktreeTarget[]): Promise<WorktreeDeletion[]>
  /** As `CockpitApi.snoozeSession`. */
  snoozeSession(sessionId: string, choice: SnoozeChoice): Promise<void>
  /** As `CockpitApi.unsnoozeSession`. */
  unsnoozeSession(sessionId: string): Promise<void>
  onWindowFocus(): void
}

interface AgePlan {
  /** Project, commit and shown ref: what a count is about. */
  identity: string
  /** The identity and the read of the project the count was made on. */
  key: string
  project: ClassifiedProject
  commit: string
  gitRef: string
  shown: string
}

interface Entry {
  data: ClassifiedProject
  /** The open issues of the last network refresh that read them; kept across local reads. */
  issues: IssueData | null
  local: Project['local']
  network: Project['network']
}

const idleNetwork = (): Project['network'] => ({
  state: 'idle',
  fetchedAt: null,
  fetchError: null,
  mergeRequestsError: null,
  issuesError: null
})

/** First line of the message, no stack, at most 160 characters. */
export function shortMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error'
  const line = text.split('\n').find((part) => part.trim() !== '') ?? 'unknown error'
  const trimmed = line.trim()
  return trimmed.length > 160 ? `${trimmed.slice(0, 157)}...` : trimmed
}

function hasReadFailed(data: ClassifiedProject): boolean {
  return data.notes.some((note) => note.code === 'read-failed')
}

function emptyData(path: string, name: string, now: Millis, detail: string): ClassifiedProject {
  return {
    path,
    name,
    origin: null,
    defaultBranch: null,
    longLivedBranches: [],
    mainCheckout: {
      path,
      branch: null,
      sha: null,
      tree: { statusOk: false, modified: 0, untracked: 0, ops: [], activityAt: 0 }
    },
    worktrees: [],
    branches: [],
    stashes: [],
    mergeRequestData: null,
    notes: [{ code: 'read-failed', detail }],
    readAt: now
  }
}

/** The classified part of a saved project; what the snapshot adds on top is derived again. */
function classifiedOf(project: Project): ClassifiedProject {
  const copy: Partial<Project> = { ...project }
  delete copy.id
  delete copy.active
  delete copy.sessionIds
  delete copy.issues
  delete copy.local
  delete copy.network
  return copy as ClassifiedProject
}

/** The issues of a saved project; null for a copy saved before issues existed, or with another shape. */
function savedIssues(project: Project): IssueData | null {
  const issues: unknown = project.issues
  if (typeof issues !== 'object' || issues === null) return null
  const data = issues as Record<string, unknown>
  return typeof data.readAt === 'number' && typeof data.partial === 'boolean' && Array.isArray(data.issues)
    ? (issues as IssueData)
    : null
}

function baseName(path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) || trimmed
}

export function createCockpit(deps: CockpitDeps): Cockpit {
  const { git, glab, gh, timers } = deps
  const entries = new Map<string, Entry>()
  /** The settings last loaded; null until `start()`, or an earlier perimeter read, has loaded them. */
  let settings: PerimeterSettings | null = null
  let settingsLoads = 0
  /** Which load `settings` comes from. */
  let settingsLoadHeld = 0
  /** Whether each scanned folder existed at the last discovery that included it. */
  const foldersFound = new Map<string, boolean>()
  let rawSessions: OpenSession[] = []
  let sessionsInfo: Snapshot['sessionsRead'] = {
    readAt: null,
    storeFound: true,
    warnings: [],
    cloud: { state: 'read', readAt: null, partial: false }
  }
  let sessionsSignature: string | null = null
  /** By session id, as `snoozes.json` holds them. One that no longer holds is dropped at the next read of the sessions. */
  let snoozes = new Map<string, Snooze>()
  let rawDigests: DigestFacts[] = []
  /** Null before the first read. */
  let digestsInfo: Snapshot['digestsRead'] | null = null
  let digestsSignature: string | null = null
  /** The last count per digest path; `identity` says what was counted, `key` also on which read of the project. */
  const ageCache = new Map<string, { identity: string; key: string; age: DigestAge | null }>()
  let agesRunning: Promise<void> | null = null
  let agesAgain = false
  let fromDisk = false
  let reading = false
  /** The part of `start()` up to the first emit; null before `start()`. */
  let launched: Promise<void> | null = null
  let stopped = false
  let lastLocalFinishedAt: Millis | null = null

  const localInflight = new Map<string, Promise<void>>()
  /** The branch rules each local read of `localInflight` started with. */
  const inflightRules = new Map<string, string>()
  const networkInflight = new Map<string, Promise<void>>()
  /** Refreshes of every project that are running. */
  let fullFetches = 0
  /** When every project was last fetched, whatever came of it; at launch, the newest fetch of the saved projects. */
  let lastFullFetchAt: Millis | null = null
  let perimeterRead: Promise<void> | null = null
  /** The read of the perimeter that waits for the running one to finish. */
  let nextPerimeterRead: Promise<void> | null = null
  /** The read of the sessions that is running; it resolves with whether it succeeded. */
  let sessionsInflight: Promise<boolean> | null = null
  let digestsBusy = false
  /** The last graph asked for each project; `withKept` says which of its two graphs it is. */
  const graphCache = new Map<string, { readAt: Millis; withKept: boolean; promise: Promise<ProjectGraph> }>()

  let sessionTimer: TimerHandle | null = null
  let digestTimer: TimerHandle | null = null
  let localTimer: TimerHandle | null = null
  let autoFetchTimer: TimerHandle | null = null
  let emitTimer: TimerHandle | null = null
  let lastEmitAt: Millis | null = null
  let saveTimer: TimerHandle | null = null
  let saveDirty = false
  let saveChain: Promise<void> = Promise.resolve()

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  /** Loads the settings and holds them. A load that finishes after a later one is ignored. */
  async function loadSettings(): Promise<void> {
    settingsLoads += 1
    const load = settingsLoads
    const loaded = await deps.settings.load()
    if (stopped || load < settingsLoadHeld) return
    settingsLoadHeld = load
    settings = loaded
    for (const path of [...foldersFound.keys()]) if (!loaded.folders.includes(path)) foldersFound.delete(path)
  }

  // ---------------------------------------------------------------------------
  // Snapshot
  // ---------------------------------------------------------------------------

  function toProject(entry: Entry, sessionIds: string[], awakeSessions: number): Project {
    return {
      ...entry.data,
      id: entry.data.path,
      active: isActiveProject(entry.data, awakeSessions),
      sessionIds,
      issues: entry.issues,
      local: entry.local,
      network: entry.network
    }
  }

  function allCheckouts(): Checkout[] {
    const checkouts: Checkout[] = []
    for (const entry of entries.values()) checkouts.push(...checkoutsOf(entry.data))
    return checkouts
  }

  /** What the age of a digest depends on; null when it has no age to count. */
  function planAge(digest: DigestFacts, projectId: string | null): AgePlan | null {
    if (projectId === null || digest.commit === null) return null
    const project = entries.get(projectId)?.data
    if (project === undefined) return null
    const { gitRef, shown } = chooseAgeRef(project, digest.branch)
    const identity = [projectId, digest.commit, shown].join('\0')
    return { identity, key: `${identity}\0${project.readAt}`, project, commit: digest.commit, gitRef, shown }
  }

  /**
   * The count of the cache, while it is for the same project, commit and ref. A new read of the
   * project recounts but keeps showing the previous count until the new one arrives.
   */
  function ageOf(digest: DigestFacts, projectId: string | null): DigestAge | null {
    const plan = planAge(digest, projectId)
    const cached = plan === null ? undefined : ageCache.get(digest.path)
    return plan !== null && cached !== undefined && cached.identity === plan.identity ? cached.age : null
  }

  function toPerimeterFolder(path: string): PerimeterFolder {
    let projectCount = 0
    for (const projectPath of entries.keys()) if (isInside(projectPath, path)) projectCount += 1
    return { path, found: foldersFound.get(path) ?? null, projectCount }
  }

  function buildSnapshot(): Snapshot {
    const checkouts = allCheckouts()
    const now = deps.now()
    const classified = [...entries.values()].map((entry) => entry.data).sort((a, b) => a.path.localeCompare(b.path))

    const sessions: SessionView[] = []
    const idsByProject = new Map<string, string[]>()
    const awakeByProject = new Map<string, number>()
    for (const session of rawSessions) {
      const placement =
        session.source === 'cloud' ? placeCloudSession(session, classified) : placeSession(session, checkouts)
      const snooze = heldSnooze(session, now)
      sessions.push({ ...session, ...placement, work: workOf(session, placement, checkouts), snooze })
      if (placement.projectId !== null) {
        const ids = idsByProject.get(placement.projectId) ?? []
        ids.push(session.id)
        idsByProject.set(placement.projectId, ids)
        if (snooze === null) {
          awakeByProject.set(placement.projectId, (awakeByProject.get(placement.projectId) ?? 0) + 1)
        }
      }
    }

    const projects = [...entries.values()]
      .map((entry) =>
        toProject(entry, idsByProject.get(entry.data.path) ?? [], awakeByProject.get(entry.data.path) ?? 0)
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))

    const digests: Digest[] =
      git === null
        ? []
        : rawDigests.map((digest) => {
            const projectId = placeDigest(digest.projectPath, checkouts)
            return { ...digest, projectId, age: ageOf(digest, projectId) }
          })

    return {
      projects,
      sessions,
      generatedAt: now,
      reading,
      fromDisk,
      perimeter: {
        folders: (settings?.folders ?? []).map(toPerimeterFolder),
        maxDepth: settings?.maxDepth ?? DEFAULT_SCAN_DEPTH,
        fromSettings: settings?.foldersFromFile ?? false
      },
      autoFetch: { minutes: settings?.autoFetchMinutes ?? DEFAULT_AUTO_FETCH_MINUTES, nextAt: nextAutoFetchAt() },
      tools: { git: git?.path ?? null, glab: glab?.path ?? null, gh: gh?.path ?? null },
      sessionsRead: sessionsInfo,
      digests,
      digestsRead: digestsInfo ?? {
        readAt: null,
        root: settings?.knowledgeFolder ?? '',
        folderFound: true,
        warnings: []
      }
    }
  }

  function emitNow(): void {
    if (stopped) return
    lastEmitAt = deps.now()
    deps.emit(buildSnapshot())
  }

  /** Leading emit, then at most one every 250 ms; changes inside the window share one trailing emit. */
  function requestEmit(): void {
    if (stopped || emitTimer !== null) return
    const wait = lastEmitAt === null ? 0 : lastEmitAt + EMIT_MIN_INTERVAL_MS - deps.now()
    if (wait <= 0) {
      emitNow()
      return
    }
    emitTimer = timers.setTimeout(() => {
      emitTimer = null
      emitNow()
    }, wait)
  }

  // ---------------------------------------------------------------------------
  // Saved copy
  // ---------------------------------------------------------------------------

  function writeSaved(): Promise<void> {
    saveDirty = false
    const projects = [...entries.values()].map((entry) =>
      toProject(
        {
          ...entry,
          local: { state: 'idle', error: entry.local.error },
          network: { ...entry.network, state: 'idle' }
        },
        [],
        0
      )
    )
    saveChain = saveChain.then(() => deps.snapshotStore.save(projects)).catch(() => undefined)
    return saveChain
  }

  function scheduleSave(): void {
    if (stopped) return
    saveDirty = true
    if (saveTimer !== null) timers.clearTimeout(saveTimer)
    saveTimer = timers.setTimeout(() => {
      saveTimer = null
      void writeSaved()
    }, SAVE_DEBOUNCE_MS)
  }

  // ---------------------------------------------------------------------------
  // Local read
  // ---------------------------------------------------------------------------

  async function loadSavedMergeRequests(path: string): Promise<MergeRequestData | null> {
    try {
      return await deps.mergeRequestStore.load(path)
    } catch {
      return null
    }
  }

  /** The branches kept as reference; none when they cannot be loaded. */
  async function loadMarks(path: string): Promise<ReferenceMarks> {
    try {
      return await deps.referenceStore.load(path)
    } catch {
      return new Map()
    }
  }

  /**
   * `knownOnly`: the read refreshes a project that exists, it never adds one. A perimeter read that
   * dropped the project while this one ran wins.
   */
  async function doReadOne(path: string, announce: boolean, knownOnly: boolean): Promise<void> {
    // No project is read before the settings are loaded.
    if (git === null || stopped || settings === null) return
    // Held for the whole read, so that its facts and its classes follow the same rules.
    const { branches } = settings
    const before = entries.get(path)
    if (announce && before) {
      entries.set(path, { ...before, local: { state: 'reading', error: before.local.error } })
      requestEmit()
    }
    let result: Entry
    try {
      const saved = await loadSavedMergeRequests(path)
      const now = deps.now()
      const facts = followAppWorktrees(
        await git.readFacts(path, saved, now, branches),
        await deps.appWorktreeReader.read(),
        mayBeOpen
      )
      // Loaded after the facts, so that a mark saved while git ran is followed.
      const marks = await loadMarks(path)
      const data = deps.classify(facts, now, branches, marks)
      const failure = facts.notes.find((note) => note.code === 'read-failed')
      const current = entries.get(path)
      // A read that fails never replaces the data of a read that succeeded.
      const keep = failure !== undefined && current !== undefined && !hasReadFailed(current.data)
      result = {
        data: keep ? current.data : data,
        issues: current?.issues ?? null,
        local:
          failure === undefined
            ? { state: 'idle', error: null }
            : { state: 'failed', error: shortMessage(failure.detail ?? 'read failed') },
        network: current?.network ?? idleNetwork()
      }
    } catch (error) {
      const message = shortMessage(error)
      const current = entries.get(path)
      result = {
        data: current?.data ?? emptyData(path, baseName(path), deps.now(), message),
        issues: current?.issues ?? null,
        local: { state: 'failed', error: message },
        network: current?.network ?? idleNetwork()
      }
    }
    if (stopped) return
    if (knownOnly && !entries.has(path)) return
    entries.set(path, result)
    scheduleSave()
    requestEmit()
    void computeAges()
  }

  function readOne(path: string, announce: boolean, knownOnly = false): Promise<void> {
    const rules = JSON.stringify(settings?.branches)
    const running = localInflight.get(path)
    if (running) {
      if (inflightRules.get(path) === rules) return running
      // It classifies with the branch rules of before a change, so one more read follows it.
      return running.then(() => readOne(path, announce, knownOnly))
    }
    inflightRules.set(path, rules)
    const task = doReadOne(path, announce, knownOnly).finally(() => localInflight.delete(path))
    localInflight.set(path, task)
    return task
  }

  /**
   * A read of one project after a change to what its classes come from. One that runs already may
   * have loaded the data of before, so it is waited for and the project is read again.
   */
  async function readAfterChange(path: string): Promise<void> {
    await localInflight.get(path)?.catch(() => undefined)
    // A perimeter read may have dropped the project meanwhile: it must not come back.
    if (!entries.has(path)) return
    await readOne(path, true, true)
  }

  /**
   * The paths of the projects inside the scanned folders; null when they cannot be listed. Notes which
   * of the folders exist.
   */
  async function discoverProjectPaths(reader: GitReaders, using: PerimeterSettings): Promise<string[] | null> {
    const { folders, maxDepth, exclude } = using
    if (folders.length === 0) return []
    try {
      const discovery = await reader.discover(folders, { maxDepth, exclude })
      for (const { path, found } of discovery.folders) {
        // The settings may have changed meanwhile: a folder that is no longer scanned stays forgotten.
        if (settings?.folders.includes(path)) foldersFound.set(path, found)
      }
      return discovery.projects
    } catch {
      return null
    }
  }

  async function readPerimeter(): Promise<void> {
    if (git === null) return
    reading = true
    requestEmit()
    try {
      // Every read of the perimeter starts here, so a settings file edited by hand takes effect.
      await loadSettings()
      if (stopped || settings === null) return
      // Not awaited: the read of the perimeter must not wait for the knowledge folder.
      void readDigests()
      const paths = await discoverProjectPaths(git, settings)
      if (stopped) return
      // Keep what is known when the perimeter cannot be listed.
      if (paths !== null) {
        const found = new Set(paths)
        for (const id of [...entries.keys()]) {
          if (!found.has(id)) {
            entries.delete(id)
            graphCache.delete(id)
          }
        }
        requestEmit()
        await mapLimit(paths, LOCAL_CONCURRENCY, async (path) => {
          await readOne(path, false)
          // It may have joined a read that only refreshes a known project and so did not add this one,
          // as when its folder was removed and added back during that read.
          if (!stopped && !entries.has(path)) await readOne(path, false)
        })
      }
    } finally {
      reading = false
      fromDisk = false
      lastLocalFinishedAt = deps.now()
      scheduleSave()
      requestEmit()
    }
    // Not awaited: a slow count must not keep the perimeter read from finishing.
    void computeAges()
  }

  function refreshLocalAll(): Promise<void> {
    if (perimeterRead !== null) return perimeterRead
    const task = readPerimeter().finally(() => {
      perimeterRead = null
    })
    perimeterRead = task
    return task
  }

  /**
   * A read of the whole perimeter that starts after this call, so with the settings as they are now:
   * a running read may have loaded the previous ones. Calls made while one waits share it.
   */
  function rereadPerimeter(): Promise<void> {
    if (perimeterRead === null) return refreshLocalAll()
    if (nextPerimeterRead === null) {
      const next = (): Promise<void> => {
        nextPerimeterRead = null
        return stopped ? Promise.resolve() : refreshLocalAll()
      }
      nextPerimeterRead = perimeterRead.then(next, next)
    }
    return nextPerimeterRead
  }

  async function applySettings(): Promise<void> {
    if (launched === null || stopped) return
    // The saved projects must be in place first: they would replace the ones read here.
    await launched
    await loadSettings()
    if (stopped) return
    requestEmit()
    // The next perimeter read reads the digests too, but the running one can take long.
    if (perimeterRead !== null) void readDigests()
    await rereadPerimeter()
    checkAutoFetch()
  }

  function requireProject(projectId: string): void {
    if (!entries.has(projectId)) throw new Error(`Unknown project: ${projectId}`)
  }

  async function refreshLocal(projectId?: string): Promise<void> {
    if (git === null) return
    if (projectId === undefined) return refreshLocalAll()
    requireProject(projectId)
    return readOne(projectId, true, true)
  }

  // ---------------------------------------------------------------------------
  // Network refresh
  // ---------------------------------------------------------------------------

  function setNetwork(path: string, patch: Partial<Project['network']>): void {
    const entry = entries.get(path)
    if (!entry) return
    entry.network = { ...entry.network, ...patch }
    requestEmit()
  }

  function setIssues(path: string, issues: IssueData | null, error: string | null): void {
    const entry = entries.get(path)
    if (!entry) return
    entry.issues = issues
    setNetwork(path, { issuesError: error === null ? null : shortMessage(error) })
  }

  async function doNetworkOne(path: string): Promise<void> {
    const entry = entries.get(path)
    const origin = entry?.data.origin ?? null
    if (git === null || origin === null) return
    setNetwork(path, { state: 'refreshing' })

    try {
      const fetched = await git.fetchPrune(path)
      if (fetched.code === 0) setNetwork(path, { fetchedAt: deps.now(), fetchError: null })
      else setNetwork(path, { fetchError: shortMessage(fetched.stderr.trim() || `git fetch exited with ${fetched.code}`) })
    } catch (error) {
      setNetwork(path, { fetchError: shortMessage(error) })
    }

    // A GitHub project's requests are read with gh; any other origin goes to glab, which reads GitLab only.
    const readRequests =
      forgeOf(origin) === 'github'
        ? gh && ((now: Millis) => gh.readPullRequests(origin, now))
        : glab && ((now: Millis) => glab.readMergeRequests(origin, now))
    if (readRequests !== null) {
      try {
        const read = await readRequests(deps.now())
        let problem = read.error
        if (read.data !== null) {
          try {
            await deps.mergeRequestStore.save(path, read.data)
          } catch (error) {
            problem = problem ?? shortMessage(error)
          }
        }
        setNetwork(path, { mergeRequestsError: problem === null ? null : shortMessage(problem) })
      } catch (error) {
        setNetwork(path, { mergeRequestsError: shortMessage(error) })
      }
    }

    if (gh !== null) {
      try {
        const read = await gh.readIssues(origin, deps.now())
        if (read.kind === 'read') setIssues(path, read.data, read.error)
        // The issues of an earlier refresh stay: they are older, not wrong.
        else if (read.kind === 'failed') setNetwork(path, { issuesError: shortMessage(read.error) })
        // Not a GitHub repository the developer can push to: it has no issues to show.
        else setIssues(path, null, null)
      } catch (error) {
        setNetwork(path, { issuesError: shortMessage(error) })
      }
    }

    // A read of this project that started earlier may have used the old merge request data.
    await readAfterChange(path)
    setNetwork(path, { state: 'idle' })
    scheduleSave()
  }

  function networkOne(path: string): Promise<void> {
    const running = networkInflight.get(path)
    if (running) return running
    const task = doNetworkOne(path)
      .catch((error: unknown) => {
        setNetwork(path, { state: 'idle', fetchError: shortMessage(error) })
      })
      .finally(() => networkInflight.delete(path))
    networkInflight.set(path, task)
    return task
  }

  async function refreshNetwork(projectId?: string): Promise<void> {
    if (git === null) return
    if (projectId !== undefined) {
      requireProject(projectId)
      return networkOne(projectId)
    }
    const ids = [...entries.values()].filter((entry) => entry.data.origin !== null).map((entry) => entry.data.path)
    if (ids.length === 0) return
    fullFetches += 1
    try {
      await mapLimit(ids, NETWORK_CONCURRENCY, (id) => networkOne(id))
    } finally {
      fullFetches -= 1
      lastFullFetchAt = deps.now()
      requestEmit()
    }
  }

  /** When the next automatic fetch is due; null when it is off or no project has a remote. */
  function nextAutoFetchAt(): Millis | null {
    const minutes = settings?.autoFetchMinutes ?? DEFAULT_AUTO_FETCH_MINUTES
    if (minutes === 0 || ![...entries.values()].some((entry) => entry.data.origin !== null)) return null
    return lastFullFetchAt === null ? deps.now() : lastFullFetchAt + minutes * 60_000
  }

  /**
   * Fetches every project when that is due. The due time is compared with the clock, not counted by a
   * timer, so a computer that slept through several intervals fetches once when it wakes.
   */
  function checkAutoFetch(): void {
    // Before the first read of the perimeter the projects are those of the previous run.
    if (stopped || lastLocalFinishedAt === null || fullFetches > 0) return
    const dueAt = nextAutoFetchAt()
    if (dueAt === null || deps.now() < dueAt || !deps.isOnline()) return
    void refreshNetwork()
  }

  // ---------------------------------------------------------------------------
  // Branches kept as reference
  // ---------------------------------------------------------------------------

  /** Throws, with a sentence the interface can show, unless the branch is on `tip` and can be kept. */
  function requireKeepable(projectId: string, branch: string, tip: string): void {
    const found = entries.get(projectId)?.data.branches.find((candidate) => candidate.name === branch)
    if (found === undefined) throw new Error(`Unknown branch: ${branch}`)
    // The developer decided on the commit they saw.
    if (found.sha !== tip) throw new Error(`${branch} has moved since: look at it again before keeping it`)
    if (!canKeepAsReference(found)) {
      throw new Error(`${branch} cannot be kept as reference: it must be unmerged, without an open merge request`)
    }
  }

  async function keepAsReference(projectId: string, branch: string, tip: string, note: string): Promise<void> {
    requireProject(projectId)
    requireKeepable(projectId, branch, tip)
    const trimmed = note.trim()
    if (trimmed.length > MAX_REFERENCE_NOTE) {
      throw new Error(`The note can be at most ${MAX_REFERENCE_NOTE} characters long`)
    }
    await deps.referenceStore.set(projectId, branch, { tip, note: trimmed })
    await readAfterChange(projectId)
    // The snapshot of before may have been minutes old: what git says now can make the mark not hold.
    // After a failed read nothing new is known, and the project shows its own error.
    const entry = entries.get(projectId)
    if (entry !== undefined && entry.local.state !== 'failed') requireKeepable(projectId, branch, tip)
  }

  async function stopKeeping(projectId: string, branch: string): Promise<void> {
    requireProject(projectId)
    await deps.referenceStore.remove(projectId, branch)
    await readAfterChange(projectId)
  }

  // ---------------------------------------------------------------------------
  // Deleting branches
  // ---------------------------------------------------------------------------

  function requireGit(projectId: string): GitReaders {
    requireProject(projectId)
    if (git === null) throw new Error('git was not found')
    return git
  }

  function findBranch(projectId: string, name: string): ClassifiedProject['branches'][number] | undefined {
    return entries.get(projectId)?.data.branches.find((candidate) => candidate.name === name)
  }

  async function countLostCommits(projectId: string, branches: readonly BranchAtTip[]): Promise<LostCommits[]> {
    const reader = requireGit(projectId)
    const names = branches.map(({ branch }) => branch)
    return mapLimit(branches, LOCAL_CONCURRENCY, async ({ branch, tip }): Promise<LostCommits> => {
      const found = findBranch(projectId, branch)
      if (found === undefined || found.sha !== tip) return { branch, commits: null }
      // After a squash merge the commits exist nowhere else, but their work is in the target branch.
      if (!found.unmerged) return { branch, commits: 0 }
      return { branch, commits: await reader.countLostCommits(projectId, tip, names).catch(() => null) }
    })
  }

  /** Why the branch was not deleted, or null. That it is still on `tip` is checked by git, just before. */
  async function deleteOne(reader: GitReaders, projectId: string, { branch, tip }: BranchAtTip): Promise<string | null> {
    const found = findBranch(projectId, branch)
    if (found === undefined) return 'the branch is not in this project'
    if (!canDelete(found)) return 'long-lived branches are never deleted'
    try {
      return await reader.deleteBranch(projectId, branch, tip)
    } catch (error) {
      return shortMessage(error)
    }
  }

  async function deleteBranches(projectId: string, branches: readonly BranchAtTip[]): Promise<BranchDeletion[]> {
    const reader = requireGit(projectId)
    // The long-lived names may have changed since the project was read.
    await readAfterChange(projectId)
    const deletions: BranchDeletion[] = []
    // One by one: two deletions at once would compete for the lock of the packed refs.
    for (const target of branches) {
      deletions.push({ ...target, refusal: await deleteOne(reader, projectId, target) })
    }
    await readAfterChange(projectId)
    return deletions
  }

  // ---------------------------------------------------------------------------
  // Deleting worktrees
  // ---------------------------------------------------------------------------

  /** The projects of the worktrees, each once. Throws for an unknown one. */
  function projectsOf(worktrees: readonly WorktreeRef[]): string[] {
    const ids = [...new Set(worktrees.map(({ projectId }) => projectId))]
    ids.forEach(requireProject)
    return ids
  }

  function findWorktree({ projectId, path }: WorktreeRef): Worktree | undefined {
    return entries.get(projectId)?.data.worktrees.find((candidate) => candidate.path === path)
  }

  /** A checkout of any project inside the worktree, which would be deleted with it; those of `gone` do not count. */
  function checkoutInside(path: string, gone: ReadonlySet<string>): string | null {
    const inside = allCheckouts().find(
      (checkout) => !checkout.missing && checkout.path !== path && !gone.has(checkout.path) && isUnder(checkout.path, path)
    )
    return inside?.path ?? null
  }

  /** Why the cockpit does not let the worktree go, or null. What git refuses is not known here. */
  function worktreeRefusal(worktree: Worktree, sessionsRead: boolean, gone: ReadonlySet<string>): string | null {
    const protection = worktreeProtection(worktree, rawSessions)
    if (protection !== null) return protection
    // A session that started since the last read would not be seen.
    if (!sessionsRead) return 'the open sessions could not be read'
    const inside = checkoutInside(worktree.path, gone)
    return inside === null ? null : `another checkout is inside it: ${inside}`
  }

  async function inspectWorktrees(worktrees: readonly WorktreeRef[]): Promise<WorktreeInspection[]> {
    if (git === null) throw new Error('git was not found')
    const reader = git
    await mapLimit(projectsOf(worktrees), LOCAL_CONCURRENCY, readAfterChange)
    const sessionsRead = await readSessionsNow()
    const selected = new Set(worktrees.map(({ path }) => path))

    const inspected = await mapLimit(worktrees, LOCAL_CONCURRENCY, async ({ projectId, path }) => {
      const none = { names: [], total: 0 }
      const inspection: WorktreeInspection = {
        projectId,
        path,
        refusal: null,
        verdict: null,
        state: '',
        modified: 0,
        untracked: 0,
        ops: [],
        ignoredFiles: none,
        ignoredFolders: none,
        lostCommits: null,
        branch: null,
        lostCommitsWithBranches: null
      }
      const worktree = findWorktree({ projectId, path })
      if (worktree === undefined) {
        return { head: null, inspection: { ...inspection, refusal: 'it is no longer a worktree of this project' } }
      }
      const { verdict } = worktree
      const read = await reader
        .readWorktreeState(projectId, path)
        .catch((error: unknown) => ({ ok: false as const, refusal: shortMessage(error) }))
      const refusal = worktreeRefusal(worktree, sessionsRead, selected) ?? (read.ok ? null : read.refusal)
      if (refusal !== null || !read.ok) return { head: null, inspection: { ...inspection, verdict, refusal } }
      const { head, modified, untracked, ops, ignoredFiles, ignoredFolders, state } = read
      const found = worktree.branch === null ? undefined : findBranch(projectId, worktree.branch)
      const branch = found !== undefined && canDelete(found) ? { branch: found.name, tip: found.sha } : null
      return {
        head,
        inspection: { ...inspection, verdict, state, modified, untracked, ops, ignoredFiles, ignoredFolders, branch }
      }
    })

    // Counted once it is known which ones can go: what the others hold is not lost.
    return mapLimit(inspected, LOCAL_CONCURRENCY, async ({ head, inspection }): Promise<WorktreeInspection> => {
      if (inspection.refusal !== null) return inspection
      const { projectId, path, branch } = inspection
      const going = inspected.map((other) => other.inspection).filter((o) => o.projectId === projectId && o.refusal === null)
      const paths = going.map((other) => other.path)
      const branches = going.flatMap((other) => (other.branch === null ? [] : [other.branch.branch]))
      const count = (tip: string, gone: string[]): Promise<number | null> =>
        reader.countCommitsLostWith(projectId, tip, { worktrees: paths, branches: gone }).catch(() => null)

      const onBranch = findWorktree({ projectId, path })?.branch ?? null
      const found = onBranch === null ? undefined : findBranch(projectId, onBranch)
      if (found !== undefined) {
        // The branch holds its commits. After a squash merge they exist nowhere else, but their work is merged.
        const lost = branch === null || !found.unmerged ? 0 : await count(found.sha, branches)
        return { ...inspection, lostCommits: 0, lostCommitsWithBranches: lost }
      }
      if (head === null) return { ...inspection, lostCommits: 0, lostCommitsWithBranches: 0 }
      const [lostCommits, lostCommitsWithBranches] = await Promise.all([count(head, []), count(head, branches)])
      return { ...inspection, lostCommits, lostCommitsWithBranches }
    })
  }

  async function deleteOneWorktree(
    reader: GitReaders,
    target: WorktreeTarget,
    gone: ReadonlySet<string>
  ): Promise<WorktreeDeletion> {
    const { projectId, path, state, branch } = target
    const refused = (refusal: string): WorktreeDeletion => ({ projectId, path, refusal, head: null, branch: null })
    const worktree = findWorktree(target)
    if (worktree === undefined) return refused('it is no longer a worktree of this project')
    // Read for each one: the removal before it may have taken long enough for a session to start.
    const refusal = worktreeRefusal(worktree, await readSessionsNow(), gone)
    if (refusal !== null) return refused(refusal)
    let head: string | null
    try {
      const removed = await reader.removeWorktree(projectId, path, state)
      if (removed.refusal !== null) return refused(removed.refusal)
      head = removed.head
    } catch (error) {
      return refused(shortMessage(error))
    }
    if (branch === null) return { projectId, path, refusal: null, head, branch: null }
    const branchRefusal =
      branch.branch === worktree.branch
        ? await deleteOne(reader, projectId, branch)
        : 'it is not the branch the worktree was on'
    return { projectId, path, refusal: null, head, branch: { ...branch, refusal: branchRefusal } }
  }

  async function deleteWorktrees(targets: readonly WorktreeTarget[]): Promise<WorktreeDeletion[]> {
    if (git === null) throw new Error('git was not found')
    const projects = projectsOf(targets)
    await mapLimit(projects, LOCAL_CONCURRENCY, readAfterChange)
    const deletions = new Map<WorktreeTarget, WorktreeDeletion>()
    const gone = new Set<string>()
    // One by one, and one inside another before the one around it.
    for (const target of [...targets].sort((a, b) => b.path.length - a.path.length)) {
      const deletion = await deleteOneWorktree(git, target, gone)
      if (deletion.refusal === null) gone.add(target.path)
      deletions.set(target, deletion)
    }
    await mapLimit(projects, LOCAL_CONCURRENCY, readAfterChange)
    return targets.map((target) => deletions.get(target) as WorktreeDeletion)
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  /** True unless a complete read of the sessions did not find it. */
  function mayBeOpen(sessionId: string): boolean {
    const { readAt, storeFound, warnings } = sessionsInfo
    const complete = readAt !== null && storeFound && warnings.length === 0
    return !complete || rawSessions.some((session) => session.id === sessionId)
  }

  /** Resolves with false when the sessions could not be read. A read that is running is not doubled. */
  function readSessions(): Promise<boolean> {
    if (stopped) return Promise.resolve(false)
    sessionsInflight ??= doReadSessions().finally(() => {
      sessionsInflight = null
    })
    return sessionsInflight
  }

  /** As `readSessions`, but what it gives was all read after the call. */
  async function readSessionsNow(): Promise<boolean> {
    await sessionsInflight
    return readSessions()
  }

  async function doReadSessions(): Promise<boolean> {
    try {
      const read = await deps.sessionReader.read()
      if (stopped) return false
      const { sessions, readAt, storeFound, warnings, cloud } = read
      sessionsInfo = { readAt, storeFound, warnings, cloud }
      rawSessions = sessions
      const snoozesChanged = dropEndedSnoozes(read)
      const signature = JSON.stringify([sessions, storeFound, warnings, cloud])
      if (signature !== sessionsSignature || snoozesChanged) {
        sessionsSignature = signature
        requestEmit()
      }
      return true
    } catch {
      // Keep the sessions of the previous read.
      return false
    }
  }

  // ---------------------------------------------------------------------------
  // Snoozed sessions
  // ---------------------------------------------------------------------------

  function heldSnooze(session: OpenSession, now: Millis): Snooze | null {
    const snooze = snoozes.get(session.id)
    return snooze !== undefined && snoozeHolds(snooze, session, now) ? snooze : null
  }

  /**
   * Drops the snoozes that no longer hold, and those of sessions that are no longer open. A read that
   * may have missed some sessions does not say which ones are closed. True when any was dropped.
   */
  function dropEndedSnoozes(read: SessionsRead): boolean {
    const now = deps.now()
    const complete = read.storeFound && read.warnings.length === 0
    const cloudComplete = read.cloud.state === 'read' && !read.cloud.partial
    const open = new Map(read.sessions.map((session) => [session.id, session]))
    const ended = [...snoozes.keys()].filter((id) => {
      const session = open.get(id)
      if (session === undefined) return complete && (cloudComplete || !isCloudSessionId(id))
      return heldSnooze(session, now) === null
    })
    if (ended.length === 0) return false
    for (const id of ended) snoozes.delete(id)
    // One that stays in the file is found ended again at the next launch.
    void deps.snoozeStore.remove(ended).catch(() => undefined)
    return true
  }

  async function snoozeSession(sessionId: string, choice: SnoozeChoice): Promise<void> {
    const session = rawSessions.find((candidate) => candidate.id === sessionId)
    if (session === undefined) throw new Error('This session is no longer open')
    if (!canSnooze(session)) throw new Error('A running session cannot be snoozed')
    const at = deps.now()
    const snooze: Snooze = { at, until: snoozeEnd(choice, at) }
    await deps.snoozeStore.set(sessionId, snooze)
    snoozes.set(sessionId, snooze)
    requestEmit()
  }

  async function unsnoozeSession(sessionId: string): Promise<void> {
    await deps.snoozeStore.remove([sessionId])
    if (snoozes.delete(sessionId)) requestEmit()
  }

  // ---------------------------------------------------------------------------
  // Digests
  // ---------------------------------------------------------------------------

  /** One read at a time. When the knowledge folder changes during a read, the new one is read after it. */
  async function readDigests(): Promise<void> {
    if (digestsBusy || stopped || git === null || settings === null) return
    digestsBusy = true
    try {
      let root: string
      do {
        root = settings.knowledgeFolder
        await readDigestsOf(root)
      } while (!stopped && settings.knowledgeFolder !== root)
    } finally {
      digestsBusy = false
    }
  }

  async function readDigestsOf(root: string): Promise<void> {
    try {
      const read = await deps.digestReader.read(root)
      // The digests of a folder that is no longer the knowledge folder are not shown.
      if (stopped || settings?.knowledgeFolder !== root) return
      rawDigests = read.digests
      digestsInfo = { readAt: read.readAt, root, folderFound: read.folderFound, warnings: read.warnings }
      const signature = JSON.stringify([root, read.digests, read.folderFound, read.warnings])
      if (signature !== digestsSignature) {
        digestsSignature = signature
        requestEmit()
      }
      void computeAges()
    } catch {
      // Keep the digests of the previous read.
    }
  }

  /** One count per digest whose project, commit, ref or read of the project changed; never more than one pass at a time. */
  function computeAges(): Promise<void> {
    if (stopped || git === null) return Promise.resolve()
    if (agesRunning !== null) {
      agesAgain = true
      return agesRunning
    }
    // `agesRunning` is cleared in the same synchronous step that decides no pass is left, so a call
    // can never land between the last pass and the clearing and be dropped.
    const task = (async () => {
      try {
        do {
          agesAgain = false
          await countPendingAges(git)
        } while (agesAgain && !stopped)
      } finally {
        agesRunning = null
      }
    })().catch(() => undefined)
    agesRunning = task
    return task
  }

  async function countPendingAges(reader: GitReaders): Promise<void> {
    const checkouts = allCheckouts()
    const wanted = new Map<string, AgePlan>()
    for (const digest of rawDigests) {
      const plan = planAge(digest, placeDigest(digest.projectPath, checkouts))
      if (plan !== null) wanted.set(digest.path, plan)
    }
    for (const path of [...ageCache.keys()]) if (!wanted.has(path)) ageCache.delete(path)

    const pending = rawDigests.filter((digest) => {
      const plan = wanted.get(digest.path)
      return plan !== undefined && ageCache.get(digest.path)?.key !== plan.key
    })
    let changed = false
    await mapLimit(pending, LOCAL_CONCURRENCY, async (digest) => {
      const plan = wanted.get(digest.path)
      if (plan === undefined) return
      let count: number | null
      try {
        count = await reader.countCommits(plan.project.path, plan.commit, plan.gitRef)
      } catch {
        count = null
      }
      if (stopped) return
      const age: DigestAge | null = count === null ? null : { ref: plan.shown, commitsSince: count }
      const previous = ageCache.get(digest.path)
      ageCache.set(digest.path, { identity: plan.identity, key: plan.key, age })
      const before = previous?.identity === plan.identity ? previous.age : null
      if (before?.ref !== age?.ref || before?.commitsSince !== age?.commitsSince) changed = true
    })
    if (changed) requestEmit()
  }

  // ---------------------------------------------------------------------------
  // Graph
  // ---------------------------------------------------------------------------

  function getGraph(projectId: string, withKept = false): Promise<ProjectGraph> {
    const entry = entries.get(projectId)
    if (git === null || !entry) return Promise.reject(new Error(`Unknown project: ${projectId}`))
    const cached = graphCache.get(projectId)
    if (cached && cached.readAt === entry.data.readAt && cached.withKept === withKept) return cached.promise
    const promise = git.readGraph(entry.data, deps.now(), withKept)
    graphCache.set(projectId, { readAt: entry.data.readAt, withKept, promise })
    promise.catch(() => {
      if (graphCache.get(projectId)?.promise === promise) graphCache.delete(projectId)
    })
    return promise
  }

  // ---------------------------------------------------------------------------
  // Life cycle
  // ---------------------------------------------------------------------------

  /** Loads the settings and the saved projects, and emits the first snapshot. */
  async function launch(): Promise<void> {
    await loadSettings()
    if (git === null) {
      emitNow()
      return
    }

    snoozes = await deps.snoozeStore.load()
    let saved: Project[] | null
    try {
      saved = await deps.snapshotStore.load()
    } catch {
      saved = null
    }
    if (stopped) return
    for (const project of saved ?? []) {
      entries.set(project.path, {
        data: classifiedOf(project),
        issues: savedIssues(project),
        local: { state: 'idle', error: null },
        // A copy saved before a field existed lacks it: it starts from the idle value.
        network: { ...idleNetwork(), ...project.network, state: 'idle' }
      })
    }
    for (const { network } of entries.values()) {
      if (network.fetchedAt !== null) lastFullFetchAt = Math.max(lastFullFetchAt ?? 0, network.fetchedAt)
    }
    fromDisk = entries.size > 0
    emitNow()
  }

  async function start(): Promise<void> {
    if (launched !== null) return
    launched = launch()
    await launched
    if (stopped || git === null) return

    await readSessions()
    if (stopped) return
    sessionTimer = timers.setInterval(() => void readSessions(), SESSION_INTERVAL_MS)
    digestTimer = timers.setInterval(() => void readDigests(), DIGEST_INTERVAL_MS)
    localTimer = timers.setInterval(() => void refreshLocalAll(), LOCAL_INTERVAL_MS)
    autoFetchTimer = timers.setInterval(checkAutoFetch, AUTO_FETCH_CHECK_MS)
    await refreshLocalAll()
    checkAutoFetch()
  }

  async function stop(): Promise<void> {
    stopped = true
    if (sessionTimer !== null) timers.clearInterval(sessionTimer)
    if (localTimer !== null) timers.clearInterval(localTimer)
    if (digestTimer !== null) timers.clearInterval(digestTimer)
    if (autoFetchTimer !== null) timers.clearInterval(autoFetchTimer)
    if (emitTimer !== null) timers.clearTimeout(emitTimer)
    if (saveTimer !== null) timers.clearTimeout(saveTimer)
    sessionTimer = localTimer = digestTimer = autoFetchTimer = emitTimer = saveTimer = null
    if (saveDirty) await writeSaved()
    else await saveChain
  }

  function onWindowFocus(): void {
    if (stopped || launched === null || git === null) return
    void readSessions()
    void readDigests()
    if (lastLocalFinishedAt !== null && deps.now() - lastLocalFinishedAt > FOCUS_STALE_MS) {
      void refreshLocalAll()
    }
  }

  return {
    start,
    stop,
    getSnapshot: buildSnapshot,
    refreshLocal,
    applySettings,
    refreshNetwork,
    getGraph,
    keepAsReference,
    stopKeeping,
    countLostCommits,
    deleteBranches,
    inspectWorktrees,
    deleteWorktrees,
    snoozeSession,
    unsnoozeSession,
    onWindowFocus
  }
}
