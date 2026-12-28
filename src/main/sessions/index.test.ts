import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { logFile, storedValue, storeKey } from './cloud/testing'
import { createSessionReader } from './index'

let home: string
let storeDir: string
let pidDir: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cockpit-sessions-'))
  storeDir = join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acc', 'org')
  pidDir = join(home, '.claude', 'sessions')
  await mkdir(storeDir, { recursive: true })
  await mkdir(pidDir, { recursive: true })
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function record(id: string, fields: Record<string, unknown> = {}): Promise<string> {
  const path = join(storeDir, `${id}.json`)
  await writeFile(
    path,
    JSON.stringify({
      sessionId: id,
      cliSessionId: `cli-of-${id}`,
      cwd: '/work/project',
      title: `Title ${id}`,
      lastActivityAt: 1000,
      isArchived: false,
      remoteMcpServersConfig: { secret: 'must-not-leak' },
      ...fields
    })
  )
  return path
}

async function pidFile(pid: number, fields: Record<string, unknown> = {}): Promise<string> {
  const path = join(pidDir, `${pid}.json`)
  await writeFile(
    path,
    JSON.stringify({ pid, sessionId: `cli-uuid-${pid}`, cwd: '/work/cli', status: 'idle', ...fields })
  )
  return path
}

const alive = (pids: number[]) => (pid: number) => pids.includes(pid)

