import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGh, mapIssue, readIssues } from './index'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fake-gh-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function raw(number: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `Title ${number}`,
    state: 'open',
    html_url: `https://github.com/owner/repo/issues/${number}`,
    labels: [{ name: 'bug' }, { name: 'ui' }],
    assignees: [{ login: 'ann' }],
    user: { login: 'bob' },
    created_at: '2026-03-01T10:00:00Z',
    updated_at: '2026-03-02T10:00:00Z',
    ...extra
  }
}

const pullRequest = (number: number): Record<string, unknown> =>
  raw(number, { html_url: `https://github.com/owner/repo/pull/${number}`, pull_request: { url: 'x' } })

const page = (start: number, count: number): unknown[] => Array.from({ length: count }, (_, i) => raw(start + i))

const PUSHABLE = { has_issues: true, permissions: { pull: true, push: true } }

/**
 * Writes an executable that prints `repo` for the repository endpoint and canned pages by `page=N`
 * for the issue listing, logs each call, and fails where told to.
 */
async function fakeGh(
  repo: unknown,
  pages: Record<number, unknown> = {},
  fail: { repo?: boolean; pages?: number[] } = {}
): Promise<{ path: string; log: string }> {
  const path = join(dir, 'gh')
  const log = join(dir, 'calls.log')
  const script = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
const endpoint = args[args.length - 1]
const die = () => { process.stderr.write('gh: Bad credentials (HTTP 401) ghp_abcdefghijklmnopqrstuvwxyz0123456789\\nsecond line\\n'); process.exit(1) }
const match = /[?&]page=(\\d+)/.exec(endpoint)
if (match === null) {
  if (${JSON.stringify(fail.repo === true)}) die()
  process.stdout.write(JSON.stringify(${JSON.stringify(repo)}))
} else {
  const n = Number(match[1])
  if (${JSON.stringify(fail.pages ?? [])}.includes(n)) die()
  const body = ${JSON.stringify(pages)}[n]
  process.stdout.write(typeof body === 'string' ? body : JSON.stringify(body ?? []))
}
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
const LISTING = 'repos/owner/repo/issues?state=open&per_page=100&sort=updated&direction=desc&page='

describe('readIssues', () => {
  it('asks for the repository, then reads full pages until a short one', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 100), 2: page(101, 100), 3: page(201, 5), 4: page(300, 100) })
    const result = await readIssues(createGh(f.path), ORIGIN, 1234)
    expect(result).toMatchObject({ kind: 'read', error: null, data: { readAt: 1234, partial: false } })
    expect(result.kind === 'read' && result.data.issues).toHaveLength(205)
    expect(await calls(f.log)).toEqual([
      'api --hostname github.com --method GET repos/owner/repo',
      `api --hostname github.com --method GET ${LISTING}1`,
      `api --hostname github.com --method GET ${LISTING}2`,
      `api --hostname github.com --method GET ${LISTING}3`
    ])
  })

  it('reads an https origin the same way', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 2) })
    const result = await readIssues(createGh(f.path), 'https://github.com/owner/repo', 1)
    expect(result.kind === 'read' && result.data.issues.map((issue) => issue.number)).toEqual([1, 2])
  })

  it('leaves out the pull requests that the listing mixes with the issues', async () => {
    const f = await fakeGh(PUSHABLE, { 1: [raw(1), pullRequest(2), raw(3)] })
    const result = await readIssues(createGh(f.path), ORIGIN, 1)
    expect(result.kind === 'read' && result.data.issues.map((issue) => issue.number)).toEqual([1, 3])
  })

  it('counts pull requests when it decides whether a page is full', async () => {
    const full = [...page(1, 60), ...Array.from({ length: 40 }, (_, i) => pullRequest(500 + i))]
    const f = await fakeGh(PUSHABLE, { 1: full, 2: page(61, 3) })
    const result = await readIssues(createGh(f.path), ORIGIN, 1)
    expect(result.kind === 'read' && result.data.issues).toHaveLength(63)
    expect(await calls(f.log)).toHaveLength(3)
  })

  it('an empty first page is a successful empty read', async () => {
    const f = await fakeGh(PUSHABLE, { 1: [] })
    expect(await readIssues(createGh(f.path), ORIGIN, 9)).toEqual({
      kind: 'read',
      data: { readAt: 9, partial: false, issues: [] },
      error: null
    })
  })

  it('stops at the page limit and says the read is partial', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 100), 2: page(101, 100), 3: page(201, 100) })
    const result = await readIssues(createGh(f.path), ORIGIN, 1, { pages: 2 })
    expect(result).toMatchObject({ kind: 'read', error: null, data: { partial: true } })
    expect(result.kind === 'read' && result.data.issues).toHaveLength(200)
    expect(await calls(f.log)).toHaveLength(3)
  })

  it('returns partial data when page 2 fails', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 100) }, { pages: [2] })
    const result = await readIssues(createGh(f.path), ORIGIN, 1)
    expect(result).toMatchObject({ kind: 'read', data: { partial: true } })
    expect(result.kind === 'read' && result.data.issues).toHaveLength(100)
    expect(result.kind === 'read' && result.error).toMatch(/^gh-failed: /)
  })

  it('fails with a sanitized error when page 1 fails', async () => {
    const f = await fakeGh(PUSHABLE, {}, { pages: [1] })
    expect(await readIssues(createGh(f.path), ORIGIN, 1)).toEqual({
      kind: 'failed',
      error: 'gh-failed: gh: Bad credentials (HTTP 401) [redacted]'
    })
  })

  it('fails when the repository cannot be read, and reads no issue', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 1) }, { repo: true })
    expect(await readIssues(createGh(f.path), ORIGIN, 1)).toMatchObject({ kind: 'failed' })
    expect(await calls(f.log)).toHaveLength(1)
  })

  it('fails on output that is not what GitHub returns', async () => {
    const notJson = await fakeGh(PUSHABLE, { 1: '<html>' })
    expect(await readIssues(createGh(notJson.path), ORIGIN, 1)).toEqual({
      kind: 'failed',
      error: 'gh-bad-output: unparseable gh output'
    })
    const notList = await fakeGh(PUSHABLE, { 1: { message: 'x' } })
    expect(await readIssues(createGh(notList.path), ORIGIN, 1)).toEqual({
      kind: 'failed',
      error: 'gh-bad-output: unexpected gh output'
    })
    const notRepo = await fakeGh(['not', 'a', 'repository'])
    expect(await readIssues(createGh(notRepo.path), ORIGIN, 1)).toEqual({
      kind: 'failed',
      error: 'gh-bad-output: unexpected gh output'
    })
  })

  it('reports a missing gh binary', async () => {
    expect(await readIssues(createGh(join(dir, 'absent')), ORIGIN, 1)).toEqual({
      kind: 'failed',
      error: 'gh-missing: gh binary not found'
    })
  })

  it.each([
    ['no push right', { has_issues: true, permissions: { pull: true, push: false } }],
    ['no permissions at all', { has_issues: true }],
    ['a permission that is not a boolean', { has_issues: true, permissions: { push: 'yes' } }]
  ])('skips a repository with %s, after one call', async (_name, repo) => {
    const f = await fakeGh(repo, { 1: page(1, 3) })
    expect(await readIssues(createGh(f.path), ORIGIN, 1)).toEqual({ kind: 'skipped', reason: 'no-push' })
    expect(await calls(f.log)).toHaveLength(1)
  })

  it('skips a repository whose issues are turned off', async () => {
    const f = await fakeGh({ has_issues: false, permissions: { push: true } }, { 1: page(1, 3) })
    expect(await readIssues(createGh(f.path), ORIGIN, 1)).toEqual({ kind: 'skipped', reason: 'issues-off' })
    expect(await calls(f.log)).toHaveLength(1)
  })

  it('never invokes gh for an origin that is not a github.com repository', async () => {
    const f = await fakeGh(PUSHABLE, { 1: page(1, 1) })
    for (const origin of [
      'git@gitlab.example.com:a/b.git',
      'https://github.example.com/a/b',
      'git@github.com:a/b/c.git',
      'git@github.com:a/b c.git',
      'garbage'
    ]) {
      expect(await readIssues(createGh(f.path), origin, 1)).toEqual({ kind: 'skipped', reason: 'not-github' })
    }
    expect(await calls(f.log)).toHaveLength(0)
  })
})

