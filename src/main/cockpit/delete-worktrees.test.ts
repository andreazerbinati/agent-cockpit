// Deleting worktrees with the real git readers and the real classes, over throwaway repositories.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorktreeInspection, WorktreeRef, WorktreeTarget } from '@shared/worktree-deletion'
import { classifyProject } from '../scan/classify'
import {
  countCommitsLostWith,
  createGit,
  deleteBranchAt,
  findTool,
  readProjectFacts,
  readWorktreeState,
  removeWorktreeAt
} from '../scan/git'
import { commit, git as gitSync, initRepo, makeTempDir, removeDir } from '../scan/git/testRepos'
import { createCockpit, type Cockpit } from './cockpit'
import { createHarness, makeSession, type World } from './testing'

let root: string
let one: string
let two: string
let world: World
let cockpit: Cockpit

/** The path of a worktree of these tests. */
const at = (name: string): string => join(root, 'wt', name)
const ref = (name: string, projectId = one): WorktreeRef => ({ projectId, path: at(name) })

beforeEach(async () => {
  root = makeTempDir()
  one = join(root, 'one')
  two = join(root, 'two')
  for (const repo of [one, two]) {
    initRepo(repo)
    writeFileSync(join(repo, '.gitignore'), '.env\nnested/\n')
    gitSync(repo, 'add', '.gitignore')
    const base = commit(repo, 'a.txt', 'a\n', 'first')
    gitSync(repo, 'update-ref', 'refs/remotes/origin/main', base)
  }
  gitSync(one, 'worktree', 'add', '-q', '-b', 'spike', at('spike'))
  commit(at('spike'), 's.txt', 's\n', 'spike')
  gitSync(one, 'worktree', 'add', '-q', '--detach', at('detached'))
  commit(at('detached'), 'd.txt', 'd\n', 'only here')
  gitSync(two, 'worktree', 'add', '-q', '-b', 'merged', at('merged'))

  const runner = createGit((await findTool('git')) as string)
  const harness = createHarness()
  world = harness.world
  world.settings.folders = [root]
  world.paths = [one, two]
  const { deps } = harness
  cockpit = createCockpit({
    ...deps,
    classify: classifyProject,
    git: {
      ...deps.git!,
      readFacts: (path, mergeRequests, now, rules) => readProjectFacts(runner, path, mergeRequests, now, rules),
      deleteBranch: (path, branch, tip) => deleteBranchAt(runner, path, branch, tip),
      readWorktreeState: (path, worktree) => readWorktreeState(runner, path, worktree),
      removeWorktree: (path, worktree, state) => removeWorktreeAt(runner, path, worktree, state),
      countCommitsLostWith: (path, tip, gone) => countCommitsLostWith(runner, path, tip, gone)
    }
  })
  await cockpit.start()
})

afterEach(async () => {
  await cockpit.stop()
  removeDir(root)
})

