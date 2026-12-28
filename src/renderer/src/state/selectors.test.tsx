import { describe, expect, it } from 'vitest'
import type { ItemClass, Project, SessionView, Snapshot, Snooze } from '@shared/model'
import { makeSession } from '../mock/factories'
import { testSnapshot, P } from '../test/fixtures'
import {
  DEFAULT_SHOWN_CLASSES,
  buildOverview,
  classCountsOfBranches,
  cloudSessionsOnBranch,
  countProject,
  countSessions,
  filterBranches,
  groupDigestsByProject,
  groupSessionsByProject,
  hasGitHubProject,
  matchesQuery,
  oldestLocalRead,
  oldestMergeRequestRead,
  openMergeRequests,
  projectProblems,
  readFailure,
  sortBranches,
  sortSessions,
  summarize
} from './selectors'

const snapshot = testSnapshot(1_800_000_000_000)

function projectOf(path: string) {
  const project = snapshot.projects.find((p) => p.id === path)
  if (!project) throw new Error(`no project ${path}`)
  return project
}

describe('counts', () => {
  it('counts one project', () => {
    const sessions = groupSessionsByProject(snapshot.sessions).get(P.alpha) ?? []
    const digests = groupDigestsByProject(snapshot.digests).get(P.alpha) ?? []
    const counts = countProject(projectOf(P.alpha), sessions, digests)
    expect(counts.sessions).toEqual({ waiting: 1, running: 1, idle: 0, snoozed: 0, total: 2 })
    expect(counts.extraWorktrees).toBe(2)
    expect(counts.dirtyWorktrees).toBe(1)
    expect(counts.unmergedBranches).toBe(2)
    expect(counts.classes).toEqual({ pending: 1, review: 1, safe: 1, keep: 1 })
    expect(counts.stashes).toBe(1)
    expect(counts.openMergeRequests).toBe(1)
    expect(counts.digests).toBe(5)
  })

  it('counts no digest for a project without one, and never makes it active or a problem', () => {
    const delta = buildOverview(snapshot).active.find((r) => r.project.name === 'delta')!
    expect(delta.counts.digests).toBe(0)
    const echo = buildOverview(snapshot).quiet.find((r) => r.project.name === 'echo')!
    expect(echo.counts.digests).toBe(1)
    expect(echo.project.active).toBe(false)
    expect(summarize(snapshot)).toEqual(summarize({ ...snapshot, digests: [] }))
  })

  it('groups the digests by project, keeping their order, and collects the ones outside projects', () => {
    const groups = groupDigestsByProject(snapshot.digests)
    expect(groups.get(P.alpha)!.map((d) => d.title)).toEqual([
      'Search ranking decisions',
      'Index build profile',
      'Cache spike dead ends',
      'Release checklist',
      'Legacy importer'
    ])
    expect(groups.get(null)!.map((d) => d.title)).toEqual(['Vendor API quirks', 'Untethered ideas'])
  })

  it('counts a detached worktree once and leaves a branch worktree to its branch', () => {
    const base = projectOf(P.alpha)
    const detached = {
      ...base.worktrees[0]!,
      path: '/tmp/detached',
      branch: null,
      detached: true,
      unmerged: true,
      verdict: { class: 'review' as const, reason: 'detached-local-commits' }
    }
    const counts = countProject({ ...base, worktrees: [...base.worktrees, detached] }, [], [])
    expect(counts.classes.review).toBe(2)
    expect(counts.classes.keep).toBe(1)
    expect(counts.unmergedBranches).toBe(3)
  })

  it('summarizes the sessions and the active projects', () => {
    expect(summarize(snapshot)).toEqual({ waiting: 1, running: 2, idle: 2, snoozed: 0, activeProjects: 4, problems: 1 })
  })

  it('lists each open merge request once', () => {
    expect(openMergeRequests(projectOf(P.alpha)).map((m) => m.iid)).toEqual([12])
  })
})

