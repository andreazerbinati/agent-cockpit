// Test helper: builds throwaway repositories under the OS temp folder with real git.
// It may spawn git directly because it must write; production code under this folder may not.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Never read the developer's git configuration, in this helper or in the code under test.
process.env['GIT_CONFIG_GLOBAL'] = '/dev/null'
process.env['GIT_CONFIG_NOSYSTEM'] = '1'

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

export function makeTempDir(prefix = 'cockpit-git-'): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)))
}

export function removeDir(path: string): void {
  rmSync(path, { recursive: true, force: true })
}

/** Initialises a repository whose identity and signing are set in its own config only. */
export function initRepo(path: string, bare = false): void {
  mkdirSync(path, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', ...(bare ? ['--bare'] : []), path], {
    stdio: 'ignore',
    env: process.env
  })
  git(path, 'config', 'user.name', 'Test Author')
  git(path, 'config', 'user.email', 'test@example.invalid')
  git(path, 'config', 'commit.gpgsign', 'false')
}

export function commit(repo: string, file: string, content: string, message: string): string {
  writeFileSync(join(repo, file), content)
  git(repo, 'add', file)
  git(repo, 'commit', '-q', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

export const WEIRD_SUBJECT = 'tab\there | pipe "double" \'single\' é中'

export interface Fixture {
  root: string
  origin: string
  project: string
  paths: {
    wtFeat: string
    wtDetached: string
    wtLocked: string
    wtGone: string
    wtApp: string
  }
  /** Tip shas by branch name, plus `base` (first commit) and `detachedAt`. */
  sha: Record<string, string>
  cleanup(): void
}

/**
 * One project with: `main` pushed; `feat-pushed` pushed and in sync; `feat-ahead` pushed plus a
 * local commit; `feat-local` never pushed (subject with odd characters); `merged-branch` merged
 * into origin/main, no upstream; `gone-branch` whose upstream was deleted on the remote; worktrees
 * on a branch, detached with a local-only commit and untracked file, locked, missing, and one in
 * the Claude app pool; two stashes; a modified and an untracked file in the main checkout.
 */
export function buildFixture(): Fixture {
  const root = makeTempDir()
  const origin = join(root, 'origin.git')
  const project = join(root, 'project')
  const sha: Record<string, string> = {}

  initRepo(origin, true)
  initRepo(project)
  sha['base'] = commit(project, 'a.txt', 'one\n', 'first')
  git(project, 'remote', 'add', 'origin', origin)
  git(project, 'push', '-q', '-u', 'origin', 'main')
  git(project, 'remote', 'set-head', 'origin', 'main')

  git(project, 'checkout', '-q', '-b', 'feat-pushed')
  sha['feat-pushed'] = commit(project, 'p.txt', 'p\n', 'pushed work')
  git(project, 'push', '-q', '-u', 'origin', 'feat-pushed')

  git(project, 'checkout', '-q', 'main')
  git(project, 'checkout', '-q', '-b', 'feat-ahead')
  commit(project, 'x.txt', 'x\n', 'ahead pushed part')
  git(project, 'push', '-q', '-u', 'origin', 'feat-ahead')
  sha['feat-ahead-pushed'] = git(project, 'rev-parse', 'HEAD')
  sha['feat-ahead'] = commit(project, 'x.txt', 'x2\n', 'ahead local part')

  git(project, 'checkout', '-q', 'main')
  git(project, 'checkout', '-q', '-b', 'feat-local')
  sha['feat-local'] = commit(project, 'l.txt', 'l\n', WEIRD_SUBJECT)

  git(project, 'checkout', '-q', 'main')
  git(project, 'checkout', '-q', '-b', 'gone-branch')
  sha['gone-branch'] = commit(project, 'g.txt', 'g\n', 'will lose its upstream')
  git(project, 'push', '-q', '-u', 'origin', 'gone-branch')
  git(project, 'push', '-q', 'origin', '--delete', 'gone-branch')

  git(project, 'checkout', '-q', 'main')
  git(project, 'checkout', '-q', '-b', 'merged-branch')
  sha['merged-branch'] = commit(project, 'm.txt', 'm\n', 'merged work')
  git(project, 'checkout', '-q', 'main')
  git(project, 'merge', '-q', '--ff-only', 'merged-branch')
  git(project, 'push', '-q', 'origin', 'main')
  sha['main'] = git(project, 'rev-parse', 'HEAD')
  git(project, 'fetch', '-q', '--prune', 'origin')

  const paths = {
    wtFeat: join(root, 'wt-feat'),
    wtDetached: join(root, 'wt-detached'),
    wtLocked: join(root, 'wt-locked'),
    wtGone: join(root, 'wt-gone'),
    wtApp: join(root, '.claude', 'worktrees', 'quick-owl-0a1b2c')
  }
  git(project, 'worktree', 'add', '-q', paths.wtFeat, 'feat-pushed')
  git(project, 'worktree', 'add', '-q', '--detach', paths.wtDetached, 'feat-local')
  sha['detachedAt'] = sha['feat-local'] as string
  writeFileSync(join(paths.wtDetached, 'scratch.txt'), 'untracked\n')
  git(project, 'worktree', 'add', '-q', '-b', 'locked-branch', paths.wtLocked)
  git(project, 'worktree', 'lock', paths.wtLocked)
  git(project, 'worktree', 'add', '-q', '-b', 'gone-worktree-branch', paths.wtGone)
  rmSync(paths.wtGone, { recursive: true, force: true })
  git(project, 'worktree', 'add', '-q', '--detach', paths.wtApp)

  writeFileSync(join(project, 'a.txt'), 'stashed 1\n')
  git(project, 'stash', 'push', '-q', '-m', 'first stash')
  writeFileSync(join(project, 'a.txt'), 'stashed 2\n')
  git(project, 'stash', 'push', '-q')
  writeFileSync(join(project, 'a.txt'), 'dirty\n')
  writeFileSync(join(project, 'new.txt'), 'untracked\n')

  return { root, origin, project, paths, sha, cleanup: () => removeDir(root) }
}
