import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type {
  Millis,
  OpenSession,
  SessionMergeRequest,
  SessionState,
  SessionStateDetail,
  SessionsRead
} from '@shared/model'

export interface SessionReaderOptions {
  home?: string
  isAlive?: (pid: number) => boolean
  now?: () => Millis
}

// Both sources are internal formats of the Claude app and of Claude Code, undocumented: see "The Claude
// app's session records" in README.md, which says what is read and the versions it was checked against.

/** Only the fields the reader uses are kept from a desktop record. Nothing else is copied. */
interface RecordSlim {
  sessionId: string
  cliSessionId: string | null
  title: string
  cwd: string
  worktreePath: string | null
  branch: string | null
  archived: boolean
  statusCategory: string | null
  lastActivityAt: Millis
  mergeRequests: SessionMergeRequest[]
}

interface PidSlim {
  pid: number
  sessionId: string
  hostSessionId: string | null
  cwd: string | null
  name: string | null
  status: string | null
  startedAt: Millis
}

type Parsed<T> = { ok: true; value: T } | { ok: false; code: string }

interface CacheEntry<T> {
  mtimeMs: number
  size: number
  parsed: Parsed<T>
}

const UNREADABLE = 'unreadable-record'
const UNKNOWN_SHAPE = 'unknown-record-shape'

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseMergeRequests(value: unknown): SessionMergeRequest[] {
  if (!Array.isArray(value)) return []
  const result: SessionMergeRequest[] = []
  for (const entry of value) {
    if (!isObject(entry)) continue
    const url = str(entry.url)
    if (url === null || !/^https?:\/\//i.test(url)) continue
    result.push({ url, number: num(entry.prNumber) })
  }
  return result
}

function parseRecord(text: string): Parsed<RecordSlim> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, code: UNREADABLE }
  }
  if (!isObject(raw)) return { ok: false, code: UNKNOWN_SHAPE }
  const sessionId = str(raw.sessionId)
  const cwd = str(raw.cwd)
  if (sessionId === null || cwd === null) return { ok: false, code: UNKNOWN_SHAPE }
  const summary = isObject(raw.postTurnSummary) ? raw.postTurnSummary : null
  return {
    ok: true,
    value: {
      sessionId,
      cliSessionId: str(raw.cliSessionId),
      title: str(raw.title) ?? basename(cwd),
      cwd,
      worktreePath: str(raw.worktreePath),
      branch: str(raw.branch),
      archived: raw.isArchived === true,
      statusCategory: summary ? str(summary.status_category) : null,
      lastActivityAt: num(raw.lastActivityAt) ?? 0,
      mergeRequests: parseMergeRequests(raw.prs)
    }
  }
}

function parsePid(text: string, fileName: string): Parsed<PidSlim> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, code: UNREADABLE }
  }
  if (!isObject(raw)) return { ok: false, code: UNKNOWN_SHAPE }
  const fromName = Number.parseInt(fileName, 10)
  const pid = num(raw.pid) ?? (Number.isInteger(fromName) ? fromName : null)
  const sessionId = str(raw.sessionId)
  if (pid === null || sessionId === null) return { ok: false, code: UNKNOWN_SHAPE }
  return {
    ok: true,
    value: {
      pid,
      sessionId,
      hostSessionId: str(raw.hostSessionId),
      cwd: str(raw.cwd),
      name: str(raw.name),
      status: str(raw.status),
      startedAt: num(raw.updatedAt) ?? num(raw.startedAt) ?? 0
    }
  }
}

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function listDir(dir: string): Promise<string[] | null> {
  try {
    return await readdir(dir)
  } catch {
    return null
  }
}

function deriveState(
  pid: PidSlim | null,
  category: string | null
): { state: SessionState; stateDetail: SessionStateDetail } {
  if (pid?.status === 'busy') return { state: 'running', stateDetail: 'busy' }
  if (pid?.status === 'waiting') return { state: 'waiting', stateDetail: 'awaiting-input' }
  if (category === 'blocked') return { state: 'waiting', stateDetail: 'blocked' }
  if (category === 'review_ready') return { state: 'waiting', stateDetail: 'review-ready' }
  return { state: 'idle', stateDetail: null }
}

