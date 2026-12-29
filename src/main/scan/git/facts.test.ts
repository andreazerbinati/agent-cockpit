import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { BranchFacts, MergeRequest, MergeRequestData, ProjectFacts } from '@shared/model'
import { parseOrigin } from '../network'
import { countCommitsBetween, isLongLivedName, parseWorktreeList, readProjectFacts, stripUserinfo, worktreeOrigin } from './facts'
import { createGit, findTool } from './runner'
import type { Git } from './runner'
import { buildFixture, commit, git as gitSync, initRepo, makeTempDir, removeDir } from './testRepos'
import type { Fixture } from './testRepos'

const NOW = 1_800_000_000_000

function mr(overrides: Partial<MergeRequest>): MergeRequest {
  return {
    iid: 1,
    state: 'merged',
    title: 'MR',
    sourceBranch: 'x',
    targetBranch: 'main',
    sha: null,
    squashCommitSha: null,
    draft: false,
    hasConflicts: false,
    mergeStatus: null,
    mergedAt: null,
    updatedAt: null,
    webUrl: 'https://example.invalid/mr/1',
    ...overrides
  }
}

describe('readProjectFacts', () => {
  let fixture: Fixture
  let git: Git
  let facts: ProjectFacts

  const branch = (name: string): BranchFacts => {
    const found = facts.branches.find((b) => b.name === name)
    if (!found) throw new Error(`no branch ${name}`)
    return found
  }

  beforeAll(async () => {
    fixture = buildFixture()
    git = createGit((await findTool('git')) as string)
    facts = await readProjectFacts(git, fixture.project, null, NOW)
  })
  afterAll(() => fixture.cleanup())

  it('reads the project', () => {
    expect(facts.path).toBe(fixture.project)
    expect(facts.name).toBe('project')
    expect(facts.origin).toBe(fixture.origin)
    expect(facts.defaultBranch).toBe('main')
    expect(facts.longLivedBranches).toEqual(['origin/main'])
    expect(facts.mergeRequestData).toBeNull()
    expect(facts.notes).toEqual([])
    expect(facts.readAt).toBe(NOW)
  })

  it('reads the main checkout', () => {
    expect(facts.mainCheckout).toMatchObject({ path: fixture.project, branch: 'main', sha: fixture.sha['main'] })
    // a.txt modified; new.txt untracked
    expect(facts.mainCheckout.tree).toMatchObject({ statusOk: true, modified: 1, untracked: 1, ops: [] })
    expect(Math.abs(facts.mainCheckout.tree.activityAt - Date.now())).toBeLessThan(120_000)
  })

  it('reads every local branch', () => {
    expect(facts.branches.map((b) => b.name).sort()).toEqual(
      [
        'feat-ahead',
        'feat-local',
        'feat-pushed',
        'gone-branch',
        'gone-worktree-branch',
        'locked-branch',
        'main',
        'merged-branch'
      ].sort()
    )
  })

  it('reads a pushed branch in sync, checked out in a worktree', () => {
    expect(branch('feat-pushed')).toMatchObject({
      sha: fixture.sha['feat-pushed'],
      upstream: 'origin/feat-pushed',
      upstreamGone: false,
      ahead: 0,
      worktreePath: fixture.paths.wtFeat,
      checkedOutInMain: false,
      isLongLived: false,
      mergedInto: null,
      localOnlyCommits: 0,
      lastReflogAt: null,
      mergeRequests: []
    })
    expect(Math.abs(branch('feat-pushed').tipDate - Date.now())).toBeLessThan(120_000)
  })

  it('reads a branch ahead of its upstream', () => {
    expect(branch('feat-ahead')).toMatchObject({ upstream: 'origin/feat-ahead', ahead: 1, localOnlyCommits: 1, mergedInto: null })
  })

  it('reads a branch that was never pushed', () => {
    expect(branch('feat-local')).toMatchObject({
      upstream: null,
      upstreamGone: false,
      ahead: 0,
      localOnlyCommits: 1,
      mergedInto: null,
      lastReflogAt: null
    })
  })

  it('reads a branch whose upstream was deleted', () => {
    expect(branch('gone-branch')).toMatchObject({ upstream: 'origin/gone-branch', upstreamGone: true, localOnlyCommits: 1 })
  })

  it('reads a merged branch without upstream, with its reflog time', () => {
    const merged = branch('merged-branch')
    expect(merged).toMatchObject({ upstream: null, mergedInto: 'origin/main', localOnlyCommits: 0, isLongLived: false })
    expect(merged.lastReflogAt).not.toBeNull()
    expect(Math.abs((merged.lastReflogAt as number) - Date.now())).toBeLessThan(120_000)
  })

  it('reads the default branch as long-lived and checked out in main', () => {
    expect(branch('main')).toMatchObject({
      isLongLived: true,
      mergedInto: 'origin/main',
      checkedOutInMain: true,
      worktreePath: fixture.project,
      upstream: 'origin/main',
      ahead: 0
    })
  })

  it('reads the extra worktrees, not the main checkout', () => {
    expect(facts.worktrees.map((w) => w.path).sort()).toEqual(Object.values(fixture.paths).sort())
    const by = (path: string) => {
      const found = facts.worktrees.find((w) => w.path === path)
      if (!found) throw new Error(path)
      return found
    }
    expect(by(fixture.paths.wtFeat)).toMatchObject({
      branch: 'feat-pushed',
      detached: false,
      locked: false,
      missing: false,
      sha: fixture.sha['feat-pushed'],
      localOnlyCommits: null,
      origin: expect.stringMatching(/^(tmp|other)$/)
    })
    expect(by(fixture.paths.wtDetached)).toMatchObject({
      branch: null,
      detached: true,
      sha: fixture.sha['detachedAt'],
      localOnlyCommits: 1,
      tree: { statusOk: true, modified: 0, untracked: 1 }
    })
    expect(by(fixture.paths.wtLocked)).toMatchObject({
      locked: true,
      lockReason: null,
      missing: false,
      branch: 'locked-branch',
      appManaged: null
    })
    expect(by(fixture.paths.wtGone)).toMatchObject({ missing: true, tree: null, sha: null, branch: 'gone-worktree-branch' })
    expect(by(fixture.paths.wtApp)).toMatchObject({
      origin: 'claude-app',
      appManaged: 'name',
      detached: true,
      localOnlyCommits: 0
    })
  })

  it('reads the stashes', () => {
    expect(facts.stashes).toHaveLength(2)
    expect(facts.stashes[0]).toMatchObject({ ref: 'stash@{0}', branch: 'main', branchExists: true })
    expect(facts.stashes[0]?.message).toMatch(/^[0-9a-f]+ merged work$/)
    expect(facts.stashes[1]).toMatchObject({ ref: 'stash@{1}', branch: 'main', message: 'first stash', branchExists: true })
    expect(facts.stashes[1]?.sha).toMatch(/^[0-9a-f]{40}$/)
    expect(Math.abs((facts.stashes[1]?.date ?? 0) - Date.now())).toBeLessThan(120_000)
  })

  it('attaches merge requests by source branch and computes tip coverage', async () => {
    const unknownSha = 'f'.repeat(40)
    const data: MergeRequestData = {
      readAt: 5,
      partial: true,
      mergeRequests: [
        mr({ iid: 1, sourceBranch: 'feat-local', state: 'opened' }),
        mr({ iid: 2, sourceBranch: 'feat-local', state: 'merged', sha: fixture.sha['feat-local'] ?? null }),
        mr({ iid: 3, sourceBranch: 'feat-ahead', state: 'merged', sha: fixture.sha['feat-ahead-pushed'] ?? null }),
        mr({ iid: 4, sourceBranch: 'gone-branch', state: 'merged', sha: unknownSha }),
        mr({ iid: 5, sourceBranch: 'merged-branch', state: 'merged', sha: fixture.sha['main'] ?? null }),
        mr({ iid: 6, sourceBranch: 'feat-pushed', state: 'closed', sha: fixture.sha['feat-pushed'] ?? null }),
        mr({ iid: 7, sourceBranch: 'feat-pushed', state: 'merged', sha: null }),
        mr({ iid: 8, sourceBranch: 'unrelated' })
      ]
    }
    const withMrs = await readProjectFacts(git, fixture.project, data, NOW)
    expect(withMrs.mergeRequestData).toEqual({ readAt: 5, partial: true })
    const mrsOf = (name: string) => withMrs.branches.find((b) => b.name === name)?.mergeRequests ?? []

    expect(mrsOf('feat-local').map((m) => [m.iid, m.tipCovered, m.commitsAfter])).toEqual([
      [1, null, null],
      [2, true, 0]
    ])
    // the MR's sha is one commit behind the tip
    expect(mrsOf('feat-ahead').map((m) => [m.iid, m.tipCovered, m.commitsAfter])).toEqual([[3, false, 1]])
    // the MR's sha is not in the local repository
    expect(mrsOf('gone-branch').map((m) => [m.iid, m.tipCovered, m.commitsAfter])).toEqual([[4, false, null]])
    // the tip is an ancestor of the MR's sha
    expect(mrsOf('merged-branch').map((m) => [m.iid, m.tipCovered, m.commitsAfter])).toEqual([[5, true, 0]])
    // closed, and merged without sha
    expect(mrsOf('feat-pushed').map((m) => [m.iid, m.tipCovered, m.commitsAfter])).toEqual([
      [6, null, null],
      [7, null, null]
    ])
    expect(mrsOf('main')).toEqual([])
  })

  it('degrades for a folder that is not a repository, without throwing', async () => {
    const dir = makeTempDir('cockpit-notrepo-')
    try {
      const broken = await readProjectFacts(git, dir, null, NOW)
      expect(broken.notes.map((n) => n.code)).toEqual(['read-failed'])
      expect(broken.branches).toEqual([])
      expect(broken.worktrees).toEqual([])
      expect(broken.mainCheckout).toMatchObject({ path: dir, tree: { statusOk: false, modified: 0, untracked: 0 } })
    } finally {
      removeDir(dir)
    }
  })

  it('does not throw for a missing folder', async () => {
    const broken = await readProjectFacts(git, '/nonexistent/folder/for/cockpit', null, NOW)
    expect(broken.notes.map((n) => n.code)).toEqual(['read-failed'])
  })
})

