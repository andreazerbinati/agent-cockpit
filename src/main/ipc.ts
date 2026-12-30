import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { CHANNELS, type DigestTarget, type OpenTarget } from '@shared/ipc'
import { MAX_DELETIONS, type BranchAtTip } from '@shared/deletion'
import type { DiscussAction } from '@shared/discussion'
import {
  AUTO_FETCH_MINUTES,
  isValidAutoFetchMinutes,
  MAX_LONG_LIVED,
  MAX_SCAN_EXCLUDE,
  type AutoFetchMinutes,
  type BranchRules,
  type OpenApplications,
  type ScanOptions
} from '@shared/settings'
import { MAX_SKILL_DELETIONS, type SkillFolder } from '@shared/skill-deletion'
import { MAX_SKILL_UPDATES, type SkillToUpdate } from '@shared/skill-updates'
import type { SkillsRead } from '@shared/skills'
import { isSnoozeChoice, SNOOZE_CHOICES, type SnoozeChoice } from '@shared/snooze'
import type { WorktreeRef, WorktreeTarget } from '@shared/worktree-deletion'
import type { Cockpit } from './cockpit'
import type { Opener } from './open'
import type { SettingsActions } from './settings-actions'
import type { SkillDeleter } from './skills/delete'
import type { SkillUpdateChecker, SkillUpdater } from './skills/updates'

const TARGETS: readonly OpenTarget[] = ['editor', 'terminal', 'finder']
const MAX_LIST_ENTRY_LENGTH = 255
const MAX_APPLICATION_LENGTH = 4096
const MAX_NOTE_ARGUMENT_LENGTH = 4096

export function parseText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 4096) {
    throw new TypeError(`${name} must be a non-empty string`)
  }
  return value
}

/** The shape only: it may be empty, and the cockpit checks its length once trimmed. */
function parseNote(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_NOTE_ARGUMENT_LENGTH) throw new TypeError('note must be a string')
  return value
}

/** Absent (`undefined` or `null`) means the whole perimeter. */
export function parseOptionalProjectId(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : parseText(value, 'projectId')
}

/** Absent (`undefined` or `null`) means that the branches kept as reference are left out. */
export function parseWithKept(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value !== 'boolean') throw new TypeError('withKept must be a boolean')
  return value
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

export function parseSnoozeChoice(value: unknown): SnoozeChoice {
  if (!isSnoozeChoice(value)) throw new TypeError(`choice must be one of ${SNOOZE_CHOICES.join(', ')}`)
  return value
}

function parseObject(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`)
  }
  return value as Record<string, unknown>
}

function parseNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be a number`)
  return value
}

/** A list of at most `max` short strings; `entries` names them in the message. */
function parseList(value: unknown, name: string, max: number, entries: string): string[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new TypeError(`${name} must be a list of at most ${max} ${entries}`)
  }
  // `Array.from` visits the holes of a sparse array too, as `undefined`; `every` would skip them.
  return Array.from(value, (entry: unknown) => {
    if (typeof entry !== 'string' || entry.length > MAX_LIST_ENTRY_LENGTH) {
      throw new TypeError(`${name} must hold strings of at most ${MAX_LIST_ENTRY_LENGTH} characters`)
    }
    return entry
  })
}

function parseBranchAtTip(value: unknown): BranchAtTip {
  const { branch, tip } = parseObject(value, 'branches')
  return { branch: parseText(branch, 'branch'), tip: parseText(tip, 'tip') }
}

/** The shape only: whether each branch can be deleted is checked by the cockpit. */
export function parseBranchesAtTip(value: unknown): BranchAtTip[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_DELETIONS) {
    throw new TypeError(`branches must be a list of 1 to ${MAX_DELETIONS} branches`)
  }
  return Array.from(value, parseBranchAtTip)
}

function parseWorktreeList<T>(value: unknown, parse: (entry: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_DELETIONS) {
    throw new TypeError(`worktrees must be a list of 1 to ${MAX_DELETIONS} worktrees`)
  }
  return Array.from(value, (entry: unknown) => parse(parseObject(entry, 'worktrees')))
}

