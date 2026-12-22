// The settings store: reads and changes the settings of the perimeter in `settings.json`. The same
// file also holds settings of other modules (see `open.ts`), so a change touches only its own keys.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  DEFAULT_SCAN_DEPTH,
  DEFAULT_SCAN_EXCLUDE,
  MAX_SCAN_DEPTH,
  MAX_SCAN_EXCLUDE,
  MAX_SCAN_FOLDERS,
  MIN_SCAN_DEPTH,
  isValidExcludeName,
  isValidScanDepth,
  type ScanOptions,
  type SettingsWarning
} from '@shared/settings'
import { isAbsolutePath } from './open'
import { expandHome, isDirectory as isExistingDirectory } from './scan/git/discover'

/** Readable by the owner only: the file holds paths. */
const FILE_MODE = 0o600

export interface LoadedSettings {
  /** Absolute, normalized, no duplicates, in the order of the file. */
  folders: string[]
  /** False when the file names no folders and `folders` is the default. */
  foldersFromFile: boolean
  maxDepth: number
  exclude: string[]
  /** Absolute path. */
  knowledgeFolder: string
  warnings: SettingsWarning[]
}

/** The settings as the file gives them, before the default folder is looked for on the disk. */
export interface ParsedSettings extends Omit<LoadedSettings, 'folders' | 'foldersFromFile'> {
  /** Null when the file names no folders. */
  folders: string[] | null
}

/** A change that was refused: the file is as it was before. */
export class SettingsRejectedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'SettingsRejectedError'
  }
}

export interface SettingsStoreOptions {
  /** Path of `settings.json`. */
  file: string
  /** Defaults to `os.homedir()`. */
  home?: string
  /** True when `path` is an existing directory. Defaults to a `stat`. */
  isDirectory?(path: string): Promise<boolean>
}