describe('mapIssue', () => {
  it('maps and converts fields', () => {
    expect(mapIssue(raw(7))).toEqual({
      number: 7,
      title: 'Title 7',
      labels: ['bug', 'ui'],
      assignees: ['ann'],
      author: 'bob',
      createdAt: Date.parse('2026-03-01T10:00:00Z'),
      updatedAt: Date.parse('2026-03-02T10:00:00Z'),
      webUrl: 'https://github.com/owner/repo/issues/7'
    })
  })
  it('tolerates labels given as names, missing lists, a missing author and bad dates', () => {
    expect(
      mapIssue(raw(2, { labels: ['plain', { name: 'named' }, { id: 1 }, 5], assignees: undefined, user: null, updated_at: 'nope' }))
    ).toMatchObject({ labels: ['plain', 'named'], assignees: [], author: null, updatedAt: null })
  })
  it('drops pull requests, entries missing required fields and links that are not https', () => {
    expect(mapIssue(pullRequest(3))).toBeNull()
    expect(mapIssue(raw(3, { number: '3' }))).toBeNull()
    expect(mapIssue(raw(3, { title: undefined }))).toBeNull()
    expect(mapIssue(raw(3, { html_url: undefined }))).toBeNull()
    expect(mapIssue(raw(3, { html_url: 'http://github.com/owner/repo/issues/3' }))).toBeNull()
    expect(mapIssue(null)).toBeNull()
  })
})