describe('branches kept as reference', () => {
  /** charlie, whose only unmerged branch has the given mark. */
  function charlie(reference: { note: string; held: boolean }): Project {
    const project = projectOf(P.charlie)
    return { ...project, branches: project.branches.map((b) => ({ ...b, reference })) }
  }
  const rowOf = (project: Project) => ({
    project,
    sessions: [],
    snoozed: [],
    digests: [],
    counts: countProject(project, [], [])
  })

  it('does not count a branch whose mark holds among the unmerged ones', () => {
    expect(countProject(charlie({ note: '', held: true }), [], []).unmergedBranches).toBe(0)
    expect(countProject(charlie({ note: '', held: false }), [], []).unmergedBranches).toBe(1)
  })

  it('finds a project by the note of a kept branch, not by one that no longer holds', () => {
    expect(matchesQuery(rowOf(charlie({ note: 'Arrow layout', held: true })), 'arrow')).toBe(true)
    expect(matchesQuery(rowOf(charlie({ note: 'Arrow layout', held: false })), 'arrow')).toBe(false)
  })
})

describe('snoozed sessions', () => {
  const session = (id: string, snooze: Snooze | null, lastActivityAt = 0): SessionView =>
    makeSession({ id, state: 'waiting', lastActivityAt, snooze })

  it('are counted apart, whatever their state', () => {
    expect(countSessions([session('a', null), session('b', { at: 1, until: 2 })])).toEqual({
      waiting: 1,
      running: 0,
      idle: 0,
      snoozed: 1,
      total: 2
    })
  })

  it('come last: the first to come back first, then those without an end', () => {
    const sorted = sortSessions([
      session('never', { at: 1, until: null }, 9),
      session('late', { at: 1, until: 20 }, 8),
      session('soon', { at: 1, until: 10 }, 7),
      makeSession({ id: 'idle' })
    ])
    expect(sorted.map((s) => s.id)).toEqual(['idle', 'soon', 'late', 'never'])
  })

  it('are found by the filter, with the project they are in', () => {
    const sessions = snapshot.sessions.map((s) => (s.id === 'local_b1' ? { ...s, snooze: { at: 1, until: null } } : s))
    const [bravo] = buildOverview({ ...snapshot, sessions }, 'config loader').active
    expect(bravo?.sessions).toEqual([])
    expect(bravo?.snoozed.map((s) => s.id)).toEqual(['local_b1'])
  })
})

describe('overview', () => {
  it('splits active and quiet projects and keeps sessions outside projects apart', () => {
    const overview = buildOverview(snapshot)
    // delta is not active but its read failed, so it is listed with the active ones.
    expect(overview.active.map((r) => r.project.name)).toEqual(['alpha', 'bravo', 'foxtrot', 'charlie', 'delta'])
    expect(overview.quiet.map((r) => r.project.name)).toEqual(['echo'])
    expect(overview.outside.map((s) => s.id)).toEqual(['local_x1'])
  })

  it('puts waiting first, then running, then the most recent activity', () => {
    const names = buildOverview(snapshot).active.map((r) => r.project.name)
    expect(names.slice(0, 2)).toEqual(['alpha', 'bravo'])
    expect(names.indexOf('foxtrot')).toBeLessThan(names.indexOf('charlie'))
  })

  it('orders the sessions of a project: waiting, running, idle', () => {
    const alpha = buildOverview(snapshot).active[0]!
    expect(alpha.sessions.map((s) => s.state)).toEqual(['waiting', 'running'])
  })

  it('filters on names, branches and session titles, all terms required', () => {
    expect(buildOverview(snapshot, 'bravo').active.map((r) => r.project.name)).toEqual(['bravo'])
    expect(buildOverview(snapshot, 'SPIKE/cache').active.map((r) => r.project.name)).toEqual(['alpha'])
    expect(buildOverview(snapshot, 'config loader').active.map((r) => r.project.name)).toEqual(['bravo'])
    expect(buildOverview(snapshot, 'alpha loader').active).toEqual([])
    const none = buildOverview(snapshot, 'zzz')
    expect(none.active.length + none.quiet.length + none.outside.length).toBe(0)
    expect(none.filtered).toBe(true)
  })

  it('filters the sessions outside projects too', () => {
    expect(buildOverview(snapshot, 'scratch pad').outside).toHaveLength(1)
    expect(buildOverview(snapshot, 'bravo').outside).toHaveLength(0)
  })

  it('filters on the title, summary and branch of the digests of a project', () => {
    expect(buildOverview(snapshot, 'config loader migration').active.map((r) => r.project.name)).toEqual(['bravo'])
    expect(buildOverview(snapshot, 'order of the migration').active.map((r) => r.project.name)).toEqual(['bravo'])
    expect(buildOverview(snapshot, 'build cache').quiet.map((r) => r.project.name)).toEqual(['echo'])
    expect(buildOverview(snapshot, 'ranking').active.map((r) => r.project.name)).toEqual(['alpha'])
  })

  it('lists the digests outside projects and filters them on title, summary and project path', () => {
    expect(buildOverview(snapshot).outsideDigests.map((d) => d.title)).toEqual(['Vendor API quirks', 'Untethered ideas'])
    expect(buildOverview(snapshot, 'vendor api').outsideDigests).toHaveLength(1)
    expect(buildOverview(snapshot, 'documentation does not say').outsideDigests).toHaveLength(1)
    expect(buildOverview(snapshot, 'legacy-tool').outsideDigests).toHaveLength(1)
    expect(buildOverview(snapshot, 'bravo').outsideDigests).toHaveLength(0)
    const none = buildOverview(snapshot, 'zzz')
    expect(none.outsideDigests).toEqual([])
  })

  it('matches every project on an empty query', () => {
    const row = buildOverview(snapshot).active[0]!
    expect(matchesQuery(row, '   ')).toBe(true)
  })
})

