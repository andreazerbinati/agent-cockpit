import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countCommitsLostWith, parseStatus, readWorktreeState, removeWorktreeAt, type WorktreeState } from './remove-worktree'
import { createGit, findTool, GitNotAllowedError, type Git } from './runner'
import { commit, git as gitSync, initRepo, makeTempDir, removeDir } from './testRepos'

let root: string
let repo: string
let wt: string
let git: Git

beforeEach(async () => {
  root = makeTempDir()
  repo = join(root, 'repo')
  wt = join(root, 'wt')
  initRepo(repo)
  writeFileSync(join(repo, '.gitignore'), '.env\nnode_modules/\n')
  gitSync(repo, 'add', '.gitignore')
  commit(repo, 'a.txt', 'a\n', 'first')
  git = createGit((await findTool('git')) as string)
})
afterEach(() => removeDir(root))

const listed = (): string[] =>
  gitSync(repo, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))

async function state(path = wt): Promise<WorktreeState> {
  const read = await readWorktreeState(git, repo, path)
  if (!read.ok) throw new Error(read.refusal)
  return read
}

const add = (...args: string[]): string => gitSync(repo, 'worktree', 'add', '-q', ...args)

describe('readWorktreeState', () => {
  it('counts the changes and names what git ignores, with a folder as one name', async () => {
    add('-b', 'feat', wt)
    writeFileSync(join(wt, 'a.txt'), 'changed\n')
    writeFileSync(join(wt, 'new file.txt'), 'x')
    writeFileSync(join(wt, '.env'), 'SECRET=1\n')
    mkdirSync(join(wt, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(wt, 'node_modules', 'x', 'i.js'), '')
    expect(await state()).toMatchObject({
      head: gitSync(repo, 'rev-parse', 'feat'),
      modified: 1,
      untracked: 1,
      ops: [],
      ignoredFiles: { names: ['.env'], total: 1 },
      ignoredFolders: { names: ['node_modules'], total: 1 }
    })
  })

  it('sees the untracked files that the configuration hides', async () => {
    add('--detach', wt)
    gitSync(repo, 'config', 'status.showUntrackedFiles', 'no')
    writeFileSync(join(wt, 'new.txt'), 'x')
    expect(await state()).toMatchObject({ untracked: 1 })
  })

  it('gives another state after a commit, an edit to a changed file, a new ignored file or a bisect', async () => {
    add('--detach', wt)
    writeFileSync(join(wt, 'a.txt'), 'one\n')
    const states = [(await state()).state]
    const next = async (): Promise<void> => void states.push((await state()).state)
    expect((await state()).state).toBe(states[0])
    writeFileSync(join(wt, 'a.txt'), 'two\n')
    utimesSync(join(wt, 'a.txt'), 1, 1)
    await next()
    writeFileSync(join(wt, '.env'), '')
    await next()
    commit(wt, 'a.txt', 'two\n', 'second')
    await next()
    gitSync(wt, 'bisect', 'start')
    await next()
    expect((await state()).ops).toEqual(['bisect'])
    expect(new Set(states).size).toBe(5)
  })

  it('refuses the main checkout, a path that is no worktree, and a folder git no longer recognises', async () => {
    const refusal = async (path: string): Promise<unknown> => readWorktreeState(git, repo, path)
    const gone = { ok: false, refusal: 'it is no longer a worktree of this project' }
    expect(await refusal(repo)).toEqual(gone)
    expect(await refusal(root)).toEqual(gone)
    // Inside the main checkout, git would answer for the repository around it.
    const inside = join(repo, 'inside')
    add('--detach', inside)
    rmSync(join(inside, '.git'))
    expect(await refusal(inside)).toEqual({ ok: false, refusal: expect.stringContaining('does not recognise it') })
  })
})

describe('parseStatus', () => {
  it('skips the old name of a rename', () => {
    expect(parseStatus('R  new\0old\0 M a b\0?? c\0!! d/\0')).toEqual([
      { code: 'R ', path: 'new' },
      { code: ' M', path: 'a b' },
      { code: '??', path: 'c' },
      { code: '!!', path: 'd/' }
    ])
  })
})

describe('removeWorktreeAt', () => {
  it('removes the folder and the record, and leaves the branch', async () => {
    add('-b', 'feat', wt)
    const head = gitSync(repo, 'rev-parse', 'feat')
    expect(await removeWorktreeAt(git, repo, wt, (await state()).state)).toEqual({ refusal: null, head })
    expect(existsSync(wt)).toBe(false)
    expect(listed()).toEqual([repo])
    expect(gitSync(repo, 'rev-parse', 'feat')).toBe(head)
  })

  it('removes the changes that were confirmed', async () => {
    add('--detach', wt)
    writeFileSync(join(wt, 'a.txt'), 'changed\n')
    writeFileSync(join(wt, 'new.txt'), 'x')
    expect((await removeWorktreeAt(git, repo, wt, (await state()).state)).refusal).toBeNull()
    expect(existsSync(wt)).toBe(false)
  })

  it('leaves a worktree that has changed since', async () => {
    add('--detach', wt)
    const before = (await state()).state
    writeFileSync(join(wt, 'new.txt'), 'x')
    expect((await removeWorktreeAt(git, repo, wt, before)).refusal).toMatch(/has changed since/)
    expect(existsSync(join(wt, 'new.txt'))).toBe(true)
  })

  it('removes the record of one whose folder is gone, but not of a locked one', async () => {
    add('--detach', wt)
    rmSync(wt, { recursive: true })
    gitSync(repo, 'worktree', 'lock', wt)
    const { state: gone } = await state()
    expect((await removeWorktreeAt(git, repo, wt, gone)).refusal).toMatch(/locked/)
    expect(listed()).toEqual([repo, wt])
    gitSync(repo, 'worktree', 'unlock', wt)
    expect((await removeWorktreeAt(git, repo, wt, gone)).refusal).toBeNull()
    expect(listed()).toEqual([repo])
  })
})

describe('Git.removeWorktree', () => {
  it.each(['', 'wt', './wt', '--force', '/wt\0'])('rejects the path %j without starting a process', async (path) => {
    await expect(createGit('/nonexistent/git').removeWorktree(repo, path, true)).rejects.toBeInstanceOf(GitNotAllowedError)
  })

  it('refuses the main checkout also with force, and changes without it', async () => {
    expect((await git.removeWorktree(repo, repo, true)).code).not.toBe(0)
    add('--detach', wt)
    writeFileSync(join(wt, 'new.txt'), 'x')
    expect((await git.removeWorktree(repo, wt, false)).code).not.toBe(0)
    expect(existsSync(join(wt, 'new.txt'))).toBe(true)
  })
})

describe('countCommitsLostWith', () => {
  /** A worktree on a detached HEAD with `commits` commits of its own. Gives its HEAD. */
  function detached(path: string, commits: number, from = 'main'): string {
    add('--detach', path, from)
    for (let n = 1; n <= commits; n++) commit(path, 'd.txt', `${path} ${n}\n`, `detached ${n}`)
    return gitSync(path, 'rev-parse', 'HEAD')
  }
  const lost = (tip: string, worktrees: string[], branches: string[] = []): Promise<number | null> =>
    countCommitsLostWith(git, repo, tip, { worktrees, branches })

  it('counts the commits only the deleted worktree has, which its own HEAD does not hide', async () => {
    const head = detached(wt, 2)
    expect(await lost(head, [wt])).toBe(2)
    expect(await lost(head, [])).toBe(0)
  })

  it('counts nothing that a worktree that stays has, unless it goes too', async () => {
    const other = join(root, 'other')
    const head = detached(wt, 2)
    detached(other, 0, head)
    expect(await lost(head, [wt])).toBe(0)
    expect(await lost(head, [wt, other])).toBe(2)
  })

  it('counts what a branch has only when the branch goes too', async () => {
    const head = detached(wt, 2)
    gitSync(repo, 'branch', 'keeps', head)
    expect(await lost(head, [wt])).toBe(0)
    expect(await lost(head, [wt], ['keeps'])).toBe(2)
  })

  it('still counts what the main checkout holds on a detached HEAD', async () => {
    const head = detached(wt, 1)
    gitSync(repo, 'checkout', '-q', '--detach', head)
    expect(await lost(head, [wt])).toBe(0)
  })

  it('is null for a commit that is not in the repository', async () => {
    expect(await lost('d'.repeat(40), [])).toBeNull()
  })
})
