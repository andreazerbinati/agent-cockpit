// The classes of branches whose GitHub pull request was merged in each of the three ways GitHub
// offers, from what the listing gives to the verdict, on a real repository.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Branch, ClassifiedProject, MergeRequest } from '@shared/model'
import { classifyProject } from './classify'
import { createGit, findTool, readProjectFacts } from './git'
import { commit, git, initRepo, makeTempDir, removeDir } from './git/testRepos'
import { mapPullRequest } from './network'

/** Long after the commits of the test, so that no branch counts as just created. */
const NOW = Date.now() + 30 * 24 * 60 * 60_000

let root: string
let project: ClassifiedProject

/**
 * `squashed`, `merged` and `rebased` are each merged into `dev` as GitHub does it, and `main` then
 * takes `dev`. `squashed-more` was squashed and got a commit after that. `open` and `closed` are not
 * merged. The branches of the squash and the rebase are deleted on the remote after the merge.
 */
beforeAll(async () => {
  root = makeTempDir('cockpit-pulls-')
  const origin = `${root}/origin.git`
  const repo = `${root}/project`
  initRepo(origin, true)
  initRepo(repo)
  const base = commit(repo, 'base.txt', '1\n', 'first')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'branch', 'dev')

  const head: Record<string, string> = {}
  const featureBranch = (name: string): void => {
    git(repo, 'checkout', '-q', '-b', name, base)
    commit(repo, `${name}-1.txt`, '1\n', `${name} one`)
    head[name] = commit(repo, `${name}-2.txt`, '2\n', `${name} two`)
    git(repo, 'push', '-q', '-u', 'origin', name)
  }
  for (const name of ['squashed', 'merged', 'rebased', 'squashed-more', 'open', 'closed']) featureBranch(name)

  const mergeCommit: Record<string, string> = {}
  git(repo, 'checkout', '-q', 'dev')
  commit(repo, 'other.txt', '1\n', 'work of someone else')
  for (const name of ['squashed', 'squashed-more']) {
    git(repo, 'merge', '-q', '--squash', name)
    git(repo, 'commit', '-q', '-m', `${name} (#1)`)
    mergeCommit[name] = git(repo, 'rev-parse', 'HEAD')
  }
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #2', 'merged')
  mergeCommit['merged'] = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'cherry-pick', `${base}..rebased`)
  mergeCommit['rebased'] = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-q', 'main')
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Release', 'dev')
  git(repo, 'push', '-q', 'origin', 'main', 'dev')
  git(repo, 'push', '-q', 'origin', '--delete', 'squashed', 'rebased')

  git(repo, 'checkout', '-q', 'squashed-more')
  commit(repo, 'later.txt', '1\n', 'after the merge')
  git(repo, 'checkout', '-q', 'main')

  const pullRequest = (number: number, branch: string, state: 'open' | 'closed', merged: boolean): MergeRequest => {
    const mapped = mapPullRequest({
      number,
      state,
      title: branch,
      head: { ref: branch, sha: head[branch], repo: { full_name: 'owner/repo' } },
      base: { ref: 'dev', repo: { full_name: 'owner/repo' } },
      // Of a pull request that is not merged it is a test merge commit; here one that is on `dev`.
      merge_commit_sha: mergeCommit[branch] ?? mergeCommit['merged'],
      merged_at: merged ? '2026-03-01T10:00:00Z' : null,
      html_url: `https://github.com/owner/repo/pull/${number}`
    })
    if (mapped === null) throw new Error(`not mapped: ${branch}`)
    return mapped
  }
  const mergeRequests = [
    pullRequest(1, 'squashed', 'closed', true),
    pullRequest(2, 'merged', 'closed', true),
    pullRequest(3, 'rebased', 'closed', true),
    pullRequest(4, 'squashed-more', 'closed', true),
    pullRequest(5, 'open', 'open', false),
    pullRequest(6, 'closed', 'closed', false)
  ]
  const reader = createGit((await findTool('git')) as string)
  project = classifyProject(await readProjectFacts(reader, repo, { readAt: 1, partial: false, mergeRequests }, NOW), NOW)
})
afterAll(() => removeDir(root))

const branch = (name: string): Branch => {
  const found = project.branches.find((b) => b.name === name)
  if (!found) throw new Error(`no branch ${name}`)
  return found
}
const inBoth = (iid: number): unknown[] => [
  { longLived: 'origin/dev', state: 'merge-request', iid },
  { longLived: 'origin/main', state: 'merge-request', iid }
]

describe('classes with GitHub pull requests', () => {
  it('is safe to clean after a squash merge', () => {
    expect(branch('squashed').verdict).toMatchObject({ class: 'safe', reason: 'mr-merged' })
    expect(branch('squashed').unmerged).toBe(false)
    expect(branch('squashed').longLivedMerges).toEqual(inBoth(1))
  })

  it('is safe to clean after a merge commit', () => {
    expect(branch('merged').verdict).toMatchObject({ class: 'safe', reason: 'mr-merged-tip-in-long-lived' })
    expect(branch('merged').unmerged).toBe(false)
    expect(branch('merged').longLivedMerges).toEqual([
      { longLived: 'origin/dev', state: 'tip' },
      { longLived: 'origin/main', state: 'tip' }
    ])
  })

  it('is safe to clean after a rebase merge', () => {
    expect(branch('rebased').verdict).toMatchObject({ class: 'safe', reason: 'mr-merged' })
    expect(branch('rebased').unmerged).toBe(false)
    expect(branch('rebased').longLivedMerges).toEqual(inBoth(3))
  })

  it('needs a look when commits followed the merge', () => {
    expect(branch('squashed-more').verdict).toMatchObject({ class: 'review', reason: 'mr-merged-with-later-commits' })
    expect(branch('squashed-more').unmerged).toBe(true)
  })

  it('is pending while the pull request is open, and not merged when it was closed', () => {
    expect(branch('open').verdict).toMatchObject({ class: 'pending', reason: 'mr-open' })
    expect(branch('closed').verdict).toMatchObject({ class: 'keep', reason: 'in-sync' })
    for (const name of ['open', 'closed']) {
      expect(branch(name).unmerged).toBe(true)
      expect(branch(name).longLivedMerges.map((m) => m.state)).toEqual(['no', 'no'])
    }
  })
})
