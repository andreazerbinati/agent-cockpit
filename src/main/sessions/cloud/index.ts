// The Claude Code sessions that run in the cloud. The Claude desktop app keeps the list it last read in a
// cache of its web page (IndexedDB, stored in LevelDB files); this reads the list from there, without the
// network and without the app's credentials. The cache is internal to the app and undocumented: see "The
// cloud sessions" in README.md. It also holds data of other parts of the app: only the session list is used.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deserialize } from 'node:v8'
import { repositoryOf } from '@shared/forge'
import type { CloudRead, OpenSession, SessionState, SessionStateDetail } from '@shared/model'
import { isObject, str, UNKNOWN_SHAPE } from '../files'
import { createNewestValueReader } from './leveldb'
import { unsnappy } from './snappy'
import { readVarint } from './varint'

export interface CloudSessionReaderOptions {
  home?: string
}

export interface CloudSessionsRead {
  sessions: OpenSession[]
  cloud: CloudRead
  /** One code per session left out because of its format. */
  warnings: string[]
}

const CACHE_KEY = 'react-query-cache'
const LIST_QUERY = 'sessions_api_list_sessions'
const SESSION_ID = /^session_[A-Za-z0-9]+$/
/** A session of this computer that Remote Control shows on the web: the desktop store already has it. */
const LOCAL_ENVIRONMENT = 'bridge'

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * True for the key of the cached value in an object store: a prefix with the ids of the database, of the
 * store and of the index (1 for the values), then the string as type, length and UTF-16 text.
 */
export function isCacheKey(key: Buffer): boolean {
  if (key.length < 4) return false
  const sizes = key.readUInt8(0)
  const beforeIndex = 1 + ((sizes >> 5) & 7) + 1 + ((sizes >> 2) & 7) + 1
  const indexSize = (sizes & 3) + 1
  const text = beforeIndex + indexSize
  if (key.length !== text + 2 + CACHE_KEY.length * 2) return false
  if (key.readUIntLE(beforeIndex, indexSize) !== 1) return false
  if (key.readUInt8(text) !== 1 || key.readUInt8(text + 1) !== CACHE_KEY.length) return false
  for (let i = 0; i < CACHE_KEY.length; i++) {
    if (key.readUInt16BE(text + 2 + i * 2) !== CACHE_KEY.charCodeAt(i)) return false
  }
  return true
}

/** The object behind a value of an object store: a version, then Chromium's envelope around V8's own format. */
export function decodeValue(stored: Buffer): unknown {
  const [, start] = readVarint(stored, 0)
  let bytes = stored.subarray(start)
  if (bytes[0] === 0xff && bytes[1] === 0x11) {
    // 2 is a compressed value; 1 is a value kept in a file of its own, which this cache never is.
    if (bytes[2] !== 2) throw new Error('value stored elsewhere')
    bytes = unsnappy(bytes.subarray(3))
  }
  // Envelope version, then since version 21 the position of a trailer: a tag and 12 bytes.
  if (bytes[0] !== 0xff) throw new Error('unknown value format')
  const [, afterVersion] = readVarint(bytes, 1)
  const at = bytes[afterVersion] === 0xfe ? afterVersion + 13 : afterVersion
  if (bytes[at] !== 0xff) throw new Error('unknown value format')
  return deserialize(bytes.subarray(at))
}

/** The state shown for a session, from what its machine does and from what its last turn ended with. */
function deriveState(raw: Record<string, unknown>): { state: SessionState; stateDetail: SessionStateDetail } {
  if (raw.worker_status === 'running') return { state: 'running', stateDetail: 'busy' }
  if (raw.worker_status === 'requires_action') return { state: 'waiting', stateDetail: 'awaiting-input' }
  const summary = isObject(raw.post_turn_summary) ? raw.post_turn_summary : {}
  const category = str(summary.status_category) ?? str(raw.status_bucket)
  if (category === 'blocked' || category === 'need_input') return { state: 'waiting', stateDetail: 'blocked' }
  if (category === 'review_ready') return { state: 'waiting', stateDetail: 'review-ready' }
  return { state: 'idle', stateDetail: null }
}

function isArchived(raw: Record<string, unknown>): boolean {
  return raw.session_status === 'archived' || raw.lifecycle_status === 'archived'
}

