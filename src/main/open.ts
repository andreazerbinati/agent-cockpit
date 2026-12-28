// The only module that launches other applications. Every path, id and URL is checked against the
// current snapshot before anything is started; the checks are pure functions, tested without Electron.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import {
  DISCUSSION_REJECTION_TEXT,
  discussionPrompt,
  resolveDiscussion,
  type DiscussAction,
  type DiscussionTarget
} from '@shared/discussion'
import type { DigestTarget, OpenTarget } from '@shared/ipc'
import type { Digest, ProjectGraph, Snapshot } from '@shared/model'
import { DEFAULT_EDITOR_APP, DEFAULT_TERMINAL_APP, isValidAppName, type OpenApplications } from '@shared/settings'

export const OPEN_BINARY = '/usr/bin/open'
export const SESSION_ID_PATTERN = /^local_[0-9a-f-]{36}$/
export const CLOUD_SESSION_ID_PATTERN = /^session_[A-Za-z0-9]+$/

export const DEFAULT_OPEN_SETTINGS: OpenApplications = {
  editorApp: DEFAULT_EDITOR_APP,
  terminalApp: DEFAULT_TERMINAL_APP
}

export class OpenRejectedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'OpenRejectedError'
  }
}

/** Settings from the parsed file; every missing or invalid field keeps its default. */
export function parseOpenSettings(value: unknown): OpenApplications {
  const result = { ...DEFAULT_OPEN_SETTINGS }
  if (typeof value !== 'object' || value === null) return result
  const raw = value as Record<string, unknown>
  if (isValidAppName(raw['editorApp'])) result.editorApp = raw['editorApp']
  if (isValidAppName(raw['terminalApp'])) result.terminalApp = raw['terminalApp']
  return result
}

/** Reads `settings.json`; an absent or unreadable file gives the defaults. Never creates the file. */
export async function loadOpenSettings(file: string): Promise<OpenApplications> {
  try {
    return parseOpenSettings(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return { ...DEFAULT_OPEN_SETTINGS }
  }
}

/**
 * Where an open session of the snapshot opens: the Claude app for a desktop session, its page on claude.ai for
 * a cloud session. Rejects CLI sessions and unknown ids.
 */
export function sessionUrl(snapshot: Snapshot, sessionId: string): string {
  const isCloud = CLOUD_SESSION_ID_PATTERN.test(sessionId)
  if (!isCloud && !SESSION_ID_PATTERN.test(sessionId)) throw new OpenRejectedError('Not a desktop or cloud session id')
  if (!snapshot.sessions.some((session) => session.id === sessionId)) {
    throw new OpenRejectedError('Unknown session')
  }
  return isCloud ? `https://claude.ai/code/${sessionId}` : `claude://claude.ai/epitaxy/${sessionId}`
}

/** True when `path` is exactly the main checkout or a non-missing worktree of a project of the snapshot. */
export function isKnownCheckout(snapshot: Snapshot, path: string): boolean {
  return snapshot.projects.some(
    (project) =>
      project.mainCheckout.path === path ||
      project.worktrees.some((worktree) => !worktree.missing && worktree.path === path)
  )
}

export function assertKnownCheckout(snapshot: Snapshot, path: string): void {
  if (!isKnownCheckout(snapshot, path)) throw new OpenRejectedError('Not a checkout of a known project')
}

/** The merge request URLs the snapshot knows: those of project branches and those of sessions. */
export function knownMergeRequestUrls(snapshot: Snapshot): Set<string> {
  const urls = new Set<string>()
  for (const project of snapshot.projects) {
    for (const branch of project.branches) {
      if (branch.mergeRequest) urls.add(branch.mergeRequest.webUrl)
      for (const mergeRequest of branch.mergeRequests) urls.add(mergeRequest.webUrl)
    }
  }
  for (const session of snapshot.sessions) {
    for (const mergeRequest of session.mergeRequests) urls.add(mergeRequest.url)
  }
  return urls
}

/** The URL itself, when it is `https:` and appears in the snapshot. */
export function validateMergeRequestUrl(snapshot: Snapshot, url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new OpenRejectedError('Not a URL')
  }
  if (parsed.protocol !== 'https:') throw new OpenRejectedError('Only https URLs can be opened')
  if (!knownMergeRequestUrls(snapshot).has(url)) throw new OpenRejectedError('Unknown merge request')
  return url
}