describe('session reader', () => {
  it('returns open records and skips archived ones', async () => {
    await record('local_a')
    await record('local_b', { isArchived: true })
    const result = await createSessionReader({ home }).read()
    expect(result.storeFound).toBe(true)
    expect(result.sessions.map((s) => s.id)).toEqual(['local_a'])
    expect(result.sessions[0]).toMatchObject({
      source: 'desktop',
      cliSessionId: 'cli-of-local_a',
      state: 'idle',
      stateDetail: null,
      live: false,
      worktreePath: null,
      branch: null,
      mergeRequests: []
    })
    expect(JSON.stringify(result)).not.toContain('must-not-leak')
  })

  it('skips records with a deleted tombstone', async () => {
    await record('local_a')
    await writeFile(join(storeDir, 'deleted_a'), '1700000000000')
    expect((await createSessionReader({ home }).read()).sessions).toEqual([])
  })

  describe('state', () => {
    it('busy pid file means running', async () => {
      await record('local_a')
      await pidFile(10, { hostSessionId: 'local_a', status: 'busy' })
      const [s] = (await createSessionReader({ home, isAlive: alive([10]) }).read()).sessions
      expect(s).toMatchObject({ state: 'running', stateDetail: 'busy', live: true })
    })

    it('waiting pid file means waiting for input and wins over a summary', async () => {
      await record('local_a', { postTurnSummary: { status_category: 'blocked' } })
      await pidFile(10, { hostSessionId: 'local_a', status: 'waiting' })
      const [s] = (await createSessionReader({ home, isAlive: alive([10]) }).read()).sessions
      expect(s).toMatchObject({ state: 'waiting', stateDetail: 'awaiting-input' })
    })

    it('busy wins over a blocked summary', async () => {
      await record('local_a', { postTurnSummary: { status_category: 'blocked' } })
      await pidFile(10, { hostSessionId: 'local_a', status: 'busy' })
      const [s] = (await createSessionReader({ home, isAlive: alive([10]) }).read()).sessions
      expect(s?.state).toBe('running')
    })

    it('blocked summary means waiting', async () => {
      await record('local_a', { postTurnSummary: { status_category: 'blocked' } })
      const [s] = (await createSessionReader({ home }).read()).sessions
      expect(s).toMatchObject({ state: 'waiting', stateDetail: 'blocked', live: false })
    })

    it('review_ready summary means waiting', async () => {
      await record('local_a', { postTurnSummary: { status_category: 'review_ready' } })
      const [s] = (await createSessionReader({ home }).read()).sessions
      expect(s).toMatchObject({ state: 'waiting', stateDetail: 'review-ready' })
    })

    it('anything else is idle', async () => {
      await record('local_a', { postTurnSummary: { status_category: 'completed' } })
      await pidFile(10, { hostSessionId: 'local_a', status: 'idle' })
      const [s] = (await createSessionReader({ home, isAlive: alive([10]) }).read()).sessions
      expect(s).toMatchObject({ state: 'idle', stateDetail: null, live: true })
    })

    it('ignores the pid file of a dead process', async () => {
      await record('local_a')
      await pidFile(10, { hostSessionId: 'local_a', status: 'busy' })
      const [s] = (await createSessionReader({ home, isAlive: alive([]) }).read()).sessions
      expect(s).toMatchObject({ state: 'idle', live: false })
    })
  })

  it('joins a pid file to a record through the transcript id', async () => {
    await record('local_a')
    await pidFile(10, { sessionId: 'cli-of-local_a', status: 'busy' })
    const { sessions } = await createSessionReader({ home, isAlive: alive([10]) }).read()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.state).toBe('running')
  })

  it('adds a live pid file without a record as a CLI session', async () => {
    await pidFile(11, { name: 'my cli', status: 'busy' })
    await pidFile(12, { cwd: '/work/other-dir' })
    await pidFile(13)
    const { sessions } = await createSessionReader({ home, isAlive: alive([11, 12]) }).read()
    const byId = new Map(sessions.map((s) => [s.id, s]))
    expect([...byId.keys()].sort()).toEqual(['cli_cli-uuid-11', 'cli_cli-uuid-12'])
    expect(byId.get('cli_cli-uuid-11')).toMatchObject({
      source: 'cli',
      title: 'my cli',
      cwd: '/work/cli',
      state: 'running',
      live: true,
      cliSessionId: 'cli-uuid-11'
    })
    expect(byId.get('cli_cli-uuid-12')?.title).toBe('other-dir')
  })

  it('does not turn the pid file of an archived desktop session into a CLI session', async () => {
    await record('local_a', { isArchived: true })
    await pidFile(10, { hostSessionId: 'local_a' })
    expect((await createSessionReader({ home, isAlive: alive([10]) }).read()).sessions).toEqual([])
  })

  it('tolerates missing optional fields and reads worktree, branch and merge requests', async () => {
    await record('local_min', { title: undefined, lastActivityAt: undefined, cliSessionId: undefined })
    await record('local_full', {
      worktreePath: '/work/wt',
      branch: 'feat/x',
      prs: [
        { url: 'https://host/mr/7', prNumber: 7, state: 'open' },
        { url: 'https://host/mr/8' },
        { url: 'ftp://nope', prNumber: 9 },
        { prNumber: 10 },
        'junk'
      ]
    })
    const { sessions } = await createSessionReader({ home }).read()
    const min = sessions.find((s) => s.id === 'local_min')
    expect(min).toMatchObject({ title: 'project', lastActivityAt: 0, cliSessionId: null })
    const full = sessions.find((s) => s.id === 'local_full')
    expect(full).toMatchObject({ worktreePath: '/work/wt', branch: 'feat/x' })
    expect(full?.mergeRequests).toEqual([
      { url: 'https://host/mr/7', number: 7 },
      { url: 'https://host/mr/8', number: null }
    ])
  })

  it('reads the last folder and branch from the transcript, and none of its text', async () => {
    await record('local_a')
    await record('local_none')
    await pidFile(11)
    const lines = (branch: string) =>
      `${JSON.stringify({ message: 'must-not-leak', cwd: '/work/project/src', gitBranch: branch })}\n`
    const dir = join(home, '.claude', 'projects', '-work-project')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'cli-of-local_a.jsonl'), lines('main') + lines('feat/x'))
    await writeFile(join(dir, 'cli-uuid-11.jsonl'), lines('feat/cli'))
    const result = await createSessionReader({ home, isAlive: alive([11]) }).read()
    const placeOf = (id: string) => result.sessions.find((s) => s.id === id)?.lastPlace
    expect(placeOf('local_a')).toEqual({ cwd: '/work/project/src', branch: 'feat/x' })
    expect(placeOf('cli_cli-uuid-11')).toEqual({ cwd: '/work/project/src', branch: 'feat/cli' })
    expect(placeOf('local_none')).toBeNull()
    expect(JSON.stringify(result)).not.toContain('must-not-leak')
  })

  it('skips corrupt and malformed records with a warning code', async () => {
    await record('local_ok')
    await writeFile(join(storeDir, 'local_bad.json'), '{not json')
    await writeFile(join(storeDir, 'local_nocwd.json'), JSON.stringify({ sessionId: 'local_nocwd' }))
    await writeFile(join(storeDir, 'local_array.json'), '[]')
    const result = await createSessionReader({ home }).read()
    expect(result.sessions.map((s) => s.id)).toEqual(['local_ok'])
    expect(result.warnings.sort()).toEqual([
      'unknown-record-shape',
      'unknown-record-shape',
      'unreadable-record'
    ])
  })

  it('counts a pid file without a folder as skipped only when its session has no record', async () => {
    await record('local_a')
    await record('local_b')
    await pidFile(10, { hostSessionId: 'local_a', cwd: undefined })
    await pidFile(11, { sessionId: 'cli-of-local_b', cwd: undefined })
    await pidFile(12, { cwd: undefined })
    const result = await createSessionReader({ home, isAlive: alive([10, 11, 12]) }).read()
    expect(result.sessions.map((s) => [s.id, s.live]).sort()).toEqual([
      ['local_a', true],
      ['local_b', true]
    ])
    expect(result.warnings).toEqual(['unknown-record-shape'])
  })

  it('reports a missing store without throwing', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'cockpit-empty-'))
    try {
      const result = await createSessionReader({ home: empty, now: () => 5 }).read()
      expect(result).toEqual({
        sessions: [],
        readAt: 5,
        storeFound: false,
        warnings: [],
        cloud: { state: 'absent', readAt: null, partial: false }
      })
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('adds the cloud sessions of the cache of the app', async () => {
    await record('local_a', { lastActivityAt: 5 })
    const dir = join(home, 'Library/Application Support/Claude/IndexedDB/https_claude.ai_0.indexeddb.leveldb')
    await mkdir(dir, { recursive: true })
    const page = { data: [{ id: 'session_1', title: 'Cloud', updated_at: '1970-01-01T00:00:00.009Z' }, {}], has_more: false }
    const query = {
      queryKey: ['sessions_api_list_sessions', {}],
      state: { dataUpdatedAt: 7, data: { pages: [page] } }
    }
    const value = storedValue({ clientState: { queries: [query] } })
    const log = logFile([{ sequence: 1, writes: [{ key: storeKey('react-query-cache'), value }] }])
    await writeFile(join(dir, '000001.log'), log)
    const result = await createSessionReader({ home }).read()
    expect(result.sessions.map((s) => [s.id, s.source])).toEqual([
      ['session_1', 'cloud'],
      ['local_a', 'desktop']
    ])
    expect(result.cloud).toEqual({ state: 'read', readAt: 7, partial: false })
    expect(result.warnings).toEqual(['unknown-record-shape'])
  })

  it('sorts by last activity, newest first', async () => {
    await record('local_old', { lastActivityAt: 1 })
    await record('local_new', { lastActivityAt: 3 })
    await record('local_mid', { lastActivityAt: 2 })
    const { sessions } = await createSessionReader({ home }).read()
    expect(sessions.map((s) => s.id)).toEqual(['local_new', 'local_mid', 'local_old'])
  })

  describe('cache', () => {
    it('does not re-read an unchanged file and re-reads a changed one', async () => {
      const path = await record('local_a', { title: 'AAAA' })
      const fixed = new Date(1_700_000_000_000)
      await utimes(path, fixed, fixed)
      const before = await stat(path)
      const reader = createSessionReader({ home })
      expect((await reader.read()).sessions[0]?.title).toBe('AAAA')

      // Same size and mtime, different content: a cache hit keeps the old value.
      const raw = JSON.stringify({ sessionId: 'local_a', cwd: '/work/project', title: 'BBBB' })
      const padded = raw.padEnd(before.size, ' ')
      expect(padded.length).toBe(before.size)
      await writeFile(path, padded)
      await utimes(path, fixed, fixed)
      expect((await reader.read()).sessions[0]?.title).toBe('AAAA')

      // A different mtime invalidates the entry.
      const later = new Date(fixed.getTime() + 5000)
      await utimes(path, later, later)
      expect((await reader.read()).sessions[0]?.title).toBe('BBBB')
    })

    it('drops removed files', async () => {
      const path = await record('local_a')
      const reader = createSessionReader({ home })
      await reader.read()
      await rm(path)
      expect((await reader.read()).sessions).toEqual([])
    })
  })
})