function withProject(id: string, change: (p: Project) => Project): Snapshot {
  return { ...snapshot, projects: snapshot.projects.map((p) => (p.id === id ? change(p) : p)) }
}

describe('read failure', () => {
  const echo = projectOf(P.echo)

  it('is null for a project that was read', () => {
    expect(readFailure(echo)).toBeNull()
  })

  it('points to the earlier successful read when only the error is there', () => {
    const failure = readFailure({ ...echo, local: { state: 'failed', error: 'boom' } })
    expect(failure).toEqual({ message: 'boom', earlierReadAt: echo.readAt })
  })

  it('has no earlier read when the failed read gave the data', () => {
    const failure = readFailure({
      ...echo,
      local: { state: 'failed', error: 'boom' },
      notes: [{ code: 'read-failed', detail: 'git status exited with code 128' }]
    })
    expect(failure).toEqual({ message: 'boom', earlierReadAt: null })
  })

  it('still fails while the project is read again with the earlier error', () => {
    expect(readFailure({ ...echo, local: { state: 'reading', error: 'boom' } })?.earlierReadAt).toBe(echo.readAt)
  })

  it('takes the message from the note, then falls back to a fixed text', () => {
    const noted = { ...echo, notes: [{ code: 'read-failed', detail: 'git status exited with code 128' }] }
    expect(readFailure(noted)?.message).toBe('git status exited with code 128')
    expect(readFailure({ ...noted, notes: [{ code: 'read-failed' }] })?.message).toBe('The local read failed')
    expect(readFailure({ ...echo, local: { state: 'failed', error: null } })?.message).toBe('The local read failed')
  })
})

describe('project problems', () => {
  it('has none for a healthy project', () => {
    expect(projectProblems(projectOf(P.alpha))).toEqual([])
  })

  it('lists read, fetch, merge request and issue problems in that order', () => {
    const project: Project = {
      ...projectOf(P.echo),
      local: { state: 'failed', error: 'not a git repository' },
      network: {
        ...projectOf(P.echo).network,
        fetchError: 'could not resolve host',
        mergeRequestsError: 'glab: 401',
        issuesError: 'gh: 401'
      }
    }
    expect(projectProblems(project)).toEqual([
      { kind: 'read', message: 'not a git repository' },
      { kind: 'fetch', message: 'could not resolve host' },
      { kind: 'merge-requests', message: 'glab: 401' },
      { kind: 'issues', message: 'gh: 401' }
    ])
  })

  it('tells a project on github.com from the others by its remote', () => {
    const withOrigin = (origin: string | null): Project[] => [{ ...projectOf(P.echo), origin }]
    for (const origin of ['git@github.com:alex/echo.git', 'https://github.com/alex/echo', 'ssh://git@github.com/alex/echo.git']) {
      expect(hasGitHubProject(withOrigin(origin))).toBe(true)
    }
    for (const origin of ['git@gitlab.example.com:acme/echo.git', 'https://notgithub.com/alex/echo', 'git@github.company.com:a/b.git', null]) {
      expect(hasGitHubProject(withOrigin(origin))).toBe(false)
    }
    expect(hasGitHubProject([])).toBe(false)
  })

  it('counts a read that failed without a message', () => {
    const project: Project = { ...projectOf(P.echo), local: { state: 'failed', error: null } }
    expect(projectProblems(project).map((p) => p.kind)).toEqual(['read'])
  })

  it('lists a quiet project with a problem among the active ones, and counts it in the summary', () => {
    const quiet = projectOf(P.echo)
    expect(quiet.active).toBe(false)
    const failing = withProject(P.echo, (p) => ({
      ...p,
      network: { ...p.network, fetchError: 'could not resolve host' }
    }))
    const overview = buildOverview(failing)
    expect(overview.active.map((r) => r.project.name)).toContain('echo')
    expect(overview.quiet).toEqual([])
    expect(overview.summary.problems).toBe(2)
    expect(overview.summary.activeProjects).toBe(4)
    expect(overview.active.find((r) => r.project.name === 'echo')!.project.active).toBe(false)
  })
})

