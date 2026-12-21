import { classifyProject } from '../scan/classify'
import { countCommitsBetween, createGit, discoverProjects, readProjectFacts, readProjectGraph } from '../scan/git'
import { createGh, createGlab, createMergeRequestStore, readIssues, readMergeRequests } from '../scan/network'
import { createDigestReader } from '../digests'
import { createSessionReader } from '../sessions'
import type { Snapshot } from '@shared/model'
import { createCockpit, systemTimers, type Cockpit, type GhReader, type GitReaders, type GlabReader } from './cockpit'
import { createSnapshotStore } from './snapshot-store'
import { join } from 'node:path'

export interface DefaultCockpitOptions {
  /** Absolute paths found by `findTool`; null when the tool is not installed. */
  gitPath: string | null
  glabPath: string | null
  ghPath: string | null
  /** Perimeter root, already expanded. */
  root: string
  maxDepth: number
  /** Absolute path of the knowledge folder. */
  digestRoot: string
  /** Where `merge-requests/` and `snapshot.json` live. */
  storeDirectory: string
  emit(snapshot: Snapshot): void
}

/** The service wired to the real readers, the real clock and the real timers. */
export function createDefaultCockpit(options: DefaultCockpitOptions): Cockpit {
  let git: GitReaders | null = null
  if (options.gitPath !== null) {
    const runner = createGit(options.gitPath)
    git = {
      path: options.gitPath,
      discover: (root, { maxDepth }) => discoverProjects(root, { maxDepth }),
      readFacts: (path, mergeRequests, now) => readProjectFacts(runner, path, mergeRequests, now),
      readGraph: (project, now) => readProjectGraph(runner, project, now),
      fetchPrune: (path) => runner.fetchPrune(path),
      countCommits: (path, from, to) => countCommitsBetween(runner, path, from, to)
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
      readIssues: (originUrl, now) => readIssues(runner, originUrl, now)
    }
  }

  return createCockpit({
    root: options.root,
    maxDepth: options.maxDepth,
    git,
    glab,
    gh,
    classify: (facts, now) => classifyProject(facts, now),
    sessionReader: createSessionReader(),
    digestReader: createDigestReader({ root: options.digestRoot }),
    digestRoot: options.digestRoot,
    mergeRequestStore: createMergeRequestStore(join(options.storeDirectory, 'merge-requests')),
    snapshotStore: createSnapshotStore(join(options.storeDirectory, 'snapshot.json')),
    now: () => Date.now(),
    timers: systemTimers,
    emit: options.emit
  })
}
