import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Branch, ClassifiedProject, ItemClass, ProjectFacts, Worktree } from '@shared/model'
import { readProjectFacts } from './facts'
import { cutCommits, parseGitLog, readProjectGraph } from './graph'
import { createGit, findTool } from './runner'
import type { Git } from './runner'
import { WEIRD_SUBJECT, buildFixture, commit, git as gitSync, initRepo, makeTempDir, removeDir } from './testRepos'
import { join } from 'node:path'
import type { Fixture } from './testRepos'

const US = '\x1f'
const record = (marker: string, hash: string, parents: string, decorations: string, subject: string): string =>
  [marker, hash, parents, decorations, 'Ann', '1700000000', '1700000100', subject].join(US) + '\0'

describe('parseGitLog', () => {
  it('keeps tabs, pipes, quotes and unit separators in subjects', () => {
    const subject = 'a\tb | c "d" \'e\' \x1f tail'
    const out = record('>', 'h1', 'p1 p2', 'HEAD -> feat, origin/feat, tag: v1', subject) + record('-', 'p1', '', '', 'fork')
    const commits = parseGitLog(out)
    expect(commits).toHaveLength(2)
    expect(commits[0]).toEqual({
      hash: 'h1',
      parents: ['p1', 'p2'],
      refs: ['HEAD', 'feat', 'origin/feat', 'tag: v1'],
      authorName: 'Ann',
      authorDate: 1_700_000_000_000,
      committerDate: 1_700_000_100_000,
      subject,
      boundary: false
    })
    expect(commits[1]).toMatchObject({ hash: 'p1', parents: [], refs: [], boundary: true })
  })

  it('ignores empty records', () => {
    expect(parseGitLog('')).toEqual([])
    expect(parseGitLog('\0\0')).toEqual([])
  })
})

describe('cutCommits', () => {
  const c = (hash: string, parents: string[], boundary = false) =>
    ({ hash, parents, refs: [], authorName: '', authorDate: 0, committerDate: 0, subject: '', boundary })
  it('keeps everything under the limit', () => {
    const commits = [c('a', ['b']), c('b', ['x']), c('x', [], true)]
    expect(cutCommits(commits, 2)).toEqual({ commits, truncated: false })
  })
  it('cuts at the limit and keeps only boundary commits that are parents of kept commits', () => {
    // b is a merge of c and the real fork point f; x is the boundary git adds for the cut after c
    const commits = [c('a', ['b']), c('b', ['c', 'f']), c('c', ['x']), c('x', [], true), c('f', [], true)]
    const result = cutCommits(commits, 2)
    expect(result.truncated).toBe(true)
    expect(result.commits.map((k) => k.hash)).toEqual(['a', 'b', 'f'])
  })
})

const classify = (f: ProjectFacts): ClassifiedProject => {
  const verdict = { class: 'pending' as ItemClass, reason: 'test' }
  const branches: Branch[] = f.branches.map((b) => ({
    ...b,
    verdict,
    unmerged: !b.isLongLived && b.mergedInto === null,
    reference: null,
    mergeRequest: null,
    longLivedMerges: []
  }))
  const worktrees: Worktree[] = f.worktrees.map((w) => ({
    ...w,
    verdict,
    unmerged: w.detached && (w.localOnlyCommits ?? 0) > 0
  }))
  return { ...f, branches, worktrees, stashes: f.stashes.map((s) => ({ ...s, verdict })) }
}