function toSession(raw: Record<string, unknown>): OpenSession | null {
  const id = str(raw.id)
  const updatedAt = Date.parse(str(raw.updated_at) ?? '')
  if (id === null || !SESSION_ID.test(id) || Number.isNaN(updatedAt)) return null
  const context = isObject(raw.session_context) ? raw.session_context : {}
  const source = list(context.sources).find((item) => isObject(item) && item.type === 'git_repository')
  const outcome = list(context.outcomes).find((item) => isObject(item) && item.type === 'git_repository')
  const git = isObject(outcome) && isObject(outcome.git_info) ? outcome.git_info : {}
  return {
    id,
    cliSessionId: null,
    source: 'cloud',
    title: str(raw.title) ?? 'Untitled session',
    cwd: null,
    worktreePath: null,
    repository: isObject(source) ? repositoryOf(str(source.url) ?? '') : null,
    branch: str(list(git.branches)[0]),
    lastPlace: null,
    ...deriveState(raw),
    live: raw.connection_status === 'connected',
    lastActivityAt: updatedAt,
    mergeRequests: [],
    subagents: []
  }
}

/** The newest session list of each organization among the cached queries. */
function sessionLists(cache: unknown): { updatedAt: number; pages: unknown[] }[] {
  const state = isObject(cache) && isObject(cache.clientState) ? cache.clientState : null
  if (state === null || !Array.isArray(state.queries)) throw new Error('unknown cache format')
  const newest = new Map<string, { updatedAt: number; pages: unknown[] }>()
  for (const query of state.queries) {
    if (!isObject(query) || !Array.isArray(query.queryKey) || query.queryKey[0] !== LIST_QUERY) continue
    const filter = isObject(query.queryKey[1]) ? query.queryKey[1] : {}
    // The app can also keep a list of the archived ones only.
    if (Array.isArray(filter.statuses) && !filter.statuses.includes('active')) continue
    const result = isObject(query.state) ? query.state : {}
    // Never answered yet.
    if (result.data === undefined) continue
    if (!isObject(result.data) || !Array.isArray(result.data.pages) || typeof result.dataUpdatedAt !== 'number') {
      throw new Error('unknown list format')
    }
    const organization = str(filter.orgUuid) ?? ''
    const held = newest.get(organization)
    if (held === undefined || held.updatedAt < result.dataUpdatedAt) {
      newest.set(organization, { updatedAt: result.dataUpdatedAt, pages: result.data.pages })
    }
  }
  return [...newest.values()]
}

/** The open cloud sessions of the decoded cache. Throws when the cache has a shape the cockpit does not know. */
export function readCache(cache: unknown): CloudSessionsRead {
  const lists = sessionLists(cache)
  if (lists.length === 0) return { sessions: [], cloud: { state: 'absent', readAt: null, partial: false }, warnings: [] }
  const sessions = new Map<string, OpenSession>()
  const warnings: string[] = []
  let partial = false
  for (const { pages } of lists) {
    for (const page of pages) {
      if (!isObject(page) || !Array.isArray(page.data)) throw new Error('unknown page format')
      for (const raw of page.data) {
        const session = isObject(raw) ? toSession(raw) : null
        if (session === null) warnings.push(UNKNOWN_SHAPE)
        else if (isObject(raw) && !isArchived(raw) && raw.environment_kind !== LOCAL_ENVIRONMENT) {
          sessions.set(session.id, session)
        }
      }
    }
    const last = pages.at(-1)
    if (isObject(last) && last.has_more === true) partial = true
  }
  return {
    sessions: [...sessions.values()],
    // The oldest list: nothing shown is older than this.
    cloud: { state: 'read', readAt: Math.min(...lists.map((item) => item.updatedAt)), partial },
    warnings
  }
}

export function createCloudSessionReader(options: CloudSessionReaderOptions = {}): {
  read(): Promise<CloudSessionsRead>
} {
  const home = options.home ?? homedir()
  const dir = join(
    home,
    ...['Library', 'Application Support', 'Claude', 'IndexedDB', 'https_claude.ai_0.indexeddb.leveldb']
  )
  const database = createNewestValueReader(dir, isCacheKey)
  let heldStamp: string | null = null
  let held: CloudSessionsRead | null = null

  async function readFresh(): Promise<CloudSessionsRead> {
    const stamp = await database.stamp()
    if (stamp !== null && stamp === heldStamp && held !== null) return held
    const value = stamp === null ? null : await database.read()
    const result =
      value === null
        ? { sessions: [], cloud: { state: 'absent' as const, readAt: null, partial: false }, warnings: [] }
        : readCache(decodeValue(value))
    heldStamp = stamp
    held = result
    return result
  }

  return {
    /** Never rejects: a cache that cannot be read keeps the sessions of the last good read, and says so. */
    async read() {
      try {
        // The app can delete a file between the listing and the read: the second attempt lists again.
        return await readFresh().catch(() => readFresh())
      } catch {
        return {
          sessions: held?.sessions ?? [],
          cloud: { state: 'unreadable', readAt: held?.cloud.readAt ?? null, partial: held?.cloud.partial ?? false },
          warnings: held?.warnings ?? []
        }
      }
    }
  }
}
