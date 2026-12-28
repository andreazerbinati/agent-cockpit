import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCloudSessionReader, isCacheKey, readCache } from './index'
import { unsnappy } from './snappy'
import { logFile, storedValue, storeKey, tableFile } from './testing'

const KEY = storeKey('react-query-cache')
const UPDATED = Date.parse('2026-12-27T10:38:18.811Z')

function cloudSession(id: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'session',
    id: `session_${id}`,
    title: `Title ${id}`,
    session_status: 'idle',
    lifecycle_status: 'active',
    environment_kind: 'anthropic_cloud',
    worker_status: 'idle',
    connection_status: 'disconnected',
    status_bucket: 'completed',
    updated_at: '2026-12-27T10:38:18.811145Z',
    session_context: {
      sources: [{ type: 'git_repository', url: 'https://github.com/acme/App' }],
      outcomes: [{ type: 'git_repository', git_info: { type: 'github', repo: 'acme/App', branches: ['claude/feat'] } }],
      secret: 'must-not-leak'
    },
    post_turn_summary: { status_category: 'completed' },
    ...fields
  }
}

function listQuery(data: unknown[], o: { at?: number; org?: string; statuses?: string[]; more?: boolean } = {}): unknown {
  return {
    queryKey: ['sessions_api_list_sessions', { orgUuid: o.org ?? 'org', statuses: o.statuses ?? ['active', 'paused'] }],
    state: { dataUpdatedAt: o.at ?? 1000, data: { pages: [{ data, has_more: o.more ?? false }], pageParams: [null] } }
  }
}

const cacheOf = (...queries: unknown[]): unknown => ({
  clientState: { queries: [{ queryKey: ['something-else'], state: { data: 'private' } }, ...queries] }
})

describe('readCache', () => {
  it('keeps only the fields of the model', () => {
    const { sessions, cloud, warnings } = readCache(cacheOf(listQuery([cloudSession('a')])))
    expect(sessions).toEqual([
      {
        id: 'session_a',
        cliSessionId: null,
        source: 'cloud',
        title: 'Title a',
        cwd: null,
        worktreePath: null,
        repository: 'github.com/acme/App',
        branch: 'claude/feat',
        lastPlace: null,
        state: 'idle',
        stateDetail: null,
        live: false,
        lastActivityAt: UPDATED,
        mergeRequests: [],
        subagents: []
      }
    ])
    expect(cloud).toEqual({ state: 'read', readAt: 1000, partial: false })
    expect(warnings).toEqual([])
  })

  it.each([
    [{ worker_status: 'running' }, 'running', 'busy'],
    [{ worker_status: 'requires_action' }, 'waiting', 'awaiting-input'],
    [{ post_turn_summary: { status_category: 'need_input' } }, 'waiting', 'blocked'],
    [{ post_turn_summary: { status_category: 'blocked' } }, 'waiting', 'blocked'],
    [{ post_turn_summary: { status_category: 'review_ready' } }, 'waiting', 'review-ready'],
    [{ post_turn_summary: null, status_bucket: 'review_ready' }, 'waiting', 'review-ready'],
    [{}, 'idle', null]
  ])('derives the state from %j', (fields, state, stateDetail) => {
    const [session] = readCache(cacheOf(listQuery([cloudSession('a', fields)]))).sessions
    expect(session).toMatchObject({ state, stateDetail })
  })

  it('leaves out archived sessions and the local ones shown by Remote Control', () => {
    const { sessions, warnings } = readCache(
      cacheOf(
        listQuery([
          cloudSession('a', { session_status: 'archived' }),
          cloudSession('b', { environment_kind: 'bridge' }),
          cloudSession('c')
        ])
      )
    )
    expect(sessions.map((s) => s.id)).toEqual(['session_c'])
    expect(warnings).toEqual([])
  })

  it('takes the newest list of each organization and ignores a list of archived sessions', () => {
    const { sessions, cloud } = readCache(
      cacheOf(
        listQuery([cloudSession('old')], { at: 1000 }),
        listQuery([cloudSession('new')], { at: 3000 }),
        listQuery([cloudSession('other')], { at: 2000, org: 'org2' }),
        listQuery([cloudSession('gone')], { at: 9000, statuses: ['archived'] })
      )
    )
    expect(sessions.map((s) => s.id)).toEqual(['session_new', 'session_other'])
    expect(cloud.readAt).toBe(2000)
  })

  it('counts a session it cannot use and keeps the others', () => {
    const { sessions, warnings } = readCache(
      cacheOf(listQuery([cloudSession('a', { id: '../x' }), 'text', cloudSession('b', { updated_at: 5 }), cloudSession('c')]))
    )
    expect(sessions.map((s) => s.id)).toEqual(['session_c'])
    expect(warnings).toEqual(Array(3).fill('unknown-record-shape'))
  })

  it('shows a session without a repository, and tells an empty list from a missing one', () => {
    const [session] = readCache(cacheOf(listQuery([cloudSession('a', { session_context: null })]))).sessions
    expect(session).toMatchObject({ repository: null, branch: null })
    expect(readCache(cacheOf(listQuery([]))).cloud.state).toBe('read')
    expect(readCache(cacheOf()).cloud.state).toBe('absent')
  })

  it('says when the list is cut', () => {
    expect(readCache(cacheOf(listQuery([cloudSession('a')], { more: true }))).cloud.partial).toBe(true)
  })

  it('throws on a shape it does not know', () => {
    expect(() => readCache({})).toThrow()
    expect(() => readCache(cacheOf({ queryKey: ['sessions_api_list_sessions'], state: { data: [] } }))).toThrow()
  })
})