describe('readProjectGraph', () => {
  let fixture: Fixture
  let git: Git
  let facts: ProjectFacts
  let calls: string[][]

  beforeAll(async () => {
    fixture = buildFixture()
    const real = createGit((await findTool('git')) as string)
    calls = []
    git = {
      read: (repo, args, options) => {
        calls.push([...args])
        return real.read(repo, args, options)
      },
      fetchPrune: (repo) => real.fetchPrune(repo),
      deleteBranch: (repo, name) => real.deleteBranch(repo, name),
      removeWorktree: (repo, path, force) => real.removeWorktree(repo, path, force)
    }
    facts = await readProjectFacts(git, fixture.project, null, 1)
  })
  afterAll(() => fixture.cleanup())

  it('returns the unmerged work, bounded by the long-lived branches, with the fork point as boundary', async () => {
    const project = classify(facts)
    const graph = await readProjectGraph(git, project, 42)
    expect(graph.projectId).toBe(fixture.project)
    expect(graph.readAt).toBe(42)
    expect(graph.truncated).toBe(false)

    const tipLabels = graph.tips.map((t) => t.label).sort()
    expect(tipLabels).toEqual(
      ['feat-ahead', 'feat-local', 'feat-pushed', 'gone-branch', fixture.paths.wtDetached].sort()
    )
    expect(graph.tips.find((t) => t.label === fixture.paths.wtDetached)).toMatchObject({
      kind: 'detached-worktree',
      sha: fixture.sha['detachedAt']
    })
    expect(graph.longLived).toEqual([{ name: 'origin/main', sha: fixture.sha['main'] }])

    const byHash = new Map(graph.commits.map((c) => [c.hash, c]))
    const weird = byHash.get(fixture.sha['feat-local'] as string)
    expect(weird).toMatchObject({ subject: WEIRD_SUBJECT, authorName: 'Test Author', boundary: false })
    expect(weird?.refs).toContain('feat-local')
    // the merged branch and main are in the long-lived branch: not drawn as commits to review...
    expect(byHash.get(fixture.sha['merged-branch'] as string)).toBeUndefined()
    // ...except the fork point of the branches, which is the first commit
    const fork = byHash.get(fixture.sha['base'] as string)
    expect(fork?.boundary).toBe(true)
    expect(fork?.longLivedIn).toEqual(['origin/main'])
    // children before parents
    const index = (h: string): number => graph.commits.findIndex((c) => c.hash === h)
    for (const commit of graph.commits) {
      for (const parent of commit.parents) {
        if (byHash.has(parent)) expect(index(parent)).toBeGreaterThan(index(commit.hash))
      }
    }
    const real = graph.commits.filter((c) => !c.boundary)
    expect(real.map((c) => c.hash)).toEqual(expect.arrayContaining([
      fixture.sha['feat-pushed'],
      fixture.sha['feat-ahead'],
      fixture.sha['feat-ahead-pushed'],
      fixture.sha['gone-branch']
    ] as string[]))
  })

  it('cuts at maxCommits and says so', async () => {
    const graph = await readProjectGraph(git, classify(facts), 1, { maxCommits: 2 })
    expect(graph.truncated).toBe(true)
    expect(graph.commits.filter((c) => !c.boundary)).toHaveLength(2)
    const hashes = new Set(graph.commits.map((c) => c.hash))
    for (const c of graph.commits.filter((k) => k.boundary)) {
      expect(graph.commits.some((k) => k.parents.includes(c.hash))).toBe(true)
      expect(hashes.has(c.hash)).toBe(true)
    }
  })

  it('leaves out a branch kept as reference, and draws one whose mark no longer holds', async () => {
    const project = classify(facts)
    const mark = (held: boolean): ClassifiedProject => ({
      ...project,
      branches: project.branches.map((b) => (b.name === 'feat-ahead' ? { ...b, reference: { note: '', held } } : b))
    })
    const kept = await readProjectGraph(git, mark(true), 1)
    expect(kept.tips.map((t) => t.label)).not.toContain('feat-ahead')
    expect(kept.commits.map((c) => c.hash)).not.toContain(fixture.sha['feat-ahead'])
    expect(kept.tips.map((t) => t.label)).toContain('feat-pushed')
    const lapsed = await readProjectGraph(git, mark(false), 1)
    expect(lapsed.tips.map((t) => t.label)).toContain('feat-ahead')
    const shown = await readProjectGraph(git, mark(true), 1, { withKept: true })
    expect(shown.commits.map((c) => c.hash)).toContain(fixture.sha['feat-ahead'])
    // After the branches in flight, which win a commit that both are on.
    expect(shown.tips.filter((t) => t.kind === 'branch').at(-1)?.label).toBe('feat-ahead')
  })

  it('does not call git log when there is no tip', async () => {
    const project = classify(facts)
    const none: ClassifiedProject = {
      ...project,
      branches: project.branches.map((b) => ({ ...b, unmerged: false })),
      worktrees: project.worktrees.map((w) => ({ ...w, unmerged: false }))
    }
    calls.length = 0
    const graph = await readProjectGraph(git, none, 1)
    expect(graph.commits).toEqual([])
    expect(graph.tips).toEqual([])
    expect(calls.some((a) => a[0] === 'log')).toBe(false)
  })

  it('bounds nothing when the project has no long-lived remote branch', async () => {
    const project = classify(facts)
    const unbounded: ClassifiedProject = { ...project, longLivedBranches: [] }
    const graph = await readProjectGraph(git, unbounded, 1)
    expect(graph.longLived).toEqual([])
    // the whole history of the tips is returned, with no boundary commit
    expect(graph.commits.some((c) => c.boundary)).toBe(false)
    expect(graph.commits.some((c) => c.hash === fixture.sha['base'])).toBe(true)
  })
})

