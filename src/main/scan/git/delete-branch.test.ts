import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countLostCommits, deleteBranchAt } from './delete-branch'
import { createGit, findTool, GitNotAllowedError, type Git } from './runner'
import { commit, git as gitSync, initRepo, makeTempDir, removeDir } from './testRepos'

let root: string
let repo: string
let git: Git

beforeEach(async () => {
  root = makeTempDir()
  repo = join(root, 'repo')
  initRepo(repo)
  commit(repo, 'a.txt', 'a\n', 'first')
  git = createGit((await findTool('git')) as string)
})
afterEach(() => removeDir(root))

const branches = (): string[] =>
  gitSync(repo, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')

/** A branch from main with `commits` commits of its own; main is checked out again. Gives its tip. */
function branchWith(name: string, commits: number, from = 'main'): string {
  gitSync(repo, 'checkout', '-q', '-b', name, from)
  for (let n = 1; n <= commits; n++) commit(repo, `${name.replaceAll('/', '-')}.txt`, `${n}\n`, `${name} ${n}`)
  const tip = gitSync(repo, 'rev-parse', 'HEAD')
  gitSync(repo, 'checkout', '-q', 'main')
  return tip
}

describe('deleteBranchAt', () => {
  it('deletes a branch git does not see as merged, and no other ref', async () => {
    const tip = branchWith('feat/a', 2)
    branchWith('feat/b', 1)
    gitSync(repo, 'update-ref', 'refs/remotes/origin/feat/a', tip)
    expect(await deleteBranchAt(git, repo, 'feat/a', tip)).toBeNull()
    expect(branches()).toEqual(['feat/b', 'main'])
    expect(gitSync(repo, 'rev-parse', 'refs/remotes/origin/feat/a')).toBe(tip)
    // The hash the cockpit shows is enough to bring it back.
    gitSync(repo, 'branch', 'feat/a', tip)
    expect(gitSync(repo, 'rev-parse', 'feat/a')).toBe(tip)
  })

  it('leaves a branch that has moved, or that is gone', async () => {
    const tip = branchWith('a', 1)
    gitSync(repo, 'update-ref', 'refs/heads/a', 'main')
    expect(await deleteBranchAt(git, repo, 'a', tip)).toMatch(/has moved since/)
    expect(branches()).toEqual(['a', 'main'])
    // `gone/x` is listed by the pattern of `gone`.
    const under = branchWith('gone/x', 1)
    expect(await deleteBranchAt(git, repo, 'gone', under)).toBe('the branch no longer exists')
    expect(branches()).toContain('gone/x')
  })

  it("gives git's reason for a branch checked out, in the main checkout, in a worktree or in one that is gone", async () => {
    const tip = gitSync(repo, 'rev-parse', 'main')
    expect(await deleteBranchAt(git, repo, 'main', tip)).toMatch(/^cannot delete branch 'main'/i)
    const worktree = join(root, 'wt')
    gitSync(repo, 'worktree', 'add', '-q', '-b', 'in-worktree', worktree)
    expect(await deleteBranchAt(git, repo, 'in-worktree', tip)).toMatch(/^cannot delete branch 'in-worktree'/i)
    rmSync(worktree, { recursive: true })
    expect(await deleteBranchAt(git, repo, 'in-worktree', tip)).toMatch(/^cannot delete branch 'in-worktree'/i)
    expect(branches()).toEqual(['in-worktree', 'main'])
  })

  it('says so when git cannot read the repository', async () => {
    expect(await deleteBranchAt(git, join(root, 'nowhere'), 'a', 'abcd')).toMatch(/nowhere/)
  })
})

describe('Git.deleteBranch', () => {
  it.each(['', '@', '@{-1}', 'a..b', 'a b', 'a*', 'a\n', 'a/', 'a.lock'])(
    'rejects the name %j without starting a process',
    async (name) => {
      // The binary does not exist: a call that starts it would resolve with code 127.
      await expect(createGit('/nonexistent/git').deleteBranch(repo, name)).rejects.toBeInstanceOf(GitNotAllowedError)
    }
  )

  it('takes a name that looks like an option as a name', async () => {
    gitSync(repo, 'update-ref', 'refs/heads/--all', 'main')
    branchWith('a', 0)
    expect((await git.deleteBranch(repo, '--all')).code).toBe(0)
    expect(branches()).toEqual(['a', 'main'])
  })
})

describe('countLostCommits', () => {
  it('counts the commits that nothing but the branch has', async () => {
    const tip = branchWith('a', 3)
    expect(await countLostCommits(git, repo, tip, ['a'])).toBe(3)
    gitSync(repo, 'branch', 'copy', 'a~1')
    expect(await countLostCommits(git, repo, tip, ['a'])).toBe(1)
  })

  it('counts what branches deleted together share, for each of them', async () => {
    const a = branchWith('a', 2)
    const b = branchWith('b', 1, 'a')
    expect(await countLostCommits(git, repo, a, ['a'])).toBe(0)
    expect(await countLostCommits(git, repo, a, ['a', 'b'])).toBe(2)
    expect(await countLostCommits(git, repo, b, ['a', 'b'])).toBe(3)
  })

  it.each([
    ['a remote branch', (tip: string) => gitSync(repo, 'update-ref', 'refs/remotes/origin/a', tip)],
    ['a tag', (tip: string) => gitSync(repo, 'tag', 'kept', tip)],
    ['a worktree on a detached HEAD', (tip: string) => gitSync(repo, 'worktree', 'add', '-q', '--detach', join(root, 'wt'), tip)]
  ])('counts nothing that %s still has', async (_name, keep) => {
    const tip = branchWith('a', 2)
    keep(tip)
    expect(await countLostCommits(git, repo, tip, ['a'])).toBe(0)
  })

  it('is null for a commit that is not in the repository', async () => {
    expect(await countLostCommits(git, repo, 'd'.repeat(40), ['a'])).toBeNull()
  })
})