/** The issue URLs the snapshot knows: those of the open issues read for its projects. */
export function knownIssueUrls(snapshot: Snapshot): Set<string> {
  const urls = new Set<string>()
  for (const project of snapshot.projects) {
    for (const issue of project.issues?.issues ?? []) urls.add(issue.webUrl)
  }
  return urls
}

/** The URL itself, when it is `https:` and appears in the snapshot. */
export function validateIssueUrl(snapshot: Snapshot, url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new OpenRejectedError('Not a URL')
  }
  if (parsed.protocol !== 'https:') throw new OpenRejectedError('Only https URLs can be opened')
  if (!knownIssueUrls(snapshot).has(url)) throw new OpenRejectedError('Unknown issue')
  return url
}

/** True for a non-empty absolute path; a relative one could be read as an option by `/usr/bin/open`. */
export function isAbsolutePath(path: unknown): path is string {
  return typeof path === 'string' && path !== '' && !path.includes('\0') && isAbsolute(path)
}

export function assertAbsolutePath(path: unknown): asserts path is string {
  if (!isAbsolutePath(path)) throw new OpenRejectedError('The path must be absolute')
}

/** Arguments of `/usr/bin/open` for an editor or terminal application. The path must be absolute. */
export function openApplicationArgs(app: string, path: string): string[] {
  assertAbsolutePath(path)
  return ['-a', app, path]
}

/**
 * The link that opens a new Claude Code session in the Claude desktop app, as documented in "Open
 * Claude Desktop with a link": `q` only fills the composer, and the app asks the developer to
 * confirm `folder` before it uses it. `q` is cut at about 14,000 characters by the app.
 */
export function discussionUrl(folder: string, prompt: string): string {
  assertAbsolutePath(folder)
  return `claude://code/new?folder=${encodeURIComponent(folder)}&q=${encodeURIComponent(prompt)}`
}

export interface Discussion {
  target: DiscussionTarget
  prompt: string
  url: string
}

/**
 * The discussion about one commit of the graph of a project of the snapshot. The folder is a
 * checkout of that project, and every name in the prompt comes from the snapshot and the graph.
 */
export function planDiscussion(snapshot: Snapshot, graph: ProjectGraph, projectId: string, hash: string): Discussion {
  const project = snapshot.projects.find((candidate) => candidate.id === projectId)
  if (!project) throw new OpenRejectedError('Unknown project')
  if (graph.projectId !== projectId) throw new OpenRejectedError('The graph is of another project')
  const resolution = resolveDiscussion(project, graph, hash)
  if (!resolution.ok) throw new OpenRejectedError(DISCUSSION_REJECTION_TEXT[resolution.rejection])
  const { target } = resolution
  assertKnownCheckout(snapshot, target.folder)
  const prompt = discussionPrompt(project, target)
  return { target, prompt, url: discussionUrl(target.folder, prompt) }
}

/** The digest of the snapshot whose Markdown file is exactly `path`. Rejects a relative path, a file that is not `.md` and unknown paths. */
export function findDigest(snapshot: Snapshot, path: unknown): Digest {
  assertAbsolutePath(path)
  if (!path.endsWith('.md')) throw new OpenRejectedError('Not a Markdown file')
  const digest = snapshot.digests.find((candidate) => candidate.path === path)
  if (digest === undefined) throw new OpenRejectedError('Unknown digest')
  return digest
}

/**
 * The URL, normalized, when it is `https://claude.ai/...` with no credentials and no port. The digest reader checks
 * it too; it is checked again here because this module is what launches the browser.
 */
export function validateArtifactUrl(url: unknown): string {
  if (typeof url !== 'string') throw new OpenRejectedError('The digest has no artifact')
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new OpenRejectedError('Not a URL')
  }
  if (parsed.protocol !== 'https:') throw new OpenRejectedError('Only https URLs can be opened')
  if (parsed.hostname !== 'claude.ai') throw new OpenRejectedError('Not an artifact on claude.ai')
  if (parsed.port !== '') throw new OpenRejectedError('The URL must not name a port')
  if (parsed.username !== '' || parsed.password !== '') throw new OpenRejectedError('The URL must not carry credentials')
  // The normalized form: what is validated is exactly what the browser receives.
  return parsed.href
}

