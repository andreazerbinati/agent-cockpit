import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGlab, mapMergeRequest, readMergeRequests } from './index'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fake-glab-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function raw(iid: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iid,
    state: 'merged',
    title: `Title ${iid}`,
    source_branch: `feature/${iid}`,
    target_branch: 'main',
    sha: 'abc123',
    draft: false,
    has_conflicts: false,
    detailed_merge_status: 'not_open',
    merged_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-02T10:00:00.000Z',
    web_url: `https://gitlab.example.com/g/p/-/merge_requests/${iid}`,
    ...extra,
  }
}

const page = (start: number, count: number): unknown[] =>
  Array.from({ length: count }, (_, i) => raw(start + i))

/** Writes an executable that prints canned pages by `page=N`, logs each call, and fails on `failOn`. */
async function fakeGlab(
  pages: Record<number, unknown[]>,
  failOn: number[] = [],
): Promise<{ path: string; log: string }> {
  const path = join(dir, 'glab')
  const log = join(dir, 'calls.log')
  const script = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
const n = Number(/[?&]page=(\\d+)/.exec(args[args.length - 1])[1])
const fail = ${JSON.stringify(failOn)}
if (fail.includes(n)) { process.stderr.write('401 Unauthorized glpat-ABCDEFGHIJKLMNOPQRSTUV\\nsecond line\\n'); process.exit(1) }
process.stdout.write(JSON.stringify(${JSON.stringify(pages)}[n] ?? []))
`
  await writeFile(path, script)
  await chmod(path, 0o755)
  return { path, log }
}

async function calls(log: string): Promise<string[]> {
  const { readFile } = await import('node:fs/promises')
  try {
    return (await readFile(log, 'utf8')).trim().split('\n')
  } catch {
    return []
  }
}

const ORIGIN = 'git@gitlab.example.com:group/sub/project.git'

describe('readMergeRequests', () => {
  it('reads full pages until a short page and passes hostname and encoded path', async () => {
    const f = await fakeGlab({
      1: page(1, 100),
      2: page(101, 100),
      3: page(201, 5),
      4: page(300, 100),
    })
    const result = await readMergeRequests(createGlab(f.path), ORIGIN, 1234)
    expect(result.error).toBeNull()
    expect(result.data?.partial).toBe(false)
    expect(result.data?.readAt).toBe(1234)
    expect(result.data?.mergeRequests).toHaveLength(205)
    const log = await calls(f.log)
    expect(log).toHaveLength(3)
    expect(log[0]).toBe(
      'api --hostname gitlab.example.com projects/group%2Fsub%2Fproject/merge_requests?state=all&per_page=100&order_by=updated_at&page=1',
    )
  })

  it('stops at the page limit', async () => {
    const f = await fakeGlab({
      1: page(1, 100),
      2: page(101, 100),
      3: page(201, 100),
    })
    const result = await readMergeRequests(createGlab(f.path), ORIGIN, 1, {
      pages: 2,
    })
    expect(result.data?.mergeRequests).toHaveLength(200)
    expect(await calls(f.log)).toHaveLength(2)
  })

  it('returns partial data when page 2 fails', async () => {
    const f = await fakeGlab({ 1: page(1, 100) }, [2])
    const result = await readMergeRequests(createGlab(f.path), ORIGIN, 1)
    expect(result.data?.partial).toBe(true)
    expect(result.data?.mergeRequests).toHaveLength(100)
    expect(result.error).toMatch(/^glab-failed: /)
  })

  it('returns null data and a sanitized error when page 1 fails', async () => {
    const f = await fakeGlab({}, [1])
    const result = await readMergeRequests(createGlab(f.path), ORIGIN, 1)
    expect(result.data).toBeNull()
    expect(result.error).toBe('glab-failed: 401 Unauthorized [redacted]')
    expect(await calls(f.log)).toHaveLength(1)
  })

  it('reports a missing glab binary', async () => {
    const result = await readMergeRequests(createGlab(join(dir, 'absent')), ORIGIN, 1)
    expect(result).toEqual({
      data: null,
      error: 'glab-missing: glab binary not found',
    })
  })

  it('never invokes glab for a non-GitLab origin', async () => {
    const f = await fakeGlab({ 1: page(1, 1) })
    for (const origin of ['git@github.com:a/b.git', 'https://bitbucket.org/a/b', 'garbage']) {
      expect(await readMergeRequests(createGlab(f.path), origin, 1)).toEqual({
        data: null,
        error: null,
      })
    }
    expect(await calls(f.log)).toHaveLength(0)
  })

  it('an empty first page is a successful empty read', async () => {
    const f = await fakeGlab({ 1: [] })
    const result = await readMergeRequests(createGlab(f.path), ORIGIN, 9)
    expect(result).toEqual({
      data: { readAt: 9, partial: false, mergeRequests: [] },
      error: null,
    })
  })
})

describe('mapMergeRequest', () => {
  it('maps and converts fields', () => {
    expect(
      mapMergeRequest(
        raw(7, {
          draft: true,
          has_conflicts: true,
          state: 'opened',
          merged_at: null,
        }),
      ),
    ).toEqual({
      iid: 7,
      state: 'opened',
      title: 'Title 7',
      sourceBranch: 'feature/7',
      targetBranch: 'main',
      sha: 'abc123',
      squashCommitSha: null,
      draft: true,
      hasConflicts: true,
      mergeStatus: 'not_open',
      mergedAt: null,
      updatedAt: Date.parse('2026-03-02T10:00:00.000Z'),
      webUrl: 'https://gitlab.example.com/g/p/-/merge_requests/7',
    })
  })
  it('reads the squash commit of a squashed merge request', () => {
    expect(mapMergeRequest(raw(1, { squash_commit_sha: 'def456' }))?.squashCommitSha).toBe('def456')
    expect(mapMergeRequest(raw(1, { squash_commit_sha: null }))?.squashCommitSha).toBeNull()
  })
  it('converts ISO dates with offsets to epoch milliseconds', () => {
    expect(mapMergeRequest(raw(1, { merged_at: '2026-03-01T12:00:00+02:00' }))?.mergedAt).toBe(
      Date.parse('2026-03-01T10:00:00Z'),
    )
  })
  it('tolerates null sha, null status, bad dates and missing flags', () => {
    const m = mapMergeRequest(
      raw(2, {
        sha: null,
        detailed_merge_status: null,
        updated_at: 'nope',
        draft: undefined,
        has_conflicts: undefined,
      }),
    )
    expect(m).toMatchObject({
      sha: null,
      mergeStatus: null,
      updatedAt: null,
      draft: false,
      hasConflicts: false,
    })
  })
  it('drops entries missing required fields or with an unknown state', () => {
    expect(mapMergeRequest(raw(3, { source_branch: undefined }))).toBeNull()
    expect(mapMergeRequest(raw(3, { state: 'weird' }))).toBeNull()
    expect(mapMergeRequest(null)).toBeNull()
  })
})
