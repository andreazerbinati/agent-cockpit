import { canDelete } from '@shared/deletion'
import { DISCUSSION_REJECTION_TEXT, discussionPrompt, resolveDiscussion } from '@shared/discussion'
import type { CockpitApi, OpenTarget } from '@shared/ipc'
import type { Branch, ClassVerdict, Millis, Project, ProjectGraph, Snapshot, Snooze } from '@shared/model'
import { canKeepAsReference, MAX_REFERENCE_NOTE } from '@shared/references'
import {
  isValidAppName,
  isValidAutoFetchMinutes,
  isValidBranchName,
  isValidBranchPrefix,
  isValidDays,
  isValidExcludeName,
  isValidScanDepth,
  MAX_LONG_LIVED,
  MAX_SCAN_EXCLUDE,
  type SettingsView
} from '@shared/settings'
import { canDeleteSkill, deletableSkills } from '@shared/skill-deletion'
import type { SkillUpdate } from '@shared/skill-updates'
import type { SkillsRead } from '@shared/skills'
import { canSnooze, snoozeEnd } from '@shared/snooze'
import { worktreeProtection, type WorktreeInspection, type WorktreeRef } from '@shared/worktree-deletion'
import { createMockSnapshot } from './data'
import { MOCK_ACTION_EVENT } from './events'
import { HOME, isActive, isInside, makeInspection, makeSettings, verdict } from './factories'
import { createMockGraph } from './graph'
import { createMockSkills } from './skills'

export type MockScenario = 'default' | 'empty'

export interface MockOptions {
  /** Clock; defaults to `Date.now`. */
  now?: () => Millis
  /** Pause of one simulated step in milliseconds; 0 runs steps on the next tick. */
  stepMs?: number
  /** How long the first read takes; null starts with the finished read. */
  initialReadMs?: number | null
  scenario?: MockScenario
}

/** Folders the mock "chooses" in place of the system dialog, in this order, then numbered ones. */
const INVENTED_FOLDERS = [`${HOME}/work`, `${HOME}/oss`, `${HOME}/clients`]
const INVENTED_KNOWLEDGE = `${HOME}/Documents/knowledge`

