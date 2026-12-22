// The settings of the perimeter: what `settings.json` holds and what the settings page shows and
// changes. The value rules are here so that the page and the main process apply the same ones.

export const DEFAULT_SCAN_DEPTH = 5
export const MIN_SCAN_DEPTH = 1
export const MAX_SCAN_DEPTH = 8
/** Folder names never entered while looking for repositories, at any depth. */
export const DEFAULT_SCAN_EXCLUDE: readonly string[] = ['archive', 'node_modules']
export const MAX_SCAN_FOLDERS = 32
export const MAX_SCAN_EXCLUDE = 64
const MAX_NAME_LENGTH = 255

/**
 * Something in `settings.json` that was ignored when the file was read:
 * - `invalid-json`: the file is not a JSON object; every setting has its default.
 * - `invalid-folder`: an entry of `scan.folders` is not an absolute path (or `scan.folders` is not a list).
 * - `invalid-depth`: `scan.maxDepth` is not a whole number between the two limits.
 * - `invalid-exclude`: an entry of `scan.exclude` is not a folder name (or `scan.exclude` is not a list).
 * - `invalid-knowledge-folder`: `knowledgeFolder` is not an absolute path.
 */
export type SettingsWarning =
  | 'invalid-json'
  | 'invalid-folder'
  | 'invalid-depth'
  | 'invalid-exclude'
  | 'invalid-knowledge-folder'

/** How deep repositories are looked for, and which folder names are skipped. */
export interface ScanOptions {
  /** Levels below each scanned folder. */
  maxDepth: number
  exclude: string[]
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