/** The artifact URL of a digest of the snapshot, validated. */
export function digestArtifactUrl(snapshot: Snapshot, path: unknown): string {
  return validateArtifactUrl(findDigest(snapshot, path).artifactUrl)
}

export interface OpenDeps {
  shell: {
    openExternal(url: string): Promise<void>
    /** Shows the folder in the Finder, selected in its parent: it opens nothing. */
    showItemInFolder(path: string): void
  }
  clipboard: { writeText(text: string): void }
  getSnapshot(): Snapshot
  /** The lane graph of one project; rejects for an unknown project. */
  getGraph(projectId: string, withKept: boolean): Promise<ProjectGraph>
  /** Path of `settings.json` in the Electron `userData` folder. */
  settingsFile: string
  /** Starts a program without a shell. Defaults to `execFile`. */
  run?(binary: string, args: string[]): Promise<void>
}

export interface Opener {
  openSession(sessionId: string): Promise<void>
  openPath(path: string, target: OpenTarget): Promise<void>
  openMergeRequest(url: string): Promise<void>
  openIssue(url: string): Promise<void>
  discussCommit(projectId: string, hash: string, action: DiscussAction, withKept?: boolean): Promise<void>
  openDigest(path: string, target: DigestTarget): Promise<void>
  openDigestArtifact(path: string): Promise<void>
}

function defaultRun(binary: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { windowsHide: true }, (error) => {
      if (error) reject(new Error(`Could not start ${binary}`))
      else resolve()
    })
  })
}

export function createOpener(deps: OpenDeps): Opener {
  const run = deps.run ?? defaultRun
  return {
    async openSession(sessionId) {
      await deps.shell.openExternal(sessionUrl(deps.getSnapshot(), sessionId))
    },

    async openPath(path, target) {
      if (target !== 'finder' && target !== 'editor' && target !== 'terminal') {
        throw new OpenRejectedError('Unknown target')
      }
      assertAbsolutePath(path)
      assertKnownCheckout(deps.getSnapshot(), path)
      if (target === 'finder') {
        deps.shell.showItemInFolder(path)
        return
      }
      const settings = await loadOpenSettings(deps.settingsFile)
      const app = target === 'editor' ? settings.editorApp : settings.terminalApp
      await run(OPEN_BINARY, openApplicationArgs(app, path))
    },

    async openMergeRequest(url) {
      await deps.shell.openExternal(validateMergeRequestUrl(deps.getSnapshot(), url))
    },

    async openIssue(url) {
      await deps.shell.openExternal(validateIssueUrl(deps.getSnapshot(), url))
    },

    async discussCommit(projectId, hash, action, withKept = false) {
      if (action !== 'open' && action !== 'copy') throw new OpenRejectedError('Unknown action')
      if (!deps.getSnapshot().projects.some((project) => project.id === projectId)) {
        throw new OpenRejectedError('Unknown project')
      }
      const graph = await deps.getGraph(projectId, withKept)
      // The snapshot is read again: it may have changed while the graph was being read.
      const discussion = planDiscussion(deps.getSnapshot(), graph, projectId, hash)
      if (action === 'copy') deps.clipboard.writeText(discussion.prompt)
      else await deps.shell.openExternal(discussion.url)
    },

    async openDigest(path, target) {
      if (target !== 'editor' && target !== 'finder') throw new OpenRejectedError('Unknown target')
      const digest = findDigest(deps.getSnapshot(), path)
      if (target === 'finder') {
        deps.shell.showItemInFolder(digest.path)
        return
      }
      const settings = await loadOpenSettings(deps.settingsFile)
      await run(OPEN_BINARY, openApplicationArgs(settings.editorApp, digest.path))
    },

    async openDigestArtifact(path) {
      await deps.shell.openExternal(digestArtifactUrl(deps.getSnapshot(), path))
    }
  }
}
