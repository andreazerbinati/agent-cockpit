import { vi, type Mock } from 'vitest'
import type { CockpitApi } from '@shared/ipc'
import type { ProjectGraph, Snapshot } from '@shared/model'
import type { SettingsView } from '@shared/settings'
import type { SkillsRead } from '@shared/skills'
import { makeInspection, makeSettings } from '../mock/factories'

type Spied = { [K in keyof CockpitApi]: Mock<CockpitApi[K]> }

export interface FakeApi {
  api: Spied
  /** Pushes a snapshot to every subscriber, as the main process does. */
  push(snapshot: Snapshot): void
  subscribers(): number
}

/** A `CockpitApi` made of spies, over one snapshot that tests can replace with `push`. */
export function createFakeApi(
  initial: Snapshot,
  graph?: ProjectGraph,
  skills?: SkillsRead,
  settings: SettingsView = makeSettings(initial)
): FakeApi {
  const listeners = new Set<(snapshot: Snapshot) => void>()
  const api: Spied = {
    getSnapshot: vi.fn(() => Promise.resolve(initial)),
    onSnapshot: vi.fn((listener: (snapshot: Snapshot) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }),
    refreshLocal: vi.fn(() => Promise.resolve()),
    refreshNetwork: vi.fn(() => Promise.resolve()),
    getGraph: vi.fn<CockpitApi['getGraph']>((projectId) =>
      Promise.resolve(
        graph ?? { projectId, commits: [], tips: [], longLived: [], truncated: false, readAt: 0 }
      )
    ),
    getSkills: vi.fn(() => Promise.resolve(skills ?? { skills: [], readAt: 0, warnings: [] })),
    checkSkillUpdates: vi.fn<CockpitApi['checkSkillUpdates']>(() => Promise.resolve({ updates: [], checkedAt: 0 })),
    updateSkills: vi.fn<CockpitApi['updateSkills']>((skills) =>
      Promise.resolve(skills.map(({ folder, overwrite }) => ({ folder, refusal: null, copyInTrash: overwrite })))
    ),
    deleteSkills: vi.fn<CockpitApi['deleteSkills']>((targets) =>
      Promise.resolve(targets.map(({ folder }) => ({ folder, refusal: null })))
    ),
    openSession: vi.fn(() => Promise.resolve()),
    snoozeSession: vi.fn(() => Promise.resolve()),
    unsnoozeSession: vi.fn(() => Promise.resolve()),
    openPath: vi.fn(() => Promise.resolve()),
    openMergeRequest: vi.fn(() => Promise.resolve()),
    openIssue: vi.fn(() => Promise.resolve()),
    discussCommit: vi.fn(() => Promise.resolve()),
    openDigest: vi.fn(() => Promise.resolve()),
    openDigestArtifact: vi.fn(() => Promise.resolve()),
    keepAsReference: vi.fn(() => Promise.resolve()),
    stopKeeping: vi.fn(() => Promise.resolve()),
    countLostCommits: vi.fn<CockpitApi['countLostCommits']>((_projectId, branches) =>
      Promise.resolve(branches.map(({ branch }) => ({ branch, commits: 0 })))
    ),
    deleteBranches: vi.fn<CockpitApi['deleteBranches']>((_projectId, branches) =>
      Promise.resolve(branches.map((target) => ({ ...target, refusal: null })))
    ),
    inspectWorktrees: vi.fn<CockpitApi['inspectWorktrees']>((refs) =>
      Promise.resolve(refs.map((ref) => makeInspection(ref)))
    ),
    deleteWorktrees: vi.fn<CockpitApi['deleteWorktrees']>((targets) =>
      Promise.resolve(
        targets.map(({ projectId, path, branch }) => ({
          projectId,
          path,
          refusal: null,
          head: null,
          branch: branch && { ...branch, refusal: null }
        }))
      )
    ),
    getSettings: vi.fn(() => Promise.resolve(settings)),
    addScanFolders: vi.fn(() => Promise.resolve(settings)),
    removeScanFolder: vi.fn(() => Promise.resolve(settings)),
    setScanOptions: vi.fn(() => Promise.resolve(settings)),
    chooseKnowledgeFolder: vi.fn(() => Promise.resolve(settings)),
    showSettingsFile: vi.fn(() => Promise.resolve()),
    setBranchRules: vi.fn(() => Promise.resolve(settings)),
    setAutoFetchMinutes: vi.fn(() => Promise.resolve(settings)),
    setApplications: vi.fn(() => Promise.resolve(settings))
  }
  return {
    api,
    push: (snapshot) => {
      for (const listener of listeners) listener(snapshot)
    },
    subscribers: () => listeners.size
  }
}
