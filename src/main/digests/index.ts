// The digest reader: lists the Markdown files of the knowledge folder and reads their front matter.
// It never reads past the front matter and never writes. Symlinks inside the folder are not
// followed, so the reader never leaves the knowledge folder (the root itself may be a symlink).
import { open, readdir, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import type { DigestFacts, DigestsRead, Millis } from '@shared/model'

export interface DigestReaderOptions {
  now?: () => Millis
}

export interface DigestReader {
  /** Reads the knowledge folder at `root`, an absolute path; it may change from one read to the next. */
  read(root: string): Promise<DigestsRead>
}

/** Only this many bytes of a file are ever read. */
const MAX_FRONT_MATTER_BYTES = 8 * 1024

const SESSION_ID = /^local_[0-9a-f-]{36}$/
const COMMIT = /^[0-9a-f]{7,40}$/

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0]
    if ((first === '"' || first === "'") && value[value.length - 1] === first) {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * The `key: value` pairs of the front matter at the start of `text`, keys in lower case, values
 * trimmed and unquoted; empty values are left out. Null when `text` has no complete front matter.
 */
export function parseFrontMatter(text: string): Map<string, string> | null {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    .split('\n')
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  if (lines[0] !== '---') return null
  const end = lines.indexOf('---', 1)
  if (end === -1) return null
  const fields = new Map<string, string>()
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = unquote(line.slice(colon + 1).trim())
    if (key && value) fields.set(key, value)
  }
  return fields
}

function parseSessions(value: string | undefined): string[] {
  if (!value) return []
  const inner = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  const ids = inner
    .split(',')
    .map((item) => unquote(item.trim()))
    .filter((item) => SESSION_ID.test(item))
  return [...new Set(ids)]
}

function parseProject(value: string | undefined): string | null {
  if (!value || value.includes('\0') || !isAbsolute(value)) return null
  return value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value
}

function parseCommit(value: string | undefined): string | null {
  const lower = value?.toLowerCase()
  return lower && COMMIT.test(lower) ? lower : null
}

function parseArtifact(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'claude.ai') return null
    if (url.username || url.password || url.port) return null
    return url.href
  } catch {
    return null
  }
}

function parseUpdated(value: string | undefined): Millis | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(y, m - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null
  return date.getTime()
}

function toFacts(path: string, fields: Map<string, string>, mtimeMs: number): DigestFacts {
  return {
    path,
    title: fields.get('title') ?? basename(path, '.md'),
    summary: fields.get('summary') ?? null,
    projectPath: parseProject(fields.get('project')),
    branch: fields.get('branch') ?? null,
    commit: parseCommit(fields.get('commit')),
    sessionIds: parseSessions(fields.get('sessions')),
    artifactUrl: parseArtifact(fields.get('artifact')),
    updatedAt: parseUpdated(fields.get('updated')) ?? mtimeMs
  }
}

type FileOutcome = { digest: DigestFacts } | { warning: string }

interface CacheEntry {
  mtimeMs: number
  size: number
  outcome: FileOutcome
}

async function readHead(path: string): Promise<string> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(MAX_FRONT_MATTER_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, MAX_FRONT_MATTER_BYTES, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

function isCandidate(name: string): boolean {
  return !name.startsWith('.') && name.toLowerCase() !== 'readme.md' && name.endsWith('.md')
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

export function createDigestReader(options: DigestReaderOptions = {}): DigestReader {
  const now = options.now ?? Date.now
  let cache = new Map<string, CacheEntry>()

  async function readFile(path: string, seen: Map<string, CacheEntry>): Promise<FileOutcome> {
    try {
      const info = await stat(path)
      const cached = cache.get(path)
      if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        seen.set(path, cached)
        return cached.outcome
      }
      const fields = parseFrontMatter(await readHead(path))
      const outcome: FileOutcome = fields
        ? { digest: toFacts(path, fields, info.mtimeMs) }
        : { warning: 'no-front-matter' }
      seen.set(path, { mtimeMs: info.mtimeMs, size: info.size, outcome })
      return outcome
    } catch {
      return { warning: 'unreadable-file' }
    }
  }

  /** Markdown files directly inside `dir`, and the folders next to them. */
  async function list(dir: string): Promise<{ files: string[]; folders: string[] }> {
    const files: string[] = []
    const folders: string[] = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) folders.push(full)
      else if (entry.isFile() && isCandidate(entry.name)) files.push(full)
    }
    return { files, folders }
  }

  return {
    async read(root): Promise<DigestsRead> {
      const warnings: string[] = []
      const digests: DigestFacts[] = []
      const seen = new Map<string, CacheEntry>()
      let folderFound = true
      try {
        const top = await list(root)
        const files = [...top.files]
        for (const folder of top.folders) {
          try {
            files.push(...(await list(folder)).files)
          } catch {
            warnings.push('unreadable-folder')
          }
        }
        for (const file of files) {
          const outcome = await readFile(file, seen)
          if ('digest' in outcome) digests.push(outcome.digest)
          else warnings.push(outcome.warning)
        }
      } catch (error) {
        const code = errorCode(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') folderFound = false
        else warnings.push('unreadable-folder')
      }
      cache = seen
      digests.sort((a, b) => b.updatedAt - a.updatedAt || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      return { digests, readAt: now(), folderFound, warnings }
    }
  }
}
