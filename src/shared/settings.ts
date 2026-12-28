// The settings of the app: what `settings.json` holds and what the settings page shows and changes.
// The value rules are here so that the page and the main process apply the same ones.

export const DEFAULT_SCAN_DEPTH = 5
export const MIN_SCAN_DEPTH = 1
export const MAX_SCAN_DEPTH = 8
/** Folder names never entered while looking for repositories, at any depth. */
export const DEFAULT_SCAN_EXCLUDE: readonly string[] = ['archive', 'node_modules']
export const MAX_SCAN_FOLDERS = 32
export const MAX_SCAN_EXCLUDE = 64
/** Branch names that are long-lived in every project, besides its default branch. */
export const DEFAULT_LONG_LIVED_NAMES: readonly string[] = [
  'main',
  'master',
  'dev',
  'develop',
  'development',
  'lab',
  'staging',
  'stage',
  'production',
  'prod',
  'release'
]
/** A branch whose name starts with one of these is long-lived too. */
export const DEFAULT_LONG_LIVED_PREFIXES: readonly string[] = ['release/']
/** The most entries of the list of names, and of the list of prefixes. */
export const MAX_LONG_LIVED = 64
export const DEFAULT_STALE_DAYS = 60
export const DEFAULT_RECENT_DAYS = 3
export const MIN_DAYS = 0
export const MAX_DAYS = 3650
/** The minutes between two automatic fetches that can be chosen; 0 turns them off. */
export const AUTO_FETCH_MINUTES = [0, 15, 30, 60, 240] as const
export type AutoFetchMinutes = (typeof AUTO_FETCH_MINUTES)[number]
/** Off: the app does not use the network by itself until the developer asks for it. */
export const DEFAULT_AUTO_FETCH_MINUTES: AutoFetchMinutes = 0
export const DEFAULT_EDITOR_APP = 'Visual Studio Code'
export const DEFAULT_TERMINAL_APP = 'iTerm'
const APP_NAME = /^\w(?:[\w .-]*[\w.-])?$/
const MAX_NAME_LENGTH = 255
/** Whitespace, control characters, and the characters git refuses in a branch name. */
const NOT_IN_A_BRANCH_NAME = /[\s\p{Cc}~^:?*[\\]/u

/**
 * Something in `settings.json` that was ignored when the file was read:
 * - `invalid-json`: the file is not a JSON object; every setting has its default.
 * - `invalid-folder`: an entry of `scan.folders` is not an absolute path (or `scan.folders` is not a list).
 * - `invalid-depth`: `scan.maxDepth` is not a whole number between the two limits.
 * - `invalid-exclude`: an entry of `scan.exclude` is not a folder name (or `scan.exclude` is not a list).
 * - `invalid-knowledge-folder`: `knowledgeFolder` is not an absolute path.
 * - `invalid-long-lived`: an entry of `branches.longLivedNames` or `branches.longLivedPrefixes` is
 *   not a branch name or a prefix (or one of the two, or `branches`, is of another kind).
 * - `invalid-days`: `branches.staleDays` or `branches.recentDays` is not a whole number of days
 *   between the two limits.
 * - `invalid-auto-fetch`: `autoFetchMinutes` is not one of `AUTO_FETCH_MINUTES`.
 * - `invalid-application`: `editorApp` or `terminalApp` is not the name of an application.
 */
export type SettingsWarning =
  | 'invalid-json'
  | 'invalid-folder'
  | 'invalid-depth'
  | 'invalid-exclude'
  | 'invalid-knowledge-folder'
  | 'invalid-long-lived'
  | 'invalid-days'
  | 'invalid-auto-fetch'
  | 'invalid-application'

/** How deep repositories are looked for, and which folder names are skipped. */
export interface ScanOptions {
  /** Levels below each scanned folder. */
  maxDepth: number
  exclude: string[]
}

/** Which branches are long-lived, and the thresholds of the class rules. */
export interface BranchRules {
  /** Whole branch names. The default branch of a project is long-lived whatever the lists say. */
  longLivedNames: string[]
  /** The start of branch names, such as `release/`. */
  longLivedPrefixes: string[]
  /** A pushed branch, or a clean worktree on a `keep` branch, idle longer than this many days needs a look. */
  staleDays: number
  /** A new branch, or a worktree used within this many days, is left alone. */
  recentDays: number
}

/** The applications that "Open in the editor" and "Open in the terminal" start, by name. */
export interface OpenApplications {
  editorApp: string
  terminalApp: string
}

/** The settings in effect, as the settings page shows them. Every path is absolute. */
export interface SettingsView {
  /** Path of `settings.json`. The file may not exist yet: it is created by the first change. */
  file: string
  /** The scanned folders, in the order of the file. */
  folders: string[]
  /** False when the file names no folders and `folders` is the default. */
  foldersFromFile: boolean
  maxDepth: number
  exclude: string[]
  knowledgeFolder: string
  branches: BranchRules
  autoFetchMinutes: AutoFetchMinutes
  applications: OpenApplications
  /** One entry per kind of ignored value, in the order of `SettingsWarning`. */
  warnings: SettingsWarning[]
}

/** True for a whole number of levels between `MIN_SCAN_DEPTH` and `MAX_SCAN_DEPTH`. */
export function isValidScanDepth(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_SCAN_DEPTH && value <= MAX_SCAN_DEPTH
}

/**
 * True for the name of one folder: not empty, no path separator, no surrounding space, not `.` or
 * `..`. A name is compared with folder names exactly, so a path would never match anything.
 */
export function isValidExcludeName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    value.length <= MAX_NAME_LENGTH &&
    value === value.trim() &&
    value !== '.' &&
    value !== '..' &&
    !/[/\\\0]/.test(value)
  )
}

function isBranchText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    value.length <= MAX_NAME_LENGTH &&
    !NOT_IN_A_BRANCH_NAME.test(value) &&
    !value.includes('..') &&
    !value.startsWith('-') &&
    !value.startsWith('/')
  )
}

/** True for a whole branch name, which therefore does not end with `/`. */
export function isValidBranchName(value: unknown): value is string {
  return isBranchText(value) && !value.endsWith('/')
}

/** True for the start of a branch name. It is compared as text: there are no wildcards. */
export function isValidBranchPrefix(value: unknown): value is string {
  return isBranchText(value)
}

/** True for a whole number of days between `MIN_DAYS` and `MAX_DAYS`. */
export function isValidDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_DAYS && value <= MAX_DAYS
}

/** True for one of the intervals that can be chosen, 0 (off) included. */
export function isValidAutoFetchMinutes(value: unknown): value is AutoFetchMinutes {
  return (AUTO_FETCH_MINUTES as readonly unknown[]).includes(value)
}

/**
 * An application name `open -a` may receive: letters, digits, `_`, space, `.` and `-`, starting with a
 * letter, a digit or `_` and not ending with a space. So it is never a path, an option or `..`.
 */
export function isValidAppName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= MAX_NAME_LENGTH && APP_NAME.test(name)
}