const parseWorktreeRef = ({ projectId, path }: Record<string, unknown>): WorktreeRef => ({
  projectId: parseText(projectId, 'projectId'),
  path: parseText(path, 'path')
})

/** The shape only: that each path is an extra worktree of its project is checked by the cockpit. */
export function parseWorktreeRefs(value: unknown): WorktreeRef[] {
  return parseWorktreeList(value, parseWorktreeRef)
}

/** As `parseWorktreeRefs`; `branch` absent (`undefined` or `null`) leaves the branch. */
export function parseWorktreeTargets(value: unknown): WorktreeTarget[] {
  return parseWorktreeList(value, (entry) => ({
    ...parseWorktreeRef(entry),
    state: parseText(entry['state'], 'state'),
    branch: entry['branch'] === undefined || entry['branch'] === null ? null : parseBranchAtTip(entry['branch'])
  }))
}

/** The shape only: whether each skill can be deleted is checked against the disk. */
export function parseSkillFolders(value: unknown): SkillFolder[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SKILL_DELETIONS) {
    throw new TypeError(`skills must be a list of 1 to ${MAX_SKILL_DELETIONS} skills`)
  }
  return Array.from(value, (entry: unknown) => {
    const { folder, ids } = parseObject(entry, 'skills')
    if (!Array.isArray(ids) || ids.length > MAX_SKILL_DELETIONS) throw new TypeError('ids must be a list')
    return { folder: parseText(folder, 'folder'), ids: Array.from(ids, (id: unknown) => parseText(id, 'ids')) }
  })
}

/** The shape only: whether each skill can be updated is checked against the disk. */
export function parseSkillsToUpdate(value: unknown): SkillToUpdate[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SKILL_UPDATES) {
    throw new TypeError(`skills must be a list of 1 to ${MAX_SKILL_UPDATES} skills`)
  }
  return Array.from(value, (entry: unknown) => {
    const { folder, overwrite } = parseObject(entry, 'skills')
    if (typeof overwrite !== 'boolean') throw new TypeError('overwrite must be a boolean')
    return { folder: parseText(folder, 'folder'), overwrite }
  })
}

/** The shape only: which depths and names are allowed is checked by the settings store. */
export function parseScanOptions(value: unknown): ScanOptions {
  const { maxDepth, exclude } = parseObject(value, 'options')
  return {
    maxDepth: parseNumber(maxDepth, 'maxDepth'),
    exclude: parseList(exclude, 'exclude', MAX_SCAN_EXCLUDE, 'folder names')
  }
}

/** The shape only: which names, prefixes and numbers of days are allowed is checked by the settings store. */
export function parseBranchRules(value: unknown): BranchRules {
  const { longLivedNames, longLivedPrefixes, staleDays, recentDays } = parseObject(value, 'rules')
  return {
    longLivedNames: parseList(longLivedNames, 'longLivedNames', MAX_LONG_LIVED, 'branch names'),
    longLivedPrefixes: parseList(longLivedPrefixes, 'longLivedPrefixes', MAX_LONG_LIVED, 'prefixes'),
    staleDays: parseNumber(staleDays, 'staleDays'),
    recentDays: parseNumber(recentDays, 'recentDays')
  }
}

/** Not a shape: the value itself is one of a short list. */
export function parseAutoFetchMinutes(value: unknown): AutoFetchMinutes {
  if (!isValidAutoFetchMinutes(value)) throw new TypeError(`minutes must be one of ${AUTO_FETCH_MINUTES.join(', ')}`)
  return value
}