describe('long-lived branches that hold a branch', () => {
  let root: string
  let project: string
  let git: Git
  const sha: Record<string, string> = {}
  const mergeRequests: MergeRequest[] = []
  let facts: ProjectFacts

  /**
   * `promoted` is merged into dev and main, and reaches lab with dev. `squashed` is squashed into
   * dev before lab takes dev. `in-dev` is merged into dev after that. `untouched` is merged nowhere.
   */
  beforeAll(async () => {
    root = makeTempDir('cockpit-longlived-')
    const origin = `${root}/origin.git`
    project = `${root}/project`
    initRepo(origin, true)
    initRepo(project)
    const base = commit(project, 'a.txt', '1\n', 'first')
    gitSync(project, 'remote', 'add', 'origin', origin)
    gitSync(project, 'branch', 'dev')
    gitSync(project, 'branch', 'lab')
    const featureBranch = (name: string, file: string): void => {
      gitSync(project, 'checkout', '-q', '-b', name, base)
      sha[name] = commit(project, file, `${name}\n`, name)
    }
    const mergeInto = (target: string, source: string): void => {
      gitSync(project, 'checkout', '-q', target)
      // The target is in the message: two merges of the same commits made in the same second would be one commit.
      gitSync(project, 'merge', '-q', '--no-ff', '-m', `merge ${source} into ${target}`, source)
    }

    featureBranch('promoted', 'p.txt')
    mergeInto('dev', 'promoted')
    mergeInto('main', 'promoted')

    featureBranch('squashed', 's.txt')
    gitSync(project, 'checkout', '-q', 'dev')
    gitSync(project, 'merge', '-q', '--squash', 'squashed')
    gitSync(project, 'commit', '-q', '-m', 'squash of squashed')
    sha['squash'] = gitSync(project, 'rev-parse', 'HEAD')
    mergeInto('lab', 'dev')

    featureBranch('in-dev', 'd.txt')
    mergeInto('dev', 'in-dev')
    featureBranch('untouched', 'u.txt')
    gitSync(project, 'checkout', '-q', 'main')
    gitSync(project, 'push', '-q', 'origin', 'main', 'dev', 'lab')

    const squashedMr = (overrides: Partial<MergeRequest>): MergeRequest =>
      mr({ sourceBranch: 'squashed', targetBranch: 'dev', sha: sha['squashed'] ?? null, ...overrides })
    const saved = squashedMr({ iid: 4 }) as Partial<MergeRequest>
    delete saved.squashCommitSha
    mergeRequests.push(
      squashedMr({ iid: 1, squashCommitSha: sha['squash'] ?? null }),
      squashedMr({ iid: 2, squashCommitSha: 'f'.repeat(40) }),
      squashedMr({ iid: 3, squashCommitSha: null }),
      saved as MergeRequest,
      mr({ iid: 5, sourceBranch: 'untouched', sha: sha['squashed'] ?? null, squashCommitSha: sha['squash'] ?? null }),
      mr({ iid: 6, sourceBranch: 'promoted', sha: sha['promoted'] ?? null })
    )
    git = createGit((await findTool('git')) as string)
    facts = await readProjectFacts(git, project, { readAt: 1, partial: false, mergeRequests }, NOW)
  })
  afterAll(() => removeDir(root))

  const branch = (name: string): BranchFacts => {
    const found = facts.branches.find((b) => b.name === name)
    if (!found) throw new Error(`no branch ${name}`)
    return found
  }

  it('lists every long-lived branch that contains the tip, in the order of the long-lived branches', () => {
    expect(facts.longLivedBranches).toEqual(['origin/dev', 'origin/lab', 'origin/main'])
    expect(branch('promoted').longLivedIn).toEqual(['origin/dev', 'origin/lab', 'origin/main'])
    expect(branch('in-dev').longLivedIn).toEqual(['origin/dev'])
    expect(branch('squashed').longLivedIn).toEqual([])
    expect(branch('untouched').longLivedIn).toEqual([])
    expect(branch('main').longLivedIn).toEqual(['origin/main'])
  })

  it('measures against the branches that the names and prefixes it is given make long-lived', async () => {
    const read = (longLivedNames: string[], longLivedPrefixes: string[]): Promise<ProjectFacts> =>
      readProjectFacts(git, project, null, NOW, { longLivedNames, longLivedPrefixes })
    const of = (result: ProjectFacts, name: string): BranchFacts => result.branches.find((b) => b.name === name)!

    const named = await read(['lab'], [])
    expect(named.longLivedBranches).toEqual(['origin/lab', 'origin/main'])
    expect(of(named, 'dev').isLongLived).toBe(false)
    expect(of(named, 'in-dev')).toMatchObject({ longLivedIn: [], mergedInto: null })

    const prefixed = await read([], ['de'])
    expect(prefixed.longLivedBranches).toEqual(['origin/dev', 'origin/main'])
    expect(of(prefixed, 'in-dev')).toMatchObject({ longLivedIn: ['origin/dev'], mergedInto: 'origin/dev' })

    // The default branch stays long-lived with both lists empty.
    const none = await read([], [])
    expect(none.longLivedBranches).toEqual(['origin/main'])
    expect(of(none, 'main').isLongLived).toBe(true)
    expect(of(none, 'lab').isLongLived).toBe(false)
  })

  it('keeps the first of them as the branch it is merged into', () => {
    expect(branch('promoted').mergedInto).toBe('origin/dev')
    expect(branch('in-dev').mergedInto).toBe('origin/dev')
    expect(branch('squashed').mergedInto).toBeNull()
  })

  it('lists the long-lived branches that contain the squash commit of a merged merge request', () => {
    const byIid = new Map(branch('squashed').mergeRequests.map((m) => [m.iid, m]))
    expect(byIid.get(1)).toMatchObject({ tipCovered: true, squashIn: ['origin/dev', 'origin/lab'] })
    // the squash commit is not in the repository
    expect(byIid.get(2)).toMatchObject({ tipCovered: true, squashIn: null })
    // not squashed
    expect(byIid.get(3)).toMatchObject({ tipCovered: true, squashCommitSha: null, squashIn: null })
    // saved before the field existed
    expect(byIid.get(4)).toMatchObject({ tipCovered: true, squashCommitSha: null, squashIn: null })
  })

  it('does not look for the squash commit of a merge request that does not cover the tip', () => {
    expect(branch('untouched').mergeRequests).toMatchObject([{ iid: 5, tipCovered: false, squashIn: null }])
    expect(branch('promoted').mergeRequests).toMatchObject([{ iid: 6, tipCovered: true, squashIn: null }])
  })
})