describe('readProjectGraph with two long-lived branches', () => {
  let root: string
  let project: string
  const sha: Record<string, string> = {}

  beforeAll(() => {
    root = makeTempDir()
    const origin = join(root, 'origin.git')
    project = join(root, 'project')
    initRepo(origin, true)
    initRepo(project)
    sha['base'] = commit(project, 'a.txt', 'a\n', 'base')
    gitSync(project, 'remote', 'add', 'origin', origin)
    gitSync(project, 'push', '-q', '-u', 'origin', 'main')
    gitSync(project, 'checkout', '-q', '-b', 'develop')
    sha['dev1'] = commit(project, 'd.txt', 'd\n', 'develop work')
    gitSync(project, 'push', '-q', 'origin', 'develop')
    gitSync(project, 'checkout', '-q', 'main')
    sha['main2'] = commit(project, 'm.txt', 'm\n', 'main work')
    gitSync(project, 'push', '-q', 'origin', 'main')
    for (const [name, from] of [['feat-main', 'main2'], ['feat-develop', 'dev1'], ['feat-both', 'base']] as const) {
      gitSync(project, 'checkout', '-q', '-b', name, sha[from] as string)
      sha[name] = commit(project, `${name}.txt`, 'x\n', `work of ${name}`)
    }
    gitSync(project, 'checkout', '-q', 'main')
    gitSync(project, 'fetch', '-q', 'origin')
  })
  afterAll(() => removeDir(root))

  it('reports, per fork point, the long-lived branches that contain it, in longLived order', async () => {
    const real = createGit((await findTool('git')) as string)
    const facts = await readProjectFacts(real, project, null, 1)
    const classified = { ...classify(facts), longLivedBranches: ['origin/main', 'origin/develop'] }
    const graph = await readProjectGraph(real, classified, 1)
    expect(graph.longLived.map((l) => l.name)).toEqual(['origin/main', 'origin/develop'])
    const boundaries = new Map(graph.commits.filter((c) => c.boundary).map((c) => [c.hash, c.longLivedIn]))
    expect(boundaries.get(sha['main2'] as string)).toEqual(['origin/main'])
    expect(boundaries.get(sha['dev1'] as string)).toEqual(['origin/develop'])
    expect(boundaries.get(sha['base'] as string)).toEqual(['origin/main', 'origin/develop'])
    for (const c of graph.commits.filter((k) => !k.boundary)) expect(c.longLivedIn).toBeUndefined()
  })

  it('leaves the field absent when the call fails', async () => {
    const real = createGit((await findTool('git')) as string)
    const facts = await readProjectFacts(real, project, null, 1)
    const failing: Git = {
      ...real,
      read: (repo, args, options) =>
        args[0] === 'for-each-ref' && args.some((a) => a.startsWith('--contains='))
          ? Promise.resolve({ code: 128, stdout: '', stderr: 'boom' })
          : real.read(repo, args, options)
    }
    const graph = await readProjectGraph(failing, { ...classify(facts), longLivedBranches: ['origin/main', 'origin/develop'] }, 1)
    const boundaryCommits = graph.commits.filter((c) => c.boundary)
    expect(boundaryCommits.length).toBeGreaterThan(0)
    for (const c of boundaryCommits) expect(c.longLivedIn).toBeUndefined()
  })
})
