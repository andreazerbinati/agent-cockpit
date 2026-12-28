// Deleting branches with the real git readers and the real classes, over a throwaway repository.
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BranchAtTip } from '@shared/deletion'
import { classifyProject } from '../scan/classify'
import { countLostCommits, createGit, deleteBranchAt, findTool, readProjectFacts } from '../scan/git'
import { commit, git as gitSync, initRepo, makeTempDir, removeDir } from '../scan/git/testRepos'
import { createCockpit, type Cockpit } from './cockpit'
import { createHarness } from './testing'

let root: string
let repo: string
let cockpit: Cockpit

beforeEach(async () => {
  root = makeTempDir()
  repo = join(root, 'repo')
  initRepo(repo)
  const base = commit(repo, 'a.txt', 'a\n', 'first')
  gitSync(repo, 'update-ref', 'refs/remotes/origin/main', base)
  for (const name of ['spike', 'in-worktree', 'stays']) {
    gitSync(repo, 'checkout', '-q', '-b', name, 'main')
    commit(repo, `${name}.txt`, 'x\n', name)
  }
  gitSync(repo, 'checkout', '-q', '--detach', 'main')
  gitSync(repo, 'worktree', 'add', '-q', join(root, 'wt'), 'in-worktree')

  const runner = createGit((await findTool('git')) as string)
  const { deps, world } = createHarness()
  world.settings.folders = [root]
  world.paths = [repo]
  cockpit = createCockpit({
    ...deps,
    classify: classifyProject,
    git: {
      ...deps.git!,
      readFacts: (path, mergeRequests, now, rules) => readProjectFacts(runner, path, mergeRequests, now, rules),
      deleteBranch: (path, branch, tip) => deleteBranchAt(runner, path, branch, tip),
      countLostCommits: (path, tip, deleted) => countLostCommits(runner, path, tip, deleted)
    }
  })
  await cockpit.start()
})

afterEach(async () => {
  await cockpit.stop()
  removeDir(root)
})

it('deletes what git lets go, keeps the long-lived and the checked out branches, and reads the project again', async () => {
  const branches = () => cockpit.getSnapshot().projects[0]!.branches
  // `main` is not checked out, so nothing but the cockpit protects it.
  const targets = ['main', 'in-worktree', 'spike'].map((name): BranchAtTip => {
    return { branch: name, tip: branches().find((b) => b.name === name)!.sha }
  })
  expect((await cockpit.countLostCommits(repo, targets)).map((lost) => lost.commits)).toEqual([0, 0, 1])

  const deletions = await cockpit.deleteBranches(repo, targets)
  expect(deletions.map((d) => d.refusal)).toEqual([
    'long-lived branches are never deleted',
    expect.stringMatching(/^cannot delete branch 'in-worktree'/i),
    null
  ])
  expect(gitSync(repo, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')).toEqual([
    'in-worktree',
    'main',
    'stays'
  ])
  expect(branches().map((b) => b.name)).toEqual(['in-worktree', 'main', 'stays'])
})