const branches = (repo: string): string[] =>
  gitSync(repo, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')
const shown = (): string[] =>
  cockpit.getSnapshot().projects.flatMap((p) => p.worktrees.map((w) => w.path.slice(at('').length + 1)))
const setSessions = (...sessions: ReturnType<typeof makeSession>[]): void => {
  world.sessions = { ...world.sessions, sessions }
}

const confirm = (inspections: WorktreeInspection[], withBranches = false): WorktreeTarget[] =>
  inspections.map(({ projectId, path, state, branch }) => ({ projectId, path, state, branch: withBranches ? branch : null }))

async function inspectAndDelete(refs: WorktreeRef[], withBranches = false) {
  return cockpit.deleteWorktrees(confirm(await cockpit.inspectWorktrees(refs), withBranches))
}
const refusals = (deletions: { refusal: string | null }[]): (string | null)[] => deletions.map((d) => d.refusal)

describe('inspectWorktrees', () => {
  it('says what goes with each worktree, and with its branch', async () => {
    writeFileSync(join(at('spike'), 'new.txt'), 'x')
    writeFileSync(join(at('detached'), '.env'), 'x')
    const [spike, detached, merged] = await cockpit.inspectWorktrees([ref('spike'), ref('detached'), ref('merged', two)])
    // Read again: the file is newer than the last read of the project.
    expect(spike).toMatchObject({
      refusal: null,
      verdict: { class: 'pending', reason: 'uncommitted-work' },
      untracked: 1,
      branch: { branch: 'spike', tip: gitSync(one, 'rev-parse', 'spike') },
      lostCommits: 0,
      lostCommitsWithBranches: 1
    })
    expect(detached).toMatchObject({
      ignoredFiles: { names: ['.env'], total: 1 },
      branch: null,
      lostCommits: 1,
      lostCommitsWithBranches: 1
    })
    expect(merged).toMatchObject({ lostCommits: 0, lostCommitsWithBranches: 0 })
  })

  it('counts for a detached HEAD what only a branch that goes too would keep', async () => {
    gitSync(at('detached'), 'checkout', '-q', '--detach', 'spike')
    const [detached] = await cockpit.inspectWorktrees([ref('detached'), ref('spike')])
    expect(detached).toMatchObject({ lostCommits: 0, lostCommitsWithBranches: 1 })
  })

  it('offers no long-lived branch', async () => {
    gitSync(one, 'checkout', '-q', '--detach')
    gitSync(one, 'worktree', 'add', '-q', at('main'), 'main')
    const [main] = await cockpit.inspectWorktrees([ref('main')])
    expect(main).toMatchObject({ refusal: null, branch: null, lostCommitsWithBranches: 0 })
  })

  it('does not count as lost what a worktree that cannot go still holds', async () => {
    gitSync(one, 'worktree', 'add', '-q', '--detach', at('same'), gitSync(at('detached'), 'rev-parse', 'HEAD'))
    gitSync(one, 'worktree', 'lock', at('same'))
    const [detached, same] = await cockpit.inspectWorktrees([ref('detached'), ref('same')])
    expect(same!.refusal).toMatch(/locked/)
    expect(detached).toMatchObject({ refusal: null, lostCommits: 0 })
  })
})

describe('deleteWorktrees', () => {
  it('deletes worktrees of several projects, keeps their branches, and reads the projects again', async () => {
    const head = gitSync(at('detached'), 'rev-parse', 'HEAD')
    const deletions = await inspectAndDelete([ref('merged', two), ref('detached')])
    expect(deletions).toEqual([
      { ...ref('merged', two), refusal: null, head: gitSync(two, 'rev-parse', 'merged'), branch: null },
      { ...ref('detached'), refusal: null, head, branch: null }
    ])
    expect(existsSync(at('merged'))).toBe(false)
    expect(shown()).toEqual(['spike'])
    expect(branches(two)).toEqual(['main', 'merged'])
  })

  it('deletes the branch after the worktree when asked, and only the branch of that worktree', async () => {
    const tip = gitSync(one, 'rev-parse', 'spike')
    const [spike] = await inspectAndDelete([ref('spike')], true)
    expect(spike).toMatchObject({ refusal: null, branch: { branch: 'spike', tip, refusal: null } })
    expect(branches(one)).toEqual(['main'])

    const [target] = confirm(await cockpit.inspectWorktrees([ref('merged', two)]))
    const other = { branch: 'main', tip: gitSync(two, 'rev-parse', 'main') }
    const [merged] = await cockpit.deleteWorktrees([{ ...target!, branch: other }])
    expect(merged).toMatchObject({ refusal: null, branch: { refusal: expect.stringContaining('not the branch') } })
    expect(branches(two)).toEqual(['main', 'merged'])
  })

  it('goes on after a refusal, and leaves a worktree that has changed since with its branch', async () => {
    const targets = confirm(await cockpit.inspectWorktrees([ref('spike'), ref('detached')]), true)
    writeFileSync(join(at('spike'), 'new.txt'), 'x')
    const deletions = await cockpit.deleteWorktrees(targets)
    expect(refusals(deletions)).toEqual([expect.stringContaining('has changed since'), null])
    expect(deletions[0]!.branch).toBeNull()
    expect(shown()).toEqual(['spike', 'merged'])
    expect(branches(one)).toEqual(['main', 'spike'])
  })

  it('refuses one where a session started running after the inspection, and lets one that waits go', async () => {
    setSessions(makeSession('local_1', at('spike'), { state: 'waiting' }), makeSession('local_2', at('detached')))
    const targets = confirm(await cockpit.inspectWorktrees([ref('spike'), ref('detached')]))
    setSessions(makeSession('local_1', at('spike'), { state: 'waiting' }), makeSession('local_2', at('detached'), { state: 'running' }))
    expect(refusals(await cockpit.deleteWorktrees(targets))).toEqual([null, 'a session is running in it'])
    expect(existsSync(at('detached'))).toBe(true)
  })

  it('deletes nothing while the sessions cannot be read', async () => {
    const targets = confirm(await cockpit.inspectWorktrees([ref('spike')]))
    world.failSessions = true
    expect(refusals(await cockpit.deleteWorktrees(targets))).toEqual(['the open sessions could not be read'])
    expect(existsSync(at('spike'))).toBe(true)
  })

  it('does not take a worktree inside another one along, unless it is deleted too', async () => {
    // Ignored by the one around it, so git would delete it without a word.
    const nested = join(at('spike'), 'nested', 'inner')
    mkdirSync(join(at('spike'), 'nested'))
    gitSync(one, 'worktree', 'add', '-q', '--detach', nested)
    const inner = { projectId: one, path: nested }
    const [outer] = await cockpit.inspectWorktrees([ref('spike')])
    expect(outer!.refusal).toBe(`another checkout is inside it: ${nested}`)
    expect(refusals(await cockpit.deleteWorktrees([{ ...ref('spike'), state: outer!.state || 'x', branch: null }]))).toEqual([
      `another checkout is inside it: ${nested}`
    ])
    expect(existsSync(nested)).toBe(true)

    // The outer one is as it was confirmed only once the inner one is gone.
    const both = await inspectAndDelete([ref('spike'), inner])
    expect(both[1]!.refusal).toBeNull()
    expect(existsSync(nested)).toBe(false)
  })

  it('never touches a path that is not an extra worktree of the project', async () => {
    for (const path of [one, two, at('merged'), root]) {
      const [deletion] = await cockpit.deleteWorktrees([{ projectId: one, path, state: 'x', branch: null }])
      expect(deletion!.refusal).toBe('it is no longer a worktree of this project')
    }
    await expect(cockpit.deleteWorktrees([{ projectId: root, path: at('spike'), state: 'x', branch: null }])).rejects.toThrow(
      /Unknown project/
    )
    expect(shown().sort()).toEqual(['detached', 'merged', 'spike'])
  })

  it('removes the record of a worktree whose folder is gone, and then its branch', async () => {
    rmSync(at('merged'), { recursive: true })
    const [merged] = await inspectAndDelete([ref('merged', two)], true)
    expect(merged).toMatchObject({ refusal: null, branch: { branch: 'merged', refusal: null } })
    expect(branches(two)).toEqual(['main'])
  })
})

describe('the class of a worktree of the Claude app', () => {
  const verdict = async () => {
    await cockpit.refreshLocal(two)
    return cockpit.getSnapshot().projects.find((p) => p.id === two)!.worktrees[0]!.verdict
  }

  it('is Keep while an open session uses it, and then the one of any other worktree', async () => {
    world.appWorktrees = new Map([[at('merged'), 'local_1']])
    setSessions(makeSession('local_1', at('merged')))
    await cockpit.inspectWorktrees([ref('merged', two)])
    expect((await verdict()).reason).toBe('claude-app-managed')
    setSessions()
    await cockpit.inspectWorktrees([ref('merged', two)])
    expect((await verdict()).reason).not.toBe('claude-app-managed')
  })
})