function announce(message: string): void {
  console.info(`[cockpit mock] ${message}`)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(MOCK_ACTION_EVENT, { detail: message }))
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A `CockpitApi` over an invented, in-memory snapshot. Refreshes push snapshots as they progress. */
export function createMockApi(options: MockOptions = {}): CockpitApi {
  const clock = options.now ?? Date.now
  const step = options.stepMs ?? 450
  const listeners = new Set<(snapshot: Snapshot) => void>()

  const fresh = createMockSnapshot(clock())
  const finished: Snapshot =
    options.scenario === 'empty'
      ? {
          ...fresh,
          projects: [],
          sessions: [],
          digests: [],
          perimeter: { ...fresh.perimeter, folders: [], fromSettings: true }
        }
      : fresh

  const loading: Snapshot = {
    ...finished,
    generatedAt: clock() - 20 * 3_600_000,
    reading: true,
    fromDisk: true,
    projects: finished.projects.map((p) => ({ ...p, readAt: p.readAt - 20 * 3_600_000 }))
  }
  const withoutProjects: Snapshot = { ...loading, projects: [], sessions: [], digests: [] }

  let current: Snapshot =
    options.initialReadMs === null ? finished : options.scenario === 'empty' ? withoutProjects : loading

  let settings = makeSettings(finished)
  /** When every project was last fetched; the mock shows when the next fetch is due but never starts one. */
  let lastFullFetchAt: Millis = clock()
  let firstReadRunning = options.initialReadMs !== null
  /** The knowledge folder of the last read; it follows `settings` one step later. */
  let knowledgeRead = settings.knowledgeFolder

  function autoFetch(): Snapshot['autoFetch'] {
    const minutes = settings.autoFetchMinutes
    return { minutes, nextAt: minutes === 0 ? null : lastFullFetchAt + minutes * 60_000 }
  }

  /** `base` limited to the folders and the knowledge folder in effect. */
  function applySettings(base: Snapshot): Snapshot {
    const found = new Map(current.perimeter.folders.map((f) => [f.path, f.found]))
    const projects = base.projects.filter((p) => settings.folders.some((folder) => isInside(p.path, folder)))
    const ids = new Set(projects.map((p) => p.id))
    const digests = knowledgeRead === finished.digestsRead.root ? finished.digests : []
    return {
      ...base,
      projects,
      sessions: base.sessions.map((s) =>
        s.projectId === null || ids.has(s.projectId) ? s : { ...s, projectId: null, checkoutPath: null, work: null }
      ),
      digests: digests.map((d) =>
        d.projectId === null || ids.has(d.projectId) ? d : { ...d, projectId: null, age: null }
      ),
      digestsRead: { ...base.digestsRead, root: knowledgeRead },
      autoFetch: autoFetch(),
      perimeter: {
        folders: settings.folders.map((path) => ({
          path,
          found: found.get(path) ?? null,
          projectCount: projects.filter((p) => isInside(p.path, path)).length
        })),
        maxDepth: settings.maxDepth,
        fromSettings: settings.foldersFromFile
      }
    }
  }

  /** Saves a change, pushes it with what is not read yet, and pushes the finished read one step later. */
  function changeSettings(change: Partial<SettingsView>): SettingsView {
    settings = { ...settings, ...change }
    push({ ...applySettings(current), reading: true })
    setTimeout(() => {
      knowledgeRead = settings.knowledgeFolder
      const next = applySettings(current)
      push({
        ...next,
        reading: firstReadRunning,
        perimeter: { ...next.perimeter, folders: next.perimeter.folders.map((f) => ({ ...f, found: f.found ?? true })) }
      })
    }, step)
    return settings
  }

  function push(next: Snapshot): void {
    current = { ...next, generatedAt: clock() }
    for (const listener of listeners) listener(current)
  }

  function patchProjects(ids: string[], patch: (project: Project) => Project, rest: Partial<Snapshot> = {}): void {
    const set = new Set(ids)
    push({
      ...current,
      ...rest,
      projects: current.projects.map((p) => (set.has(p.id) ? patch(p) : p))
    })
  }

  /** The verdict each branch kept here had before, by project and branch. */
  const unmarked = new Map<string, ClassVerdict>()

  function findBranch(projectId: string, name: string): Branch {
    const project = current.projects.find((p) => p.id === projectId)
    if (!project) throw new Error(`Unknown project ${projectId}`)
    const branch = project.branches.find((b) => b.name === name)
    if (!branch) throw new Error(`Unknown branch ${name}`)
    return branch
  }

  function replaceBranch(projectId: string, next: Branch): void {
    patchProjects([projectId], (p) => {
      // The project is read again, so the lane graph is too.
      const project = {
        ...p,
        readAt: clock(),
        branches: p.branches.map((b) => (b.name === next.name ? next : b))
      }
      return { ...project, active: isActive(project, current.sessions) }
    })
  }

  /** What the main process would read; every worktree with a folder has a `.env` and its `node_modules`. */
  function inspectWorktree(ref: WorktreeRef): WorktreeInspection {
    const project = current.projects.find((p) => p.id === ref.projectId)
    if (!project) throw new Error(`Unknown project ${ref.projectId}`)
    const worktree = project.worktrees.find((w) => w.path === ref.path)
    if (!worktree) return makeInspection({ ...ref, refusal: 'it is no longer a worktree of this project' })
    const { modified = 0, untracked = 0, ops = [] } = worktree.tree ?? {}
    const branch = project.branches.find((b) => b.name === worktree.branch)
    const names = (...list: string[]) => (worktree.missing ? { names: [], total: 0 } : { names: list, total: list.length })
    return makeInspection({
      ...ref,
      refusal: worktreeProtection(worktree, current.sessions),
      verdict: worktree.verdict,
      state: JSON.stringify([worktree.sha, modified, untracked, ops]),
      modified,
      untracked,
      ops,
      ignoredFiles: names('.env'),
      ignoredFolders: names('node_modules'),
      lostCommits: branch ? 0 : (worktree.localOnlyCommits ?? 0),
      branch: branch && canDelete(branch) ? { branch: branch.name, tip: branch.sha } : null,
      lostCommitsWithBranches: branch ? (branch.unmerged ? branch.localOnlyCommits : 0) : (worktree.localOnlyCommits ?? 0)
    })
  }

  function setSnooze(sessionId: string, snooze: Snooze | null): void {
    const sessions = current.sessions.map((s) => (s.id === sessionId ? { ...s, snooze } : s))
    const projects = current.projects.map((p) => ({ ...p, active: isActive(p, sessions) }))
    push({ ...current, sessions, projects })
  }

  if (options.initialReadMs !== null) {
    // The first read ends, then the project that was still being read and the one being fetched settle.
    setTimeout(() => {
      firstReadRunning = false
      push({ ...applySettings(finished), reading: false, fromDisk: false })
      setTimeout(() => {
        const busy = current.projects.filter(
          (p) => p.local.state === 'reading' || p.network.state === 'refreshing'
        )
        patchProjects(
          busy.map((p) => p.id),
          (p) => ({
            ...p,
            local: { state: 'idle', error: null },
            readAt: clock(),
            network:
              p.network.state === 'refreshing'
                ? { ...p.network, state: 'idle', fetchedAt: clock() }
                : p.network,
            mergeRequestData:
              p.network.state === 'refreshing' ? { readAt: clock(), partial: false } : p.mergeRequestData
          })
        )
      }, 1800)
    }, options.initialReadMs ?? 2600)
  }

  async function readLocal(ids: string[], whole: boolean): Promise<void> {
    if (whole) push({ ...current, reading: true })
    for (const id of ids) {
      patchProjects([id], (p) => ({ ...p, local: { ...p.local, state: 'reading' } }))
      await sleep(step / 2)
      patchProjects([id], (p) => {
        const failed = p.local.error !== null
        return {
          ...p,
          local: failed ? { state: 'failed', error: p.local.error } : { state: 'idle', error: null },
          readAt: failed ? p.readAt : clock()
        }
      })
    }
    if (whole) {
      push({
        ...current,
        reading: false,
        fromDisk: false,
        sessionsRead: { ...current.sessionsRead, readAt: clock() }
      })
    }
  }

  async function readNetwork(ids: string[]): Promise<void> {
    const withRemote = ids.filter((id) => current.projects.find((p) => p.id === id)?.origin)
    patchProjects(withRemote, (p) => ({ ...p, network: { ...p.network, state: 'refreshing' } }))
    await sleep(step * 3)
    patchProjects(withRemote, (p) => {
      const offline = p.network.fetchError !== null && p.name === 'tern-mobile'
      return {
        ...p,
        network: offline
          ? { ...p.network, state: 'idle' }
          : { state: 'idle', fetchedAt: clock(), fetchError: null, mergeRequestsError: null, issuesError: null },
        mergeRequestData: offline ? p.mergeRequestData : { readAt: clock(), partial: false },
        issues: offline || p.issues === null ? p.issues : { ...p.issues, readAt: clock() }
      }
    })
  }

  const deletedFolders = new Set<string>()
  const updatedSkills = new Set<string>()
  function readSkills(): SkillsRead {
    const read = createMockSkills(clock())
    return { ...read, skills: read.skills.filter((s) => !(canDeleteSkill(s) && deletedFolders.has(s.folder))) }
  }

  const idsOf = (projectId?: string): string[] =>
    projectId === undefined ? current.projects.map((p) => p.id) : [projectId]

  return {
    async getSnapshot() {
      await sleep(0)
      return current
    },
    onSnapshot(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async refreshLocal(projectId) {
      await readLocal(idsOf(projectId), projectId === undefined)
    },
    async refreshNetwork(projectId) {
      await readNetwork(idsOf(projectId))
      if (projectId === undefined) {
        lastFullFetchAt = clock()
        push({ ...current, autoFetch: autoFetch() })
      }
    },
    async getGraph(projectId, withKept): Promise<ProjectGraph> {
      await sleep(step)
      const project = current.projects.find((p) => p.id === projectId)
      if (!project) throw new Error(`Unknown project ${projectId}`)
      if (project.local.state === 'failed') throw new Error('git log failed: fatal: bad object HEAD')
      return createMockGraph(project, clock(), withKept)
    },
    async getSkills(): Promise<SkillsRead> {
      await sleep(step)
      return readSkills()
    },
    async checkSkillUpdates() {
      const checkedAt = clock()
      await sleep(step * 3)
      const installed = readSkills().skills.filter((s) => s.installedFrom !== null)
      const updates = [...new Set(installed.map((s) => s.folder))].map((folder): SkillUpdate => {
        const behind = folder.endsWith('/test-first') && !updatedSkills.has(folder)
        return { folder, state: behind ? 'available' : 'current', reason: null, changedLocally: behind, asOf: checkedAt }
      })
      return { updates, checkedAt }
    },
    async updateSkills(targets) {
      await sleep(step * 3)
      for (const { folder } of targets) updatedSkills.add(folder)
      return targets.map(({ folder, overwrite }) => ({ folder, refusal: null, copyInTrash: overwrite }))
    },
    async deleteSkills(targets) {
      await sleep(step)
      const deletable = deletableSkills(readSkills().skills)
      return targets.map(({ folder }) => {
        if (!deletable.has(folder)) return { folder, refusal: 'it is no longer among the personal skills' }
        deletedFolders.add(folder)
        return { folder, refusal: null }
      })
    },
    async openSession(sessionId) {
      announce(`Would open session ${sessionId} in the Claude app`)
    },
    async snoozeSession(sessionId, choice) {
      const session = current.sessions.find((s) => s.id === sessionId)
      if (!session) throw new Error('This session is no longer open')
      if (!canSnooze(session)) throw new Error('A running session cannot be snoozed')
      setSnooze(sessionId, { at: clock(), until: snoozeEnd(choice, clock()) })
    },
    async unsnoozeSession(sessionId) {
      setSnooze(sessionId, null)
    },
    async openPath(path: string, target: OpenTarget) {
      announce(`Would open ${path} in the ${target}`)
    },
    async openMergeRequest(url) {
      announce(`Would open ${url} in the browser`)
    },
    async openIssue(url) {
      announce(`Would open ${url} in the browser`)
    },
    async openDigest(path, target) {
      announce(`Would open ${path} in the ${target === 'editor' ? 'editor' : 'Finder'}`)
    },
    async openDigestArtifact(path) {
      const digest = current.digests.find((d) => d.path === path)
      announce(`Would open the artifact ${digest?.artifactUrl ?? `of ${path}`} in the browser`)
    },
    async discussCommit(projectId, hash, action, withKept) {
      const project = current.projects.find((p) => p.id === projectId)
      if (!project) throw new Error(`Unknown project ${projectId}`)
      const resolution = resolveDiscussion(project, createMockGraph(project, clock(), withKept), hash)
      if (!resolution.ok) throw new Error(DISCUSSION_REJECTION_TEXT[resolution.rejection])
      const { target } = resolution
      const about = target.branch ?? 'the detached HEAD'
      if (action === 'copy') {
        announce(`Would copy a prompt of ${discussionPrompt(project, target).length} characters about ${about}`)
      } else {
        announce(`Would open a new Claude Code session in ${target.folder} about ${about}`)
      }
    },
    async keepAsReference(projectId, name, tip, note) {
      const branch = findBranch(projectId, name)
      if (branch.sha !== tip) throw new Error('The branch has moved since it was shown')
      if (!canKeepAsReference(branch)) throw new Error('This branch cannot be kept as reference')
      const text = note.trim()
      if (text.length > MAX_REFERENCE_NOTE) throw new Error('The note is too long')
      if (!branch.reference?.held) unmarked.set(`${projectId}\n${name}`, branch.verdict)
      replaceBranch(projectId, {
        ...branch,
        verdict: verdict('keep', 'kept-as-reference'),
        reference: { note: text, held: true }
      })
    },
    async stopKeeping(projectId, name) {
      const branch = findBranch(projectId, name)
      // A branch that starts the mock already kept was never pushed: see `data.ts`.
      const before =
        unmarked.get(`${projectId}\n${name}`) ??
        verdict('pending', 'never-pushed', { commits: branch.localOnlyCommits ?? 0 })
      replaceBranch(projectId, {
        ...branch,
        verdict: branch.reference?.held ? before : branch.verdict,
        reference: null
      })
    },
    async countLostCommits(projectId, branches) {
      await sleep(step)
      return branches.map(({ branch: name }) => {
        const branch = findBranch(projectId, name)
        // A worktree on the branch still holds its commits.
        const held = !branch.unmerged || branch.checkedOutInMain || branch.worktreePath !== null
        return { branch: name, commits: held ? 0 : branch.localOnlyCommits }
      })
    },
    async deleteBranches(projectId, branches) {
      await sleep(step)
      const deletions = branches.map((target) => {
        const branch = findBranch(projectId, target.branch)
        const checkout = branch.checkedOutInMain ? projectId : branch.worktreePath
        let refusal: string | null = null
        if (!canDelete(branch)) refusal = 'long-lived branches are never deleted'
        else if (checkout) refusal = `cannot delete branch '${branch.name}' used by worktree at '${checkout}'`
        return { ...target, refusal }
      })
      const gone = new Set(deletions.filter((d) => d.refusal === null).map((d) => d.branch))
      patchProjects([projectId], (p) => {
        const project = { ...p, readAt: clock(), branches: p.branches.filter((b) => !gone.has(b.name)) }
        return { ...project, active: isActive(project, current.sessions) }
      })
      return deletions
    },
    async inspectWorktrees(worktrees) {
      await sleep(step)
      return worktrees.map(inspectWorktree)
    },
    async deleteWorktrees(targets) {
      await sleep(step)
      return targets.map(({ projectId, path, state, branch }) => {
        const now = inspectWorktree({ projectId, path })
        const refusal =
          now.refusal ?? (now.state === state ? null : 'it has changed since: look at it again before deleting it')
        if (refusal !== null) return { projectId, path, refusal, head: null, branch: null }
        let head: string | null = null
        patchProjects([projectId], (p) => {
          head = p.worktrees.find((w) => w.path === path)?.sha ?? null
          const project = {
            ...p,
            readAt: clock(),
            worktrees: p.worktrees.filter((w) => w.path !== path),
            branches: p.branches
              .filter((b) => b.name !== branch?.branch)
              .map((b) => (b.worktreePath === path ? { ...b, worktreePath: null } : b))
          }
          return { ...project, active: isActive(project, current.sessions) }
        })
        return { projectId, path, refusal: null, head, branch: branch && { ...branch, refusal: null } }
      })
    },
    async getSettings() {
      await sleep(0)
      return settings
    },
    async addScanFolders() {
      let folder = INVENTED_FOLDERS.find((f) => !settings.folders.includes(f))
      for (let n = 2; folder === undefined; n++) {
        const numbered = `${HOME}/work-${n}`
        if (!settings.folders.includes(numbered)) folder = numbered
      }
      announce(`Would open the folder dialog; added ${folder}`)
      return changeSettings({ folders: [...settings.folders, folder], foldersFromFile: true })
    },
    async removeScanFolder(path) {
      if (!settings.folders.includes(path)) throw new Error('Not a scanned folder')
      return changeSettings({ folders: settings.folders.filter((f) => f !== path), foldersFromFile: true })
    },
    async setScanOptions({ maxDepth, exclude }) {
      if (!isValidScanDepth(maxDepth)) throw new Error('The depth is not valid')
      if (exclude.length > MAX_SCAN_EXCLUDE || !exclude.every(isValidExcludeName)) {
        throw new Error('The skipped names are not valid')
      }
      return changeSettings({ maxDepth, exclude: [...exclude] })
    },
    async chooseKnowledgeFolder() {
      const initial = finished.digestsRead.root
      const knowledgeFolder = settings.knowledgeFolder === initial ? INVENTED_KNOWLEDGE : initial
      announce(`Would open the folder dialog; chose ${knowledgeFolder}`)
      return changeSettings({ knowledgeFolder })
    },
    async showSettingsFile() {
      announce(`Would show ${settings.file} in the Finder`)
    },
    async setBranchRules({ longLivedNames, longLivedPrefixes, staleDays, recentDays }) {
      if (!isValidDays(staleDays) || !isValidDays(recentDays)) throw new Error('The days are not valid')
      if (longLivedNames.length > MAX_LONG_LIVED || !longLivedNames.every(isValidBranchName)) {
        throw new Error('The long-lived names are not valid')
      }
      if (longLivedPrefixes.length > MAX_LONG_LIVED || !longLivedPrefixes.every(isValidBranchPrefix)) {
        throw new Error('The long-lived prefixes are not valid')
      }
      return changeSettings({
        branches: {
          longLivedNames: [...longLivedNames],
          longLivedPrefixes: [...longLivedPrefixes],
          staleDays,
          recentDays
        }
      })
    },
    async setAutoFetchMinutes(minutes) {
      if (!isValidAutoFetchMinutes(minutes)) throw new Error('The minutes are not valid')
      return changeSettings({ autoFetchMinutes: minutes })
    },
    async setApplications({ editorApp, terminalApp }) {
      if (!isValidAppName(editorApp) || !isValidAppName(terminalApp)) throw new Error('The applications are not valid')
      // Nothing is read again, so no snapshot is pushed.
      settings = { ...settings, applications: { editorApp, terminalApp } }
      return settings
    }
  }
}
