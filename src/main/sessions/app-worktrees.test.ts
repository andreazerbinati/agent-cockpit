import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createAppWorktreeReader } from './app-worktrees'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cockpit-app-worktrees-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const read = () => createAppWorktreeReader({ home }).read()

function write(content: unknown): void {
  const folder = join(home, 'Library', 'Application Support', 'Claude')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'git-worktrees.json'), typeof content === 'string' ? content : JSON.stringify(content))
}

it('gives the session of each worktree, or null for one no session uses', async () => {
  write({
    schemaVersion: 2,
    worktrees: {
      a: { path: '/wt/a', leasedBy: 'local_1', branch: 'claude/a' },
      b: { path: '/wt/b', leasedBy: null, pooledAt: 1 },
      c: { path: '/wt/c' }
    },
    originUrls: {}
  })
  expect([...(await read())!]).toEqual([
    ['/wt/a', 'local_1'],
    ['/wt/b', null],
    ['/wt/c', null]
  ])
})

it.each([
  ['is not JSON', '{'],
  ['has no worktrees', { schemaVersion: 3 }],
  ['has a worktree without a path', { worktrees: { a: { leasedBy: null } } }],
  ['has a session that is not an id', { worktrees: { a: { path: '/wt/a', leasedBy: { id: 1 } } } }]
])('is null when the file %s', async (_name, content) => {
  write(content)
  expect(await read()).toBeNull()
})

it('is null without the file', async () => {
  expect(await read()).toBeNull()
})
