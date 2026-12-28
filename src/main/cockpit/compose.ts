import { classifyProject } from '../scan/classify'
import {
  countCommitsBetween,
  countLostCommits,
  createGit,
  deleteBranchAt,
  discoverPerimeter,
  readProjectFacts,
  readProjectGraph
} from '../scan/git'
import {
  createGh,
  createGlab,
  createMergeRequestStore,
  readIssues,
  readMergeRequests,
  readPullRequests
} from '../scan/network'
import { createDigestReader } from '../digests'
import { createReferenceStore } from '../references'
import { createSessionReader } from '../sessions'
import { createSnoozeStore } from '../snoozes'
import type { Snapshot } from '@shared/model'
import {
  createCockpit,
  systemTimers,
  type Cockpit,
  type GhReader,
  type GitReaders,
  type GlabReader,
  type PerimeterSettings
} from './cockpit'
import { createSnapshotStore } from './snapshot-store'
import { join } from 'node:path'

export interface DefaultCockpitOptions {
  /** Absolute paths found by `findTool`; null when the tool is not installed. */
  gitPath: string | null
  glabPath: string | null
  ghPath: string | null
  /** The settings of the perimeter, read from the settings file at each call. Never rejects. */
  settings: { load(): Promise<PerimeterSettings> }
  /** Where `merge-requests/`, `references.json`, `snoozes.json` and `snapshot.json` live. */
  storeDirectory: string
  /** False only when the computer has no connection. */
  isOnline(): boolean
  emit(snapshot: Snapshot): void
}

/** The service wired to the real readers, the real clock and the real timers. */
export function createDefaultCockpit(options: DefaultCockpitOptions): Cockpit {
  let git: GitReaders | null = null
  if (options.gitPath !== null) {
    const runner = createGit(options.gitPath)
    git = {
      path: options.gitPath,
      discover: (folders, scanOptions) => discoverPerimeter(folders, scanOptions),
      readFacts: (path, mergeRequests, now, longLived) => readProjectFacts(runner, path, mergeRequests, now, longLived),
      readGraph: (project, now, withKept) => readProjectGraph(runner, project, now, { withKept }),
      fetchPrune: (path) => runner.fetchPrune(path),
      deleteBranch: (path, branch, tip) => deleteBranchAt(runner, path, branch, tip),
      countCommits: (path, from, to) => countCommitsBetween(runner, path, from, to),
      countLostCommits: (path, tip, deleted) => countLostCommits(runner, path, tip, deleted)
    }
  }

  let glab: GlabReader | null = null
  if (options.glabPath !== null) {
    const runner = createGlab(options.glabPath)
    glab = {
      path: options.glabPath,
      readMergeRequests: (originUrl, now) => readMergeRequests(runner, originUrl, now)
    }
  }

  let gh: GhReader | null = null
  if (options.ghPath !== null) {
    const runner = createGh(options.ghPath)
    gh = {
      path: options.ghPath,
      readPullRequests: (originUrl, now) => readPullRequests(runner, originUrl, now),
      readIssues: (originUrl, now) => readIssues(runner, originUrl, now)
    }
  }

  return createCockpit({
    settings: options.settings,
    git,
    glab,
    gh,
    classify: (facts, now, thresholds, marks) => classifyProject(facts, now, thresholds, marks),
    sessionReader: createSessionReader(),
    digestReader: createDigestReader(),
    mergeRequestStore: createMergeRequestStore(join(options.storeDirectory, 'merge-requests')),
    referenceStore: createReferenceStore(join(options.storeDirectory, 'references.json')),
    snoozeStore: createSnoozeStore(join(options.storeDirectory, 'snoozes.json')),
    snapshotStore: createSnapshotStore(join(options.storeDirectory, 'snapshot.json')),
    now: () => Date.now(),
    timers: systemTimers,
    isOnline: options.isOnline,
    emit: options.emit
  })
}