describe('the default branch', () => {
  let root: string
  beforeAll(() => {
    root = makeTempDir()
  })
  afterAll(() => removeDir(root))

  /** The facts of a repository whose `origin` has these branches, and an `origin/HEAD` when one is given. */
  async function read(name: string, remoteBranches: string[], head?: string): Promise<ProjectFacts> {
    const repo = join(root, name)
    initRepo(repo)
    const sha = commit(repo, 'a.txt', 'one\n', 'first')
    for (const branch of remoteBranches) gitSync(repo, 'update-ref', `refs/remotes/origin/${branch}`, sha)
    if (head) gitSync(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${head}`)
    return readProjectFacts(createGit((await findTool('git')) as string), repo, null, NOW)
  }

  it('is the one origin/HEAD names, which makes it long-lived whatever its name', async () => {
    const facts = await read('head', ['main', 'trunk', 'feat-x'], 'trunk')
    expect(facts.defaultBranch).toBe('trunk')
    expect(facts.longLivedBranches).toEqual(['origin/main', 'origin/trunk'])
  })

  it('is the first of main, master and develop on the remote when origin/HEAD is not set', async () => {
    expect((await read('main', ['develop', 'main', 'master'])).defaultBranch).toBe('main')
    expect((await read('master', ['develop', 'master'])).defaultBranch).toBe('master')
    expect((await read('develop', ['develop', 'feat-x'])).defaultBranch).toBe('develop')
    expect((await read('none', ['feat-x'])).defaultBranch).toBeNull()
  })
})

describe('the time of the newest reflog entry', () => {
  const COMMITTED = '2020-01-01T00:00:00Z'
  const CREATED = '2021-02-03T04:05:06Z'
  const MOVED = '2022-03-04T05:06:07Z'
  let root: string
  let project: string
  let git: Git

  /** Runs `action` with the date git gives to the commits and to the reflog entries it writes. */
  function at(date: string, action: () => void): void {
    vi.stubEnv('GIT_COMMITTER_DATE', date)
    try {
      action()
    } finally {
      vi.unstubAllEnvs()
    }
  }

  const reflogFile = (name: string): string => join(project, '.git', 'logs', 'refs', 'heads', name)

  async function lastReflogAt(name: string): Promise<number | null> {
    const facts = await readProjectFacts(git, project, null, NOW)
    const found = facts.branches.find((b) => b.name === name)
    if (!found) throw new Error(`no branch ${name}`)
    // Only such a branch has its reflog read.
    expect(found).toMatchObject({ mergedInto: 'origin/main', upstream: null, tipDate: Date.parse(COMMITTED) })
    return found.lastReflogAt
  }

  beforeAll(async () => {
    root = makeTempDir('cockpit-reflog-')
    project = join(root, 'project')
    initRepo(project)
    at(COMMITTED, () => {
      const sha = commit(project, 'a.txt', 'one\n', 'first')
      gitSync(project, 'update-ref', 'refs/remotes/origin/main', sha)
    })
    git = createGit((await findTool('git')) as string)
  })
  afterAll(() => removeDir(root))

  it('is now for a branch just created from an old commit', async () => {
    gitSync(project, 'branch', 'just-created', 'main')
    expect(Math.abs(((await lastReflogAt('just-created')) ?? 0) - Date.now())).toBeLessThan(120_000)
  })

  it('is the time of the entry, not of the commit it points to', async () => {
    at(CREATED, () => gitSync(project, 'branch', 'feat/created', 'main'))
    expect(await lastReflogAt('feat/created')).toBe(Date.parse(CREATED))
  })

  it('is the one of the last entry when the branch moved after its creation', async () => {
    at(CREATED, () => gitSync(project, 'branch', 'moved', 'main'))
    at(MOVED, () => {
      const other = gitSync(project, 'commit-tree', '-m', 'other', 'main^{tree}')
      gitSync(project, 'update-ref', 'refs/heads/moved', other)
      gitSync(project, 'update-ref', 'refs/heads/moved', 'refs/heads/main')
    })
    expect(await lastReflogAt('moved')).toBe(Date.parse(MOVED))
  })

  it('is null when the branch has no reflog', async () => {
    gitSync(project, 'branch', 'no-reflog', 'main')
    rmSync(reflogFile('no-reflog'))
    expect(await lastReflogAt('no-reflog')).toBeNull()
  })

  it('is null when the reflog cannot be read', async () => {
    gitSync(project, 'branch', 'broken-reflog', 'main')
    writeFileSync(reflogFile('broken-reflog'), 'not a reflog\n')
    expect(await lastReflogAt('broken-reflog')).toBeNull()
  })
})

describe('credentials in the origin URL', () => {
  const stripped: [string, string][] = [
    ['https://user:secret@gitlab.example.com/g/p.git', 'https://gitlab.example.com/g/p.git'],
    ['https://oauth2:glpat-abc123@gitlab.example.com/g/p.git', 'https://gitlab.example.com/g/p.git'],
    ['https://token@gitlab.example.com:8443/g/sub/p', 'https://gitlab.example.com:8443/g/sub/p'],
    ['HTTP://user:pa@ss@host.example.com/g/p.git', 'HTTP://host.example.com/g/p.git'],
    ['ssh://git@gitlab.example.com:2222/g/p.git', 'ssh://gitlab.example.com:2222/g/p.git'],
    ['ssh://user:secret@gitlab.example.com/g/p.git', 'ssh://gitlab.example.com/g/p.git'],
    ['https://gitlab.example.com/g/p.git?x=a@b', 'https://gitlab.example.com/g/p.git?x=a@b']
  ]
  it.each(stripped)('strips the userinfo of %s', (url, expected) => {
    expect(stripUserinfo(url)).toBe(expected)
  })

  it.each([
    'git@gitlab.example.com:g/p.git',
    'gitlab.example.com:g/p.git',
    'https://gitlab.example.com/g/p.git',
    '/local/path/repo.git',
    'file:///local/path/repo.git',
    ''
  ])('keeps %s as it is', (url) => {
    expect(stripUserinfo(url)).toBe(url)
  })

  it('leaves a URL that parseOrigin can still read', () => {
    expect(parseOrigin(stripUserinfo('https://oauth2:secret@gitlab.example.com/g/sub/p.git'))).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'g/sub/p'
    })
    expect(parseOrigin(stripUserinfo('ssh://git@gitlab.example.com:2222/g/p.git'))).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'g/p'
    })
    expect(parseOrigin(stripUserinfo('git@gitlab.example.com:g/p.git'))).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'g/p'
    })
  })

  it('stores the origin of a project without its credentials', async () => {
    const dir = makeTempDir('cockpit-origin-')
    try {
      initRepo(dir)
      gitSync(dir, 'remote', 'add', 'origin', 'https://oauth2:glpat-secret@gitlab.example.com/g/p.git')
      const read = await readProjectFacts(createGit((await findTool('git')) as string), dir, null, NOW)
      expect(read.origin).toBe('https://gitlab.example.com/g/p.git')
      expect(JSON.stringify(read)).not.toContain('secret')
    } finally {
      removeDir(dir)
    }
  })
})

describe('pure helpers', () => {
  it('classifies worktree origins by their path', () => {
    expect(worktreeOrigin('/Users/x/proj/.claude/worktrees/quick-owl-0a1b2c')).toBe('claude-app')
    expect(worktreeOrigin('/Users/x/proj/.claude/worktrees/my-feature')).toBe('claude')
    expect(worktreeOrigin('/Users/x/.cursor/worktrees/p/abc')).toBe('cursor')
    expect(worktreeOrigin('/private/var/folders/ab/cd/T/wt')).toBe('tmp')
    expect(worktreeOrigin('/tmp/wt')).toBe('tmp')
    expect(worktreeOrigin('/Users/x/dev/wt')).toBe('other')
  })

  it('knows the long-lived names', () => {
    const rules = { longLivedNames: ['main'], longLivedPrefixes: ['release/'] }
    expect(isLongLivedName('main', null, rules)).toBe(true)
    expect(isLongLivedName('release/1.2', null, rules)).toBe(true)
    expect(isLongLivedName('trunk', 'trunk', rules)).toBe(true)
    expect(isLongLivedName('feat-x', 'main', rules)).toBe(false)
  })

  it('takes the names and prefixes it is given, and always the default branch', () => {
    const rules = { longLivedNames: ['next'], longLivedPrefixes: ['rel-'] }
    expect(isLongLivedName('next', null, rules)).toBe(true)
    expect(isLongLivedName('rel-2', null, rules)).toBe(true)
    expect(isLongLivedName('main', null, rules)).toBe(false)
    expect(isLongLivedName('release/1.2', null, rules)).toBe(false)
    const empty = { longLivedNames: [], longLivedPrefixes: [] }
    expect(isLongLivedName('main', 'main', empty)).toBe(true)
    expect(isLongLivedName('develop', 'main', empty)).toBe(false)
  })

  it('parses worktree list --porcelain', () => {
    const text = [
      'worktree /r',
      'HEAD aaa',
      'branch refs/heads/main',
      '',
      'worktree /r wt',
      'HEAD bbb',
      'detached',
      'locked because of reasons',
      '',
      'worktree /gone',
      'HEAD ccc',
      'branch refs/heads/x',
      'prunable gitdir file points to non-existent location'
    ].join('\n')
    expect(parseWorktreeList(text)).toEqual([
      { path: '/r', head: 'aaa', branch: 'main', detached: false, locked: false, lockReason: null, prunable: false },
      { path: '/r wt', head: 'bbb', branch: null, detached: true, locked: true, lockReason: 'because of reasons', prunable: false },
      { path: '/gone', head: 'ccc', branch: 'x', detached: false, locked: false, lockReason: null, prunable: true }
    ])
  })
})

describe('countCommitsBetween', () => {
  let fixture: Fixture
  let git: Git

  beforeAll(async () => {
    fixture = buildFixture()
    git = createGit((await findTool('git')) as string)
  })
  afterAll(() => fixture.cleanup())

  const count = (from: string, to: string) => countCommitsBetween(git, fixture.project, from, to)

  it('counts the commits of a local branch, a remote branch and HEAD that the commit does not have', async () => {
    const base = fixture.sha['base'] as string
    expect(await count(base, 'refs/heads/feat-pushed')).toBe(1)
    expect(await count(base, 'refs/remotes/origin/main')).toBe(1)
    expect(await count(base.slice(0, 7), 'refs/heads/feat-ahead')).toBe(2)
    expect(await count(base, 'HEAD')).toBe(1)
  })

  it('counts zero when the commit is the tip or reaches it, and counts only what the commit does not have', async () => {
    const tip = fixture.sha['feat-pushed'] as string
    expect(await count(tip, 'refs/heads/feat-pushed')).toBe(0)
    expect(await count(fixture.sha['main'] as string, 'refs/remotes/origin/main')).toBe(0)
    expect(await count(fixture.sha['main'] as string, 'refs/heads/feat-pushed')).toBe(1)
    expect(await count(fixture.sha['base'] as string, 'refs/heads/main')).toBe(1)
  })

  it('gives null, never an error, for a commit that is not in the repository or a ref that does not exist', async () => {
    expect(await count('deadbeef0', 'refs/heads/main')).toBeNull()
    expect(await count(fixture.sha['base'] as string, 'refs/heads/no-such-branch')).toBeNull()
  })

  it('gives null for arguments the allow-list refuses', async () => {
    const base = fixture.sha['base'] as string
    expect(await count('--all', 'refs/heads/main')).toBeNull()
    expect(await count(base, 'refs/heads/a..b')).toBeNull()
    expect(await count(base, 'main')).toBeNull()
    expect(await count(base, '')).toBeNull()
  })

  it('reads the repository only: nothing in it changes', async () => {
    const before = gitSync(fixture.project, 'for-each-ref', '--format=%(refname) %(objectname)')
    await count(fixture.sha['base'] as string, 'refs/heads/feat-pushed')
    expect(gitSync(fixture.project, 'for-each-ref', '--format=%(refname) %(objectname)')).toBe(before)
  })

  it('gives null for an abbreviated hash that is also the name of a branch, and still counts with the full hash', async () => {
    const root = makeTempDir()
    try {
      const repo = `${root}/ambiguous`
      initRepo(repo)
      const first = commit(repo, 'a.txt', '1\n', 'first')
      commit(repo, 'a.txt', '2\n', 'second')
      const prefix = first.slice(0, 7)
      // Git takes the branch for the abbreviated name, exits 0 and only warns on stderr.
      gitSync(repo, 'branch', prefix, 'HEAD')
      const counts = (from: string) => countCommitsBetween(git, repo, from, 'refs/heads/main')
      expect(await counts(prefix)).toBeNull()
      expect(await counts(first)).toBe(1)
    } finally {
      removeDir(root)
    }
  })
})
