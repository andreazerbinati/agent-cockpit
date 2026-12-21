import { DISCUSSION_REJECTION_TEXT, discussionPrompt, resolveDiscussion } from '@shared/discussion'
import type { CockpitApi, OpenTarget } from '@shared/ipc'
import type { Millis, Project, ProjectGraph, Snapshot } from '@shared/model'
import type { SkillsRead } from '@shared/skills'
import { createMockSnapshot } from './data'
import { MOCK_ACTION_EVENT } from './events'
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
    options.scenario === 'empty' ? { ...fresh, projects: [], sessions: [], digests: [] } : fresh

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

  if (options.initialReadMs !== null) {
    // The first read ends, then the project that was still being read and the one being fetched settle.
    setTimeout(() => {
      push({ ...finished, reading: false, fromDisk: false })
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
    },
    async getGraph(projectId): Promise<ProjectGraph> {
      await sleep(step)
      const project = current.projects.find((p) => p.id === projectId)
      if (!project) throw new Error(`Unknown project ${projectId}`)
      if (project.local.state === 'failed') throw new Error('git log failed: fatal: bad object HEAD')
      return createMockGraph(project, clock())
    },
    async getSkills(): Promise<SkillsRead> {
      await sleep(step)
      return createMockSkills(clock())
    },
    async openSession(sessionId) {
      announce(`Would open session ${sessionId} in the Claude app`)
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
    async discussCommit(projectId, hash, action) {
      const project = current.projects.find((p) => p.id === projectId)
      if (!project) throw new Error(`Unknown project ${projectId}`)
      const resolution = resolveDiscussion(project, createMockGraph(project, clock()), hash)
      if (!resolution.ok) throw new Error(DISCUSSION_REJECTION_TEXT[resolution.rejection])
      const { target } = resolution
      const about = target.branch ?? 'the detached HEAD'
      if (action === 'copy') {
        announce(`Would copy a prompt of ${discussionPrompt(project, target).length} characters about ${about}`)
      } else {
        announce(`Would open a new Claude Code session in ${target.folder} about ${about}`)
      }
    }
  }
}
