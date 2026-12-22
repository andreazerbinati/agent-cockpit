import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { CHANNELS, type DigestTarget, type OpenTarget } from '@shared/ipc'
import type { DiscussAction } from '@shared/discussion'
import { MAX_SCAN_EXCLUDE, type ScanOptions } from '@shared/settings'
import type { SkillsRead } from '@shared/skills'
import type { Cockpit } from './cockpit'
import type { Opener } from './open'
import type { SettingsActions } from './settings-actions'

const TARGETS: readonly OpenTarget[] = ['editor', 'terminal', 'finder']
const MAX_EXCLUDE_NAME_LENGTH = 255

export function parseText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 4096) {
    throw new TypeError(`${name} must be a non-empty string`)
  }
  return value
}

/** Absent (`undefined` or `null`) means the whole perimeter. */
export function parseOptionalProjectId(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : parseText(value, 'projectId')
}

export function parseTarget(value: unknown): OpenTarget {
  if (typeof value !== 'string' || !TARGETS.includes(value as OpenTarget)) {
    throw new TypeError('target must be editor, terminal or finder')
  }
  return value as OpenTarget
}

export function parseDigestTarget(value: unknown): DigestTarget {
  if (value !== 'editor' && value !== 'finder') throw new TypeError('target must be editor or finder')
  return value
}

export function parseDiscussAction(value: unknown): DiscussAction {
  if (value !== 'open' && value !== 'copy') throw new TypeError('action must be open or copy')
  return value
}

/** The shape only: which depths and names are allowed is checked by the settings store. */
export function parseScanOptions(value: unknown): ScanOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('options must be an object')
  }
  const { maxDepth, exclude } = value as Record<string, unknown>
  if (typeof maxDepth !== 'number' || !Number.isFinite(maxDepth)) throw new TypeError('maxDepth must be a number')
  if (!Array.isArray(exclude) || exclude.length > MAX_SCAN_EXCLUDE) {
    throw new TypeError(`exclude must be a list of at most ${MAX_SCAN_EXCLUDE} folder names`)
  }
  // `Array.from` visits the holes of a sparse array too, as `undefined`; `every` would skip them.
  const names = Array.from(exclude, (name: unknown) => {
    if (typeof name !== 'string' || name.length > MAX_EXCLUDE_NAME_LENGTH) {
      throw new TypeError(`exclude must hold strings of at most ${MAX_EXCLUDE_NAME_LENGTH} characters`)
    }
    return name
  })
  return { maxDepth, exclude: names }
}

/**
 * True when the message was sent by the top frame of `contents`: not by another window, and not
 * by a subframe, whatever page it holds. A destroyed frame (`senderFrame` null) is not trusted.
 */
export function isFromMainFrame(
  event: { sender: unknown; senderFrame: unknown },
  contents: { mainFrame: unknown } | null
): boolean {
  return (
    contents !== null &&
    event.sender === contents &&
    event.senderFrame !== null &&
    event.senderFrame !== undefined &&
    event.senderFrame === contents.mainFrame
  )
}

export interface IpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  cockpit: Cockpit
  opener: Opener
  settings: SettingsActions
  /** Reads the skills of every agent and of the projects of the current snapshot. */
  readSkills(): Promise<SkillsRead>
  /** True when the message comes from the app's own window. */
  isTrustedSender(event: IpcMainInvokeEvent): boolean
}

/** One handler per channel of `CHANNELS` that the renderer invokes (`snapshot` is the push channel). */
export function registerIpc({ ipcMain, cockpit, opener, settings, readSkills, isTrustedSender }: IpcDeps): void {
  const handle = (
    channel: string,
    handler: (...args: unknown[]) => unknown
  ): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted sender')
      return handler(...args)
    })
  }

  handle(CHANNELS.getSnapshot, () => cockpit.getSnapshot())
  handle(CHANNELS.refreshLocal, (projectId) => cockpit.refreshLocal(parseOptionalProjectId(projectId)))
  handle(CHANNELS.refreshNetwork, (projectId) => cockpit.refreshNetwork(parseOptionalProjectId(projectId)))
  handle(CHANNELS.getGraph, (projectId) => cockpit.getGraph(parseText(projectId, 'projectId')))
  handle(CHANNELS.getSkills, () => readSkills())
  handle(CHANNELS.openSession, (sessionId) => opener.openSession(parseText(sessionId, 'sessionId')))
  handle(CHANNELS.openPath, (path, target) => opener.openPath(parseText(path, 'path'), parseTarget(target)))
  handle(CHANNELS.openMergeRequest, (url) => opener.openMergeRequest(parseText(url, 'url')))
  handle(CHANNELS.openIssue, (url) => opener.openIssue(parseText(url, 'url')))
  handle(CHANNELS.discussCommit, (projectId, hash, action) =>
    opener.discussCommit(parseText(projectId, 'projectId'), parseText(hash, 'hash'), parseDiscussAction(action))
  )
  handle(CHANNELS.openDigest, (path, target) =>
    opener.openDigest(parseText(path, 'path'), parseDigestTarget(target))
  )
  handle(CHANNELS.openDigestArtifact, (path) => opener.openDigestArtifact(parseText(path, 'path')))
  handle(CHANNELS.getSettings, () => settings.get())
  handle(CHANNELS.addScanFolders, () => settings.addScanFolders())
  handle(CHANNELS.removeScanFolder, (path) => settings.removeScanFolder(parseText(path, 'path')))
  handle(CHANNELS.setScanOptions, (options) => settings.setScanOptions(parseScanOptions(options)))
  handle(CHANNELS.chooseKnowledgeFolder, () => settings.chooseKnowledgeFolder())
  handle(CHANNELS.showSettingsFile, () => settings.showSettingsFile())
}