/** The shape only: which application names are allowed is checked by the settings store. */
export function parseApplications(value: unknown): OpenApplications {
  const { editorApp, terminalApp } = parseObject(value, 'applications')
  const parse = (app: unknown, name: string): string => {
    if (typeof app !== 'string' || app.length > MAX_APPLICATION_LENGTH) throw new TypeError(`${name} must be a string`)
    return app
  }
  return { editorApp: parse(editorApp, 'editorApp'), terminalApp: parse(terminalApp, 'terminalApp') }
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
  skillDeleter: SkillDeleter
  skillUpdates: SkillUpdateChecker & SkillUpdater
  /** True when the message comes from the app's own window. */
  isTrustedSender(event: IpcMainInvokeEvent): boolean
}

/** One handler per channel of `CHANNELS` that the renderer invokes (`snapshot` is the push channel). */
export function registerIpc({
  ipcMain,
  cockpit,
  opener,
  settings,
  readSkills,
  skillDeleter,
  skillUpdates,
  isTrustedSender
}: IpcDeps): void {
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
  handle(CHANNELS.getGraph, (projectId, withKept) =>
    cockpit.getGraph(parseText(projectId, 'projectId'), parseWithKept(withKept))
  )
  handle(CHANNELS.keepAsReference, (projectId, branch, tip, note) =>
    cockpit.keepAsReference(
      parseText(projectId, 'projectId'),
      parseText(branch, 'branch'),
      parseText(tip, 'tip'),
      parseNote(note)
    )
  )
  handle(CHANNELS.stopKeeping, (projectId, branch) =>
    cockpit.stopKeeping(parseText(projectId, 'projectId'), parseText(branch, 'branch'))
  )
  handle(CHANNELS.countLostCommits, (projectId, branches) =>
    cockpit.countLostCommits(parseText(projectId, 'projectId'), parseBranchesAtTip(branches))
  )
  handle(CHANNELS.deleteBranches, (projectId, branches) =>
    cockpit.deleteBranches(parseText(projectId, 'projectId'), parseBranchesAtTip(branches))
  )
  handle(CHANNELS.inspectWorktrees, (worktrees) => cockpit.inspectWorktrees(parseWorktreeRefs(worktrees)))
  handle(CHANNELS.deleteWorktrees, (targets) => cockpit.deleteWorktrees(parseWorktreeTargets(targets)))
  handle(CHANNELS.getSkills, () => readSkills())
  handle(CHANNELS.checkSkillUpdates, () => skillUpdates.check())
  handle(CHANNELS.updateSkills, (skills) => skillUpdates.updateSkills(parseSkillsToUpdate(skills)))
  handle(CHANNELS.deleteSkills, (skills) => skillDeleter.deleteSkills(parseSkillFolders(skills)))
  handle(CHANNELS.openSession, (sessionId) => opener.openSession(parseText(sessionId, 'sessionId')))
  handle(CHANNELS.snoozeSession, (sessionId, choice) =>
    cockpit.snoozeSession(parseText(sessionId, 'sessionId'), parseSnoozeChoice(choice))
  )
  handle(CHANNELS.unsnoozeSession, (sessionId) => cockpit.unsnoozeSession(parseText(sessionId, 'sessionId')))
  handle(CHANNELS.openPath, (path, target) => opener.openPath(parseText(path, 'path'), parseTarget(target)))
  handle(CHANNELS.openMergeRequest, (url) => opener.openMergeRequest(parseText(url, 'url')))
  handle(CHANNELS.openIssue, (url) => opener.openIssue(parseText(url, 'url')))
  handle(CHANNELS.discussCommit, (projectId, hash, action, withKept) =>
    opener.discussCommit(
      parseText(projectId, 'projectId'),
      parseText(hash, 'hash'),
      parseDiscussAction(action),
      parseWithKept(withKept)
    )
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
  handle(CHANNELS.setBranchRules, (rules) => settings.setBranchRules(parseBranchRules(rules)))
  handle(CHANNELS.setAutoFetchMinutes, (minutes) => settings.setAutoFetchMinutes(parseAutoFetchMinutes(minutes)))
  handle(CHANNELS.setApplications, (applications) => settings.setApplications(parseApplications(applications)))
}