describe('data age', () => {
  it('takes the oldest read, leaving a failed project out of the local one', () => {
    const delta = projectOf(P.delta)
    expect(oldestLocalRead({ ...snapshot, projects: [{ ...delta, readAt: 1 }, ...snapshot.projects.filter((p) => p.id !== P.delta)] })).toBe(
      Math.min(...snapshot.projects.filter((p) => p.id !== P.delta).map((p) => p.readAt))
    )
  })

  it('leaves out a failed project that is being read again, whose readAt is an old one', () => {
    const others = snapshot.projects.filter((p) => p.id !== P.delta)
    const rereading = { ...projectOf(P.delta), local: { state: 'reading' as const, error: 'x' }, readAt: 1 }
    expect(oldestLocalRead({ ...snapshot, projects: [rereading, ...others] })).toBe(
      Math.min(...others.map((p) => p.readAt))
    )
  })

  it('takes the oldest merge request read among projects that have one', () => {
    const reads = snapshot.projects.flatMap((p) => (p.mergeRequestData ? [p.mergeRequestData.readAt] : []))
    expect(oldestMergeRequestRead(snapshot.projects)).toBe(Math.min(...reads))
    expect(oldestMergeRequestRead([projectOf(P.echo)])).toBeNull()
  })
})

describe('branches', () => {
  const branches = projectOf(P.alpha).branches

  it('counts branches by class', () => {
    expect(classCountsOfBranches(branches)).toEqual({ pending: 1, review: 1, safe: 1, keep: 1 })
  })

  it('hides safe and keep by default and sorts by class', () => {
    const shown = filterBranches(branches, new Set<ItemClass>(DEFAULT_SHOWN_CLASSES))
    expect(shown.map((b) => b.name)).toEqual(['feat/search', 'spike/cache'])
  })

  it('shows what is asked for', () => {
    expect(filterBranches(branches, new Set<ItemClass>(['safe', 'keep'])).map((b) => b.name)).toEqual([
      'fix/typo',
      'main'
    ])
    expect(filterBranches(branches, new Set<ItemClass>())).toEqual([])
    expect(sortBranches(branches).map((b) => b.verdict.class)).toEqual(['pending', 'review', 'safe', 'keep'])
  })
})

describe('cloudSessionsOnBranch', () => {
  const cloud = makeSession({ id: 'session_1', source: 'cloud', cwd: null, branch: 'claude/feat' })
  const local = makeSession({ id: 'local_1', branch: 'claude/feat' })

  it('takes the cloud sessions of the branch, by its name or by its upstream', () => {
    const on = (name: string, upstream: string | null) => cloudSessionsOnBranch([cloud, local], { name, upstream })
    expect(on('claude/feat', null)).toEqual([cloud])
    expect(on('feat', 'origin/claude/feat')).toEqual([cloud])
    expect(on('feat', null)).toEqual([])
  })

  it('leaves out a cloud session without a branch', () => {
    expect(cloudSessionsOnBranch([{ ...cloud, branch: null }], { name: 'x', upstream: null })).toEqual([])
  })
})
