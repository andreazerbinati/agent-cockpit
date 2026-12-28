import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type {
  Millis,
  OpenSession,
  SessionMergeRequest,
  SessionState,
  SessionStateDetail,
  SessionsRead,
  Subagent
} from '@shared/model'
import { createCloudSessionReader } from './cloud'
import {
  isObject,
  listDir,
  loadCached,
  num,
  pruneCache,
  str,
  UNKNOWN_SHAPE,
  UNREADABLE,
  type FileCache,
  type Parsed
} from './files'
import { createSubagentReader } from './subagents'
import { createPlaceReader, createTranscriptLocator } from './transcripts'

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
  /** The folder the session was started in; `cwd` differs once the session has moved. */
  originCwd: string | null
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
  /** When the process started; null when the pid file does not say. */
  processStartedAt: Millis | null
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
      originCwd: str(raw.originCwd),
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
      startedAt: num(raw.updatedAt) ?? num(raw.startedAt) ?? 0,
      processStartedAt: num(raw.startedAt)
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

  const recordCache: FileCache<RecordSlim> = new Map()
  const pidCache: FileCache<PidSlim> = new Map()
  const locator = createTranscriptLocator(home)
  const subagentReader = createSubagentReader(locator)
  const placeReader = createPlaceReader(locator)
  const cloudReader = createCloudSessionReader({ home })

  /** The subagents running in a live process; none when reading them fails. */
  async function subagentsOf(pid: PidSlim, cwds: (string | null)[], warnings: string[]): Promise<Subagent[]> {
    try {
      return await subagentReader.read(
        {
          cliSessionId: pid.sessionId,
          cwds: cwds.filter((cwd): cwd is string => cwd !== null),
          processStartedAt: pid.processStartedAt
        },
        warnings
      )
    } catch {
      return []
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
            const parsed = await loadCached(path, recordCache, parseRecord)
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
      const parsed = await loadCached(path, pidCache, (text) => parsePid(text, file))
      if (parsed === null) continue
      if (!parsed.ok) warnings.push(parsed.code)
      else if (isAlive(parsed.value.pid)) livePids.push(parsed.value)
    }

    pruneCache(recordCache, seenRecordPaths)
    pruneCache(pidCache, seenPidPaths)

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
      const cliSessionId = record.cliSessionId ?? pid?.sessionId ?? null
      const cwds = [record.cwd, record.originCwd, record.worktreePath].filter((cwd): cwd is string => cwd !== null)
      sessions.push({
        id: record.sessionId,
        cliSessionId,
        source: 'desktop',
        title: record.title,
        cwd: record.cwd,
        worktreePath: record.worktreePath,
        repository: null,
        branch: record.branch,
        lastPlace:
          cliSessionId === null
            ? null
            : await placeReader.read({ cliSessionId, cwds, activity: record.lastActivityAt }),
        ...deriveState(pid, record.statusCategory),
        live: pid !== null,
        lastActivityAt: record.lastActivityAt,
        mergeRequests: record.mergeRequests,
        subagents: pid === null ? [] : await subagentsOf(pid, [pid.cwd, record.cwd, record.originCwd], warnings)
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
        repository: null,
        branch: null,
        lastPlace: await placeReader.read({ cliSessionId: pid.sessionId, cwds: [pid.cwd], activity: pid.startedAt }),
        ...deriveState(pid, null),
        live: true,
        lastActivityAt: pid.startedAt,
        mergeRequests: [],
        subagents: await subagentsOf(pid, [pid.cwd], warnings)
      })
    }
    subagentReader.endRead()
    placeReader.endRead()
    locator.endRead()

    const cloudRead = await cloudReader.read()
    sessions.push(...cloudRead.sessions)
    warnings.push(...cloudRead.warnings)

    sessions.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    return { sessions, readAt: now(), storeFound, warnings, cloud: cloudRead.cloud }
  }

  return { read }
}
