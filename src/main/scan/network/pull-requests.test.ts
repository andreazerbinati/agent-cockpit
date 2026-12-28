import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGh, mapPullRequest, readPullRequests } from './index'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fake-gh-pulls-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const side = (ref: string, repository: string | null, sha = 'abc123'): Record<string, unknown> => ({
  ref,
  sha,
  repo: repository === null ? null : { full_name: repository }
})

function raw(number: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    state: 'closed',
    title: `Title ${number}`,
    draft: false,
    head: side(`feature/${number}`, 'owner/repo'),
    base: side('main', 'owner/repo', 'fff000'),
    merge_commit_sha: 'def456',
    merged_at: '2026-03-01T10:00:00Z',
    updated_at: '2026-03-02T10:00:00Z',
    html_url: `https://github.com/owner/repo/pull/${number}`,
    ...extra
  }
}

const fromFork = (number: number): Record<string, unknown> => raw(number, { head: side('patch-1', 'stranger/repo') })

const page = (start: number, count: number): unknown[] => Array.from({ length: count }, (_, i) => raw(start + i))

/** Writes an executable that prints canned pages by `page=N`, logs each call, and fails on `failOn`. */
async function fakeGh(pages: Record<number, unknown>, failOn: number[] = []): Promise<{ path: string; log: string }> {
  const path = join(dir, 'gh')
  const log = join(dir, 'calls.log')
  const script = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
const n = Number(/[?&]page=(\\d+)/.exec(args[args.length - 1])[1])
if (${JSON.stringify(failOn)}.includes(n)) { process.stderr.write('gh: Bad credentials (HTTP 401) ghp_abcdefghijklmnopqrstuvwxyz0123456789\\nsecond line\\n'); process.exit(1) }
const body = ${JSON.stringify(pages)}[n]
process.stdout.write(typeof body === 'string' ? body : JSON.stringify(body ?? []))
`
  await writeFile(path, script)
  await chmod(path, 0o755)
  return { path, log }
}

async function calls(log: string): Promise<string[]> {
  try {
    return (await readFile(log, 'utf8')).trim().split('\n')
  } catch {
    return []
  }
}

const ORIGIN = 'git@github.com:owner/repo.git'
const LISTING = 'repos/owner/repo/pulls?state=all&per_page=100&sort=updated&direction=desc&page='

describe('readPullRequests', () => {
  it('reads full pages until a short one, and nothing else', async () => {
    const f = await fakeGh({ 1: page(1, 100), 2: page(101, 100), 3: page(201, 5), 4: page(300, 100) })
    const result = await readPullRequests(createGh(f.path), ORIGIN, 1234)
    expect(result).toMatchObject({ error: null, data: { readAt: 1234, partial: false } })
    expect(result.data?.mergeRequests).toHaveLength(205)
    expect(await calls(f.log)).toEqual([1, 2, 3].map((n) => `api --hostname github.com --method GET ${LISTING}${n}`))
  })

  it('reads an https origin the same way', async () => {
    const f = await fakeGh({ 1: page(1, 2) })
    const result = await readPullRequests(createGh(f.path), 'https://github.com/owner/repo', 1)
    expect(result.data?.mergeRequests.map((mr) => mr.iid)).toEqual([1, 2])
  })

  it('counts the pull requests it leaves out when it decides whether a page is full', async () => {
    const full = [...page(1, 60), ...Array.from({ length: 40 }, (_, i) => fromFork(500 + i))]
    const f = await fakeGh({ 1: full, 2: page(61, 3) })
    const result = await readPullRequests(createGh(f.path), ORIGIN, 1)
    expect(result.data?.mergeRequests).toHaveLength(63)
    expect(await calls(f.log)).toHaveLength(2)
  })

  it('stops at the page limit', async () => {
    const f = await fakeGh({ 1: page(1, 100), 2: page(101, 100), 3: page(201, 100) })
    const result = await readPullRequests(createGh(f.path), ORIGIN, 1, { pages: 2 })
    expect(result).toMatchObject({ error: null, data: { partial: false } })
    expect(result.data?.mergeRequests).toHaveLength(200)
    expect(await calls(f.log)).toHaveLength(2)
  })

  it('reads at most ten pages', async () => {
    const pages = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, page(i * 100 + 1, 100)]))
    const f = await fakeGh(pages)
    const result = await readPullRequests(createGh(f.path), ORIGIN, 1)
    expect(result.data?.mergeRequests).toHaveLength(1000)
    expect(await calls(f.log)).toHaveLength(10)
  })

  it('returns partial data when page 2 fails', async () => {
    const f = await fakeGh({ 1: page(1, 100) }, [2])
    const result = await readPullRequests(createGh(f.path), ORIGIN, 1)
    expect(result.data?.partial).toBe(true)
    expect(result.data?.mergeRequests).toHaveLength(100)
    expect(result.error).toMatch(/^gh-failed: /)
  })

  it('returns null data and a sanitized error when page 1 fails', async () => {
    const f = await fakeGh({}, [1])
    expect(await readPullRequests(createGh(f.path), ORIGIN, 1)).toEqual({
      data: null,
      error: 'gh-failed: gh: Bad credentials (HTTP 401) [redacted]'
    })
  })

  it('fails on output that is not what GitHub returns', async () => {
    const notJson = await fakeGh({ 1: '<html>' })
    expect(await readPullRequests(createGh(notJson.path), ORIGIN, 1)).toEqual({
      data: null,
      error: 'gh-bad-output: unparseable gh output'
    })
    const notList = await fakeGh({ 1: { message: 'x' } })
    expect(await readPullRequests(createGh(notList.path), ORIGIN, 1)).toEqual({
      data: null,
      error: 'gh-bad-output: unexpected gh output'
    })
  })

  it('reports a missing gh binary', async () => {
    expect(await readPullRequests(createGh(join(dir, 'absent')), ORIGIN, 1)).toEqual({
      data: null,
      error: 'gh-missing: gh binary not found'
    })
  })

  it('an empty first page is a successful empty read', async () => {
    const f = await fakeGh({ 1: [] })
    expect(await readPullRequests(createGh(f.path), ORIGIN, 9)).toEqual({
      data: { readAt: 9, partial: false, mergeRequests: [] },
      error: null
    })
  })

  it('never invokes gh for an origin that is not a github.com repository', async () => {
    const f = await fakeGh({ 1: page(1, 1) })
    for (const origin of [
      'git@gitlab.example.com:a/b.git',
      'https://github.example.com/a/b',
      'git@github.com:a/b/c.git',
      'git@github.com:a/b c.git',
      'garbage'
    ]) {
      expect(await readPullRequests(createGh(f.path), origin, 1)).toEqual({ data: null, error: null })
    }
    expect(await calls(f.log)).toHaveLength(0)
  })
})

describe('mapPullRequest', () => {
  it('maps a merged pull request', () => {
    expect(mapPullRequest(raw(7))).toEqual({
      iid: 7,
      state: 'merged',
      title: 'Title 7',
      sourceBranch: 'feature/7',
      targetBranch: 'main',
      sha: 'abc123',
      squashCommitSha: 'def456',
      draft: false,
      hasConflicts: false,
      mergeStatus: null,
      mergedAt: Date.parse('2026-03-01T10:00:00Z'),
      updatedAt: Date.parse('2026-03-02T10:00:00Z'),
      webUrl: 'https://github.com/owner/repo/pull/7'
    })
  })

  it('takes no merge commit from a pull request that is not merged', () => {
    // GitHub fills `merge_commit_sha` with a test merge commit while there is no merge.
    expect(mapPullRequest(raw(1, { state: 'open', merged_at: null, draft: true }))).toMatchObject({
      state: 'opened',
      squashCommitSha: null,
      mergedAt: null,
      draft: true
    })
    expect(mapPullRequest(raw(1, { merged_at: null }))).toMatchObject({ state: 'closed', squashCommitSha: null })
  })

  it('leaves out a pull request from a fork, also from one that was deleted', () => {
    expect(mapPullRequest(fromFork(1))).toBeNull()
    expect(mapPullRequest(raw(1, { head: side('patch-1', null) }))).toBeNull()
    expect(mapPullRequest(raw(1, { head: { ref: 'patch-1', sha: 'abc123' } }))).toBeNull()
  })

  it('compares the repository names without case', () => {
    expect(mapPullRequest(raw(1, { head: side('feature/1', 'Owner/Repo') }))?.sourceBranch).toBe('feature/1')
  })

  it('drops entries missing required fields, with an unknown state or without an https link', () => {
    expect(mapPullRequest(raw(3, { number: undefined }))).toBeNull()
    expect(mapPullRequest(raw(3, { head: undefined }))).toBeNull()
    expect(mapPullRequest(raw(3, { base: side('main', null) }))).toBeNull()
    expect(mapPullRequest(raw(3, { state: 'merged' }))).toBeNull()
    expect(mapPullRequest(raw(3, { html_url: 'http://github.com/owner/repo/pull/3' }))).toBeNull()
    expect(mapPullRequest(null)).toBeNull()
  })
})