describe('isCacheKey', () => {
  it('accepts the key in the values of a store only', () => {
    expect(isCacheKey(KEY)).toBe(true)
    expect(isCacheKey(storeKey('react-query-cache', 2))).toBe(false)
    expect(isCacheKey(storeKey('react-query-cache:apart'))).toBe(false)
    expect(isCacheKey(storeKey('react-query-cachf'))).toBe(false)
    expect(isCacheKey(Buffer.alloc(0))).toBe(false)
  })
})

describe('unsnappy', () => {
  it('expands copies, also the ones that overlap what they write', () => {
    // "ab", then 6 bytes from 2 back, with a 1-byte and a 2-byte offset.
    expect(unsnappy(Buffer.from([8, 4, 97, 98, 0b01001, 2])).toString()).toBe('abababab')
    expect(unsnappy(Buffer.from([8, 4, 97, 98, 0b10110, 2, 0])).toString()).toBe('abababab')
  })

  it('rejects damaged input', () => {
    expect(() => unsnappy(Buffer.from([8, 4, 97, 98]))).toThrow()
    expect(() => unsnappy(Buffer.from([8, 4, 97, 98, 0b01001, 3]))).toThrow()
  })
})

describe('cloud session reader', () => {
  let home: string
  let dir: string

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'cockpit-cloud-'))
    dir = join(home, 'Library/Application Support/Claude/IndexedDB/https_claude.ai_0.indexeddb.leveldb')
    await mkdir(dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  const value = (id: string, compress = true): Buffer =>
    storedValue(cacheOf(listQuery([cloudSession(id, { note: 'x'.repeat(100_000) })])), compress)
  const ids = async (reader = createCloudSessionReader({ home })): Promise<string[]> =>
    (await reader.read()).sessions.map((s) => s.id)

  it('reads the newest write of the log, over several blocks', async () => {
    const other = { key: storeKey('other'), value: Buffer.from('x') }
    await writeFile(
      join(dir, '000002.log'),
      logFile([
        { sequence: 10, writes: [other, { key: KEY, value: value('old') }] },
        { sequence: 12, writes: [{ key: KEY, value: value('new', false) }, other] }
      ])
    )
    expect(await ids()).toEqual(['session_new'])
  })

  it('ignores a write that is still being written', async () => {
    const whole = logFile([
      { sequence: 1, writes: [{ key: KEY, value: value('a') }] },
      { sequence: 2, writes: [{ key: KEY, value: value('b') }] }
    ])
    await writeFile(join(dir, '000002.log'), whole.subarray(0, -500))
    expect(await ids()).toEqual(['session_a'])
  })

  it('reads the tables when the log does not have the key, by sequence number and not by name', async () => {
    await writeFile(join(dir, '000001.ldb'), tableFile([{ key: KEY, value: value('new'), sequence: 9 }]))
    await writeFile(join(dir, '000003.ldb'), tableFile([{ key: KEY, value: value('old'), sequence: 5 }]))
    await writeFile(join(dir, '000004.log'), logFile([]))
    const reader = createCloudSessionReader({ home })
    expect(await ids(reader)).toEqual(['session_new'])
    await writeFile(join(dir, '000004.log'), logFile([{ sequence: 20, writes: [{ key: KEY, value: value('newest') }] }]))
    expect(await ids(reader)).toEqual(['session_newest'])
  })

  it('has no list when the database is missing or the key was deleted', async () => {
    await writeFile(join(dir, '000001.ldb'), tableFile([{ key: KEY, value: value('a'), sequence: 1 }]))
    await writeFile(join(dir, '000002.log'), logFile([{ sequence: 2, writes: [{ key: KEY, value: null }] }]))
    expect((await createCloudSessionReader({ home }).read()).cloud.state).toBe('absent')
    await rm(dir, { recursive: true })
    expect((await createCloudSessionReader({ home }).read()).cloud.state).toBe('absent')
  })

  it('keeps the last good read when the format changes, and says so', async () => {
    const log = join(dir, '000002.log')
    await writeFile(log, logFile([{ sequence: 1, writes: [{ key: KEY, value: value('a') }] }]))
    const reader = createCloudSessionReader({ home })
    await reader.read()
    await writeFile(log, logFile([{ sequence: 2, writes: [{ key: KEY, value: Buffer.from([1, 0xff, 0x11, 1, 9, 9]) }] }]))
    const result = await reader.read()
    expect(result.cloud).toEqual({ state: 'unreadable', readAt: 1000, partial: false })
    expect(result.sessions.map((s) => s.id)).toEqual(['session_a'])
    expect((await createCloudSessionReader({ home }).read()).sessions).toEqual([])
  })
})