export function createSessionReader(options: SessionReaderOptions = {}): {
  read(): Promise<SessionsRead>
} {
  const home = options.home ?? homedir()
  const isAlive = options.isAlive ?? defaultIsAlive
  const now = options.now ?? Date.now
  const storeRoot = join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions')
  const pidDir = join(home, '.claude', 'sessions')

  const recordCache = new Map<string, CacheEntry<RecordSlim>>()
  const pidCache = new Map<string, CacheEntry<PidSlim>>()

  async function load<T>(
    path: string,
    cache: Map<string, CacheEntry<T>>,
    parse: (text: string) => Parsed<T>
  ): Promise<Parsed<T> | null> {
    try {
      const info = await stat(path)
      const hit = cache.get(path)
      if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit.parsed
      const parsed = parse(await readFile(path, 'utf8'))
      cache.set(path, { mtimeMs: info.mtimeMs, size: info.size, parsed })
      return parsed
    } catch {
      // Removed or unreadable between listing and reading.
      cache.delete(path)
      return null
    }
  }

  async function read(): Promise<SessionsRead> {
    const warnings: string[] = []
    const records: RecordSlim[] = []
    const tombstones = new Set<string>()
    const seenRecordPaths = new Set<string>()
    const seenPidPaths = new Set<string>()

    // Desktop store: <accountId>/<orgId>/local_<uuid>.json
    const accounts = await listDir(storeRoot)
    const storeFound = accounts !== null
    for (const account of accounts ?? []) {
      const orgs = await listDir(join(storeRoot, account))
      for (const org of orgs ?? []) {
        const dir = join(storeRoot, account, org)
        const files = await listDir(dir)
        for (const file of files ?? []) {
          if (file.startsWith('deleted_')) {
            tombstones.add(`local_${file.slice('deleted_'.length)}`)
          } else if (file.startsWith('local_') && file.endsWith('.json')) {
            const path = join(dir, file)
            seenRecordPaths.add(path)
            const parsed = await load(path, recordCache, parseRecord)
            if (parsed === null) warnings.push(UNREADABLE)
            else if (parsed.ok) records.push(parsed.value)
            else warnings.push(parsed.code)
          }
        }
      }
    }

    // Pid files of live processes.
    const livePids: PidSlim[] = []
    for (const file of (await listDir(pidDir)) ?? []) {
      if (!/^\d+\.json$/.test(file)) continue
      const path = join(pidDir, file)
      seenPidPaths.add(path)
      const parsed = await load(path, pidCache, (text) => parsePid(text, file))
      if (parsed === null) continue
      if (!parsed.ok) warnings.push(parsed.code)
      else if (isAlive(parsed.value.pid)) livePids.push(parsed.value)
    }

    for (const path of recordCache.keys()) if (!seenRecordPaths.has(path)) recordCache.delete(path)
    for (const path of pidCache.keys()) if (!seenPidPaths.has(path)) pidCache.delete(path)

    // Join pid files to records: hostSessionId first, then the transcript id.
    const byHost = new Map<string, PidSlim>()
    const byCli = new Map<string, PidSlim>()
    for (const pid of livePids) {
      if (pid.hostSessionId !== null) byHost.set(pid.hostSessionId, pid)
      byCli.set(pid.sessionId, pid)
    }
    const knownRecordIds = new Set<string>()
    const knownCliIds = new Set<string>()
    for (const record of records) {
      knownRecordIds.add(record.sessionId)
      if (record.cliSessionId !== null) knownCliIds.add(record.cliSessionId)
    }

    const sessions: OpenSession[] = []
    for (const record of records) {
      if (record.archived || tombstones.has(record.sessionId)) continue
      const pid =
        byHost.get(record.sessionId) ??
        (record.cliSessionId !== null ? byCli.get(record.cliSessionId) : undefined) ??
        null
      sessions.push({
        id: record.sessionId,
        cliSessionId: record.cliSessionId ?? pid?.sessionId ?? null,
        source: 'desktop',
        title: record.title,
        cwd: record.cwd,
        worktreePath: record.worktreePath,
        branch: record.branch,
        ...deriveState(pid, record.statusCategory),
        live: pid !== null,
        lastActivityAt: record.lastActivityAt,
        mergeRequests: record.mergeRequests
      })
    }

    for (const pid of livePids) {
      if (pid.hostSessionId !== null && knownRecordIds.has(pid.hostSessionId)) continue
      if (knownCliIds.has(pid.sessionId)) continue
      // Only here is the folder needed: a session with a record takes it from the record.
      if (pid.cwd === null) {
        warnings.push(UNKNOWN_SHAPE)
        continue
      }
      sessions.push({
        id: `cli_${pid.sessionId}`,
        cliSessionId: pid.sessionId,
        source: 'cli',
        title: pid.name ?? basename(pid.cwd),
        cwd: pid.cwd,
        worktreePath: null,
        branch: null,
        ...deriveState(pid, null),
        live: true,
        lastActivityAt: pid.startedAt,
        mergeRequests: []
      })
    }

    sessions.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    return { sessions, readAt: now(), storeFound, warnings }
  }

  return { read }
}