export interface SettingsStore {
  readonly file: string
  /** Reads the file now. Never rejects. */
  load(): Promise<LoadedSettings>
  setFolders(folders: readonly string[]): Promise<LoadedSettings>
  setScanOptions(options: ScanOptions): Promise<LoadedSettings>
  setKnowledgeFolder(path: string): Promise<LoadedSettings>
}

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The JSON object in `text`; null when `text` is not JSON or is JSON of another kind. */
function parseJsonObject(text: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** A path written in the file: `~` is the home folder. Null when it is not an absolute path. */
function parsePath(value: unknown, home: string): string | null {
  if (typeof value !== 'string') return null
  const path = expandHome(value, home)
  return isAbsolutePath(path) ? resolve(path) : null
}

/** The valid entries without duplicates, at most `max`; `complete` is false when an entry was invalid or past `max`. */
function parseList(
  entries: unknown[],
  max: number,
  parse: (entry: unknown) => string | null
): { values: string[]; complete: boolean } {
  const parsed = entries.map(parse)
  const valid = [...new Set(parsed.filter((entry) => entry !== null))]
  return { values: valid.slice(0, max), complete: !parsed.includes(null) && valid.length <= max }
}

/**
 * The settings in the parsed content of the file. Every missing or invalid value has its default,
 * and every kind of invalid value gives one warning. `content` is `undefined` when there is no file
 * and null when the file is not a JSON object.
 */
export function parseSettings(content: JsonObject | null | undefined, home: string): ParsedSettings {
  const result: ParsedSettings = {
    folders: null,
    maxDepth: DEFAULT_SCAN_DEPTH,
    exclude: [...DEFAULT_SCAN_EXCLUDE],
    knowledgeFolder: join(home, 'dev', 'knowledge'),
    warnings: []
  }
  if (content === undefined) return result
  if (content === null) {
    result.warnings.push('invalid-json')
    return result
  }

  const scan = content['scan'] === undefined ? {} : content['scan']
  if (!isObject(scan)) {
    result.warnings.push('invalid-folder')
  } else {
    const { folders, maxDepth, exclude } = scan
    if (Array.isArray(folders)) {
      const { values, complete } = parseList(folders, MAX_SCAN_FOLDERS, (entry) => parsePath(entry, home))
      result.folders = values
      if (!complete) result.warnings.push('invalid-folder')
    } else if (folders !== undefined) {
      result.warnings.push('invalid-folder')
    }

    if (isValidScanDepth(maxDepth)) result.maxDepth = maxDepth
    else if (maxDepth !== undefined) result.warnings.push('invalid-depth')

    if (Array.isArray(exclude)) {
      const { values, complete } = parseList(exclude, MAX_SCAN_EXCLUDE, (entry) =>
        isValidExcludeName(entry) ? entry : null
      )
      result.exclude = values
      if (!complete) result.warnings.push('invalid-exclude')
    } else if (exclude !== undefined) {
      result.warnings.push('invalid-exclude')
    }
  }

  if (content['knowledgeFolder'] !== undefined) {
    const knowledgeFolder = parsePath(content['knowledgeFolder'], home)
    if (knowledgeFolder === null) result.warnings.push('invalid-knowledge-folder')
    else result.knowledgeFolder = knowledgeFolder
  }
  return result
}

/** The folders to write: normalized, without duplicates. Rejects the whole list when one is invalid. */
function checkFolders(folders: readonly string[]): string[] {
  // Copied because `every` skips the holes of a sparse array, which would be written as null.
  const entries: unknown[] | null = Array.isArray(folders) ? [...folders] : null
  if (!entries?.every(isAbsolutePath)) {
    throw new SettingsRejectedError('Every scanned folder must be an absolute path')
  }
  const unique = [...new Set(entries.map((folder) => resolve(folder)))]
  if (unique.length > MAX_SCAN_FOLDERS) {
    throw new SettingsRejectedError(`At most ${MAX_SCAN_FOLDERS} folders can be scanned`)
  }
  return unique
}

/** The options to write, without duplicate names. Rejects them all when one is invalid. */
function checkScanOptions(options: ScanOptions): ScanOptions {
  if (!isObject(options)) throw new SettingsRejectedError('The scan options must be an object')
  const { maxDepth, exclude } = options
  if (!isValidScanDepth(maxDepth)) {
    throw new SettingsRejectedError(`The depth must be a whole number from ${MIN_SCAN_DEPTH} to ${MAX_SCAN_DEPTH}`)
  }
  // Copied for the same reason as in `checkFolders`.
  const names: unknown[] | null = Array.isArray(exclude) ? [...exclude] : null
  if (!names?.every(isValidExcludeName)) {
    throw new SettingsRejectedError('Every skipped folder must be a folder name, not a path')
  }
  const unique = [...new Set(names)]
  if (unique.length > MAX_SCAN_EXCLUDE) {
    throw new SettingsRejectedError(`At most ${MAX_SCAN_EXCLUDE} folder names can be skipped`)
  }
  return { maxDepth, exclude: unique }
}

/** The content with the given keys of `scan` replaced; every other key is kept. */
function withScan(content: JsonObject, change: JsonObject): JsonObject {
  const scan = isObject(content['scan']) ? content['scan'] : {}
  return { ...content, scan: { ...scan, ...change } }
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const { file } = options
  const home = options.home ?? homedir()
  const isDirectory = options.isDirectory ?? isExistingDirectory
  /** Settles when the last change asked for is finished; never rejects. */
  let lastChange: Promise<unknown> = Promise.resolve()

  async function load(): Promise<LoadedSettings> {
    const content = await readFile(file, 'utf8').then(parseJsonObject, () => undefined)
    const { folders, ...rest } = parseSettings(content, home)
    if (folders !== null) return { folders, foldersFromFile: true, ...rest }
    const defaultFolder = join(home, 'dev')
    const found = await isDirectory(defaultFolder).catch(() => false)
    return { folders: found ? [defaultFolder] : [], foldersFromFile: false, ...rest }
  }

  /** The content a change starts from. Rejects when the file exists but cannot be understood, so it is never lost. */
  async function readForChange(): Promise<JsonObject> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw new SettingsRejectedError('The settings file cannot be read')
    }
    const content = parseJsonObject(text)
    if (content === null) {
      throw new SettingsRejectedError('The settings file is not valid JSON: fix it or delete it')
    }
    return content
  }

  /** Replaces the file in one step. When it is a symbolic link, the link stays and its target is replaced. */
  async function write(content: JsonObject): Promise<void> {
    const target = await realpath(file).catch(() => file)
    await mkdir(dirname(target), { recursive: true })
    const temp = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temp, `${JSON.stringify(content, null, 2)}\n`, { encoding: 'utf8', mode: FILE_MODE })
      await rename(temp, target)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
  }

  /** Applies the change after the ones already asked for, so that none is lost. */
  function change(apply: (content: JsonObject) => JsonObject): Promise<LoadedSettings> {
    const result = lastChange.then(async () => {
      await write(apply(await readForChange()))
      return load()
    })
    lastChange = result.catch(() => undefined)
    return result
  }

  return {
    file,
    load,

    async setFolders(folders) {
      const checked = checkFolders(folders)
      return change((content) => withScan(content, { folders: checked }))
    },

    async setScanOptions(scanOptions) {
      const { maxDepth, exclude } = checkScanOptions(scanOptions)
      return change((content) => withScan(content, { maxDepth, exclude }))
    },

    async setKnowledgeFolder(path) {
      if (!isAbsolutePath(path)) throw new SettingsRejectedError('The knowledge folder must be an absolute path')
      const knowledgeFolder = resolve(path)
      return change((content) => ({ ...content, knowledgeFolder }))
    }
  }
}
