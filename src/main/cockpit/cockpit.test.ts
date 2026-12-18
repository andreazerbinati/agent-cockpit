import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '@shared/model'
import { createCockpit, systemTimers, type Cockpit } from './cockpit'
import {
  createHarness,
  deferred,
  makeBranch,
  makeMergeRequestData,
  makeProject,
  makeSession,
  makeWorktree,
  type Harness,
  type HarnessOptions
} from './testing'

const savedProject = (path: string): Project => ({
  ...makeProject(path),
  id: path,
  active: false,
  sessionIds: [],
  local: { state: 'idle', error: null },
  network: { state: 'idle', fetchedAt: 5, fetchError: null, mergeRequestsError: null }
})

let current: Cockpit | null = null

function build(options: HarnessOptions = {}): { h: Harness; cockpit: Cockpit } {
  const h = createHarness(options)
  const cockpit = createCockpit(h.deps)
  current = cockpit
  return { h, cockpit }
}

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}
const last = (h: Harness) => h.emitted[h.emitted.length - 1]!

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
})

afterEach(async () => {
  await current?.stop()
  current = null
  vi.useRealTimers()
})

describe('launch', () => {
  it('emits the saved projects from disk first, then reads the perimeter', async () => {
    const { h, cockpit } = build()
    h.world.savedProjects = [savedProject('/dev/a'), savedProject('/dev/gone')]
    h.world.paths = ['/dev/a']
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)

    const started = cockpit.start()
    await settle()

    expect(h.emitted[0]?.fromDisk).toBe(true)
    expect(h.emitted[0]?.projects.map((p) => p.path)).toEqual(['/dev/a', '/dev/gone'])
    expect(h.emitted[0]?.projects[0]?.network.fetchedAt).toBe(5)
    expect(h.calls.sessionReads).toBe(1)

    gate.release()
    await started
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).fromDisk).toBe(false)
    expect(last(h).reading).toBe(false)
    expect(last(h).projects.map((p) => p.path)).toEqual(['/dev/a'])
  })

  it('sets no timer and starts no read when stopped while the first session read is running', async () => {
    const h = createHarness()
    const intervals: number[] = []
    h.deps.timers = {
      ...systemTimers,
      setInterval: (callback, ms) => {
        intervals.push(ms)
        return systemTimers.setInterval(callback, ms)
      }
    }
    const gate = deferred()
    h.deps.sessionReader = {
      read: async () => {
        await gate.promise
        return h.world.sessions
      }
    }
    h.world.paths = ['/dev/a']
    const cockpit = createCockpit(h.deps)
    current = cockpit

    const started = cockpit.start()
    await settle()
    await cockpit.stop()
    gate.release()
    await started
    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(intervals).toEqual([])
    expect(h.calls.discover).toBe(0)
    expect(h.calls.readFacts).toEqual([])
  })

  it('starts no project read after stop, even when the listing of the perimeter was running', async () => {
    const h = createHarness()
    h.world.paths = ['/dev/a', '/dev/b']
    const listing = deferred()
    const discover = h.deps.git!.discover
    h.deps.git!.discover = async (root, options) => {
      await listing.promise
      return discover(root, options)
    }
    const cockpit = createCockpit(h.deps)
    current = cockpit

    const started = cockpit.start()
    await settle()
    await cockpit.stop()
    listing.release()
    await started

    expect(h.calls.readFacts).toEqual([])
  })

  it('is not from disk when nothing was saved', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    expect(h.emitted[0]?.fromDisk).toBe(false)
  })

  it('emits an empty snapshot without git and starts no reads', async () => {
    const { h, cockpit } = build({ git: false })
    h.world.savedProjects = [savedProject('/dev/a')]
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(h.emitted).toHaveLength(1)
    expect(last(h).tools).toEqual({ git: null, glab: null })
    expect(last(h).projects).toEqual([])
    expect(h.calls.discover).toBe(0)
    expect(h.calls.sessionReads).toBe(0)
    await expect(cockpit.getGraph('/dev/a')).rejects.toThrow()
  })
})

describe('local read', () => {
  it('publishes each project as soon as it is read, and sorts by name', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/c', '/dev/b', '/dev/a']
    const gates = ['/dev/a', '/dev/b', '/dev/c'].map((p) => [p, deferred()] as const)
    gates.forEach(([p, g]) => h.world.gates.set(p, g))

    const started = cockpit.start()
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).reading).toBe(true)
    expect(last(h).projects).toHaveLength(0)

    gates[1]![1].release()
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).projects.map((p) => p.name)).toEqual(['b'])
    expect(last(h).reading).toBe(true)

    gates[0]![1].release()
    gates[2]![1].release()
    await started
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).projects.map((p) => p.name)).toEqual(['a', 'b', 'c'])
    expect(last(h).reading).toBe(false)
  })

  it('reads six projects at a time', async () => {
    const { h, cockpit } = build()
    h.world.paths = Array.from({ length: 10 }, (_, i) => `/dev/p${i}`)
    h.world.paths.forEach((p) => h.world.gates.set(p, deferred()))
    const started = cockpit.start()
    await settle()
    expect(h.calls.readFacts).toHaveLength(6)
    h.world.gates.forEach((g) => g.release())
    await started
    expect(h.calls.readFacts).toHaveLength(10)
  })

  it('coalesces a second whole-perimeter request into the running one', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/dev/b']
    await cockpit.start()
    h.calls.discover = 0
    h.calls.readFacts.length = 0
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)

    const first = cockpit.refreshLocal()
    const second = cockpit.refreshLocal()
    await settle()
    gate.release()
    await Promise.all([first, second])

    expect(h.calls.discover).toBe(1)
    expect(h.calls.readFacts.sort()).toEqual(['/dev/a', '/dev/b'])
  })

  it('keeps going when one project fails and reports a short error', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/dev/bad', '/dev/c']
    h.world.failing.add('/dev/bad')
    await cockpit.start()

    const projects = cockpit.getSnapshot().projects
    expect(projects.map((p) => p.name)).toEqual(['a', 'bad', 'c'])
    const bad = projects.find((p) => p.name === 'bad')!
    expect(bad.local.state).toBe('failed')
    expect(bad.local.error).toBe('boom /dev/bad')
    expect(bad.local.error).not.toContain('stack')
    expect(projects.filter((p) => p.local.state === 'idle')).toHaveLength(2)
  })

  it('marks a project failed when the reader reports read-failed', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { notes: [{ code: 'read-failed', detail: 'git went away' }] }))
    await cockpit.start()
    expect(cockpit.getSnapshot().projects[0]?.local).toEqual({ state: 'failed', error: 'git went away' })
  })

  describe('a failed local read', () => {
    const failed = (detail: string, extra: Partial<Parameters<typeof makeProject>[1]> = {}) =>
      makeProject('/dev/a', { notes: [{ code: 'read-failed', detail }], ...extra })

    it('keeps the data and the readAt of the last successful read', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [makeBranch('x')] }))
      await cockpit.start()
      const readAt = cockpit.getSnapshot().projects[0]!.readAt

      await vi.advanceTimersByTimeAsync(5_000)
      h.world.projects.set('/dev/a', failed('git went away', { branches: [makeBranch('partial')] }))
      await cockpit.refreshLocal('/dev/a')
      const project = cockpit.getSnapshot().projects[0]!
      expect(project.branches.map((b) => b.name)).toEqual(['x'])
      expect(project.readAt).toBe(readAt)
      expect(project.local).toEqual({ state: 'failed', error: 'git went away' })
    })

    it('keeps the saved copy when the first read of the path fails, and saves it', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.savedProjects = [
        { ...savedProject('/dev/a'), branches: [makeBranch('saved')], readAt: 42, notes: [] }
      ]
      h.world.projects.set('/dev/a', failed('git went away'))
      await cockpit.start()
      const project = cockpit.getSnapshot().projects[0]!
      expect(project.branches.map((b) => b.name)).toEqual(['saved'])
      expect(project.readAt).toBe(42)
      expect(project.local).toEqual({ state: 'failed', error: 'git went away' })

      await vi.advanceTimersByTimeAsync(2500)
      const saved = h.calls.snapshotSaves[h.calls.snapshotSaves.length - 1]!
      expect(saved.find((p) => p.path === '/dev/a')?.branches.map((b) => b.name)).toEqual(['saved'])
    })

    it('stores what a first failed read gave', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.projects.set('/dev/a', failed('first', { branches: [makeBranch('partial')] }))
      await cockpit.start()
      const project = cockpit.getSnapshot().projects[0]!
      expect(project.branches.map((b) => b.name)).toEqual(['partial'])
      expect(project.notes).toEqual([{ code: 'read-failed', detail: 'first' }])
    })

    it('replaces the data when the stored data itself comes from a failed read', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.projects.set('/dev/a', failed('first', { branches: [makeBranch('one')] }))
      await cockpit.start()
      h.world.projects.set('/dev/a', failed('second', { branches: [makeBranch('two')] }))
      await cockpit.refreshLocal('/dev/a')
      const project = cockpit.getSnapshot().projects[0]!
      expect(project.branches.map((b) => b.name)).toEqual(['two'])
      expect(project.local).toEqual({ state: 'failed', error: 'second' })
    })

    it('replaces the data and clears the error when a later read succeeds', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [makeBranch('x')] }))
      await cockpit.start()
      h.world.projects.set('/dev/a', failed('gone'))
      await cockpit.refreshLocal('/dev/a')
      h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [makeBranch('y')] }))
      await cockpit.refreshLocal('/dev/a')
      const project = cockpit.getSnapshot().projects[0]!
      expect(project.branches.map((b) => b.name)).toEqual(['y'])
      expect(project.local).toEqual({ state: 'idle', error: null })
    })

    it('keeps the earlier error while a re-read is in flight', async () => {
      const { h, cockpit } = build()
      h.world.paths = ['/dev/a']
      h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [makeBranch('x')] }))
      await cockpit.start()
      h.world.projects.set('/dev/a', failed('gone'))
      await cockpit.refreshLocal('/dev/a')
      const gate = deferred()
      h.world.gates.set('/dev/a', gate)

      const refresh = cockpit.refreshLocal('/dev/a')
      await vi.advanceTimersByTimeAsync(300)
      expect(cockpit.getSnapshot().projects[0]!.local).toEqual({ state: 'reading', error: 'gone' })
      gate.release()
      await refresh
    })
  })

  it('keeps the previous data of a known project when a re-read throws', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [makeBranch('x')] }))
    await cockpit.start()

    h.world.failing.add('/dev/a')
    await cockpit.refreshLocal('/dev/a')
    const project = cockpit.getSnapshot().projects[0]!
    expect(project.local.state).toBe('failed')
    expect(project.branches.map((b) => b.name)).toEqual(['x'])
  })

  it('drops a project that is no longer discovered', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/dev/b']
    await cockpit.start()
    h.world.paths = ['/dev/a']
    await cockpit.refreshLocal()
    expect(cockpit.getSnapshot().projects.map((p) => p.path)).toEqual(['/dev/a'])
  })

  it('reads one project with state reading then idle, and rejects an unknown id', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/dev/b']
    await cockpit.start()
    h.calls.readFacts.length = 0
    h.calls.discover = 0
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)

    const refresh = cockpit.refreshLocal('/dev/a')
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).projects.find((p) => p.path === '/dev/a')?.local.state).toBe('reading')
    expect(last(h).reading).toBe(false)
    gate.release()
    await refresh
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).projects.find((p) => p.path === '/dev/a')?.local.state).toBe('idle')
    expect(h.calls.readFacts).toEqual(['/dev/a'])
    expect(h.calls.discover).toBe(0)

    await expect(cockpit.refreshLocal('/dev/nope')).rejects.toThrow('Unknown project')
  })

  it('passes the saved merge request data to the reader', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.stored.set('/dev/a', makeMergeRequestData())
    await cockpit.start()
    expect(h.calls.mergeRequestLoads).toEqual(['/dev/a'])
  })

  it('re-reads the perimeter every five minutes', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    expect(h.calls.discover).toBe(1)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(h.calls.discover).toBe(2)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(h.calls.discover).toBe(3)
  })

  it('re-reads on window focus only when the last read finished more than a minute ago', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    expect(h.calls.discover).toBe(1)

    await vi.advanceTimersByTimeAsync(30_000)
    cockpit.onWindowFocus()
    await settle()
    expect(h.calls.discover).toBe(1)

    await vi.advanceTimersByTimeAsync(40_000)
    cockpit.onWindowFocus()
    await settle()
    expect(h.calls.discover).toBe(2)
  })
})

describe('sessions', () => {
  it('joins sessions to projects and marks the project active', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/app', '/dev/app-two']
    h.world.projects.set(
      '/dev/app',
      makeProject('/dev/app', { worktrees: [makeWorktree('/dev/app-wt', { missing: true })] })
    )
    h.world.sessions = {
      sessions: [
        makeSession('local_1', '/dev/app/src'),
        makeSession('local_2', '/dev/app-wt'),
        makeSession('local_3', '/dev/app-three'),
        makeSession('local_4', '/dev/app-two')
      ],
      readAt: 1,
      storeFound: true,
      warnings: []
    }
    await cockpit.start()

    const snapshot = cockpit.getSnapshot()
    const byId = new Map(snapshot.sessions.map((s) => [s.id, s]))
    expect(byId.get('local_1')).toMatchObject({ projectId: '/dev/app', checkoutPath: '/dev/app' })
    expect(byId.get('local_2')).toMatchObject({ projectId: '/dev/app', checkoutPath: '/dev/app-wt' })
    expect(byId.get('local_3')).toMatchObject({ projectId: null, checkoutPath: null })
    expect(byId.get('local_4')?.projectId).toBe('/dev/app-two')
    const app = snapshot.projects.find((p) => p.path === '/dev/app')!
    expect(app.sessionIds).toEqual(['local_1', 'local_2'])
    expect(app.active).toBe(true)
    expect(snapshot.sessionsRead).toEqual({ readAt: 1, storeFound: true, warnings: [] })
  })

  it('marks an idle project inactive', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    expect(cockpit.getSnapshot().projects[0]?.active).toBe(false)
  })

  it('reads every five seconds and emits only when something changed', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [] }
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(1000)
    const before = h.emitted.length
    const reads = h.calls.sessionReads

    h.world.sessions = { ...h.world.sessions, readAt: 2 }
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.calls.sessionReads).toBe(reads + 1)
    expect(h.emitted).toHaveLength(before)

    h.world.sessions = {
      sessions: [makeSession('local_1', '/dev/a', { state: 'running', stateDetail: 'busy' })],
      readAt: 3,
      storeFound: true,
      warnings: []
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.emitted.length).toBeGreaterThan(before)
    expect(last(h).sessions[0]?.state).toBe('running')
    expect(last(h).sessionsRead.readAt).toBe(3)
  })

  it('keeps the previous sessions when a read fails', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [] }
    await cockpit.start()
    h.world.failSessions = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(cockpit.getSnapshot().sessions).toHaveLength(1)
  })
})

describe('network refresh', () => {
  it('fetches, reads merge requests, saves them and re-reads the project (glab present)', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a', '/dev/local-only']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'git@gitlab.example.com:g/a.git' }))
    await cockpit.start()
    h.calls.readFacts.length = 0

    await cockpit.refreshNetwork()

    expect(h.calls.fetchPrune).toEqual(['/dev/a'])
    expect(h.calls.readMergeRequests).toEqual(['git@gitlab.example.com:g/a.git'])
    expect(h.calls.mergeRequestSaves).toEqual(['/dev/a'])
    expect(h.calls.readFacts).toEqual(['/dev/a'])
    const project = cockpit.getSnapshot().projects.find((p) => p.path === '/dev/a')!
    expect(project.network).toMatchObject({
      state: 'idle',
      fetchedAt: 1_000_000,
      fetchError: null,
      mergeRequestsError: null
    })
    expect(cockpit.getSnapshot().tools.glab).toBe('/usr/bin/glab')
  })

  it('does not bring back a project that a perimeter read dropped while its merge requests were read', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a', '/dev/b']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    await cockpit.start()
    const gate = deferred()
    h.deps.glab!.readMergeRequests = async () => {
      await gate.promise
      return h.world.mergeRequestResult
    }
    const refresh = cockpit.refreshNetwork('/dev/a')
    await settle()
    h.world.paths = ['/dev/b']
    await cockpit.refreshLocal()
    expect(cockpit.getSnapshot().projects.map((p) => p.path)).toEqual(['/dev/b'])
    const readsBefore = h.calls.readFacts.filter((path) => path === '/dev/a').length

    gate.release()
    await refresh

    expect(cockpit.getSnapshot().projects.map((p) => p.path)).toEqual(['/dev/b'])
    expect(h.calls.readFacts.filter((path) => path === '/dev/a')).toHaveLength(readsBefore)
  })

  it('does not bring back a project that a perimeter read dropped while its final re-read was running', async () => {
    const { h, cockpit } = build({ glab: false })
    h.world.paths = ['/dev/a', '/dev/b']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    await cockpit.start()
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const refresh = cockpit.refreshNetwork('/dev/a')
    await settle()
    h.world.paths = ['/dev/b']
    await cockpit.refreshLocal()
    expect(cockpit.getSnapshot().projects.map((p) => p.path)).toEqual(['/dev/b'])

    gate.release()
    await refresh

    expect(cockpit.getSnapshot().projects.map((p) => p.path)).toEqual(['/dev/b'])
  })

  it('shows refreshing while it runs', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    await cockpit.start()
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const refresh = cockpit.refreshNetwork('/dev/a')
    await vi.advanceTimersByTimeAsync(300)
    expect(last(h).projects[0]?.network.state).toBe('refreshing')
    gate.release()
    await refresh
    expect(cockpit.getSnapshot().projects[0]?.network.state).toBe('idle')
  })

  it('only fetches without glab, and exposes tools.glab null', async () => {
    const { h, cockpit } = build({ glab: false })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    await cockpit.start()
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.fetchPrune).toEqual(['/dev/a'])
    expect(h.calls.readMergeRequests).toEqual([])
    expect(h.calls.mergeRequestSaves).toEqual([])
    expect(cockpit.getSnapshot().tools.glab).toBeNull()
    expect(cockpit.getSnapshot().projects[0]?.network.mergeRequestsError).toBeNull()
  })

  it('records a failing fetch and still reads merge requests', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    h.world.fetchResults.set('/dev/a', { code: 128, stderr: 'fatal: unable to access\nmore detail' })
    await cockpit.start()
    await cockpit.refreshNetwork('/dev/a')
    const network = cockpit.getSnapshot().projects[0]!.network
    expect(network.fetchError).toBe('fatal: unable to access')
    expect(network.fetchedAt).toBeNull()
    expect(network.mergeRequestsError).toBeNull()
    expect(h.calls.readMergeRequests).toHaveLength(1)
    expect(h.calls.mergeRequestSaves).toHaveLength(1)
  })

  it('records a failing merge request read and still counts the fetch', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    h.world.mergeRequestResult = { data: null, error: 'glab-failed: 401' }
    await cockpit.start()
    await cockpit.refreshNetwork('/dev/a')
    const network = cockpit.getSnapshot().projects[0]!.network
    expect(network.fetchedAt).toBe(1_000_000)
    expect(network.fetchError).toBeNull()
    expect(network.mergeRequestsError).toBe('glab-failed: 401')
    expect(h.calls.mergeRequestSaves).toEqual([])
  })

  it('saves partial data and records its error', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    h.world.mergeRequestResult = { data: { ...makeMergeRequestData(), partial: true }, error: 'glab-timeout: slow' }
    await cockpit.start()
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.mergeRequestSaves).toEqual(['/dev/a'])
    expect(cockpit.getSnapshot().projects[0]?.network.mergeRequestsError).toBe('glab-timeout: slow')
  })

  it('does nothing for a project without an origin, and rejects an unknown id', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    await cockpit.start()
    await cockpit.refreshNetwork('/dev/a')
    await cockpit.refreshNetwork()
    expect(h.calls.fetchPrune).toEqual([])
    await expect(cockpit.refreshNetwork('/dev/nope')).rejects.toThrow('Unknown project')
  })

  it('refreshes four projects at a time', async () => {
    const { h, cockpit } = build({ glab: false })
    h.world.paths = Array.from({ length: 6 }, (_, i) => `/dev/p${i}`)
    h.world.paths.forEach((p) => h.world.projects.set(p, makeProject(p, { origin: 'o' })))
    await cockpit.start()
    h.world.paths.forEach((p) => h.world.gates.set(p, deferred()))
    const refresh = cockpit.refreshNetwork()
    await settle()
    expect(h.calls.fetchPrune).toHaveLength(4)
    h.world.gates.forEach((g) => g.release())
    await refresh
    expect(h.calls.fetchPrune).toHaveLength(6)
  })

  it('never touches the network unless refreshNetwork is called', async () => {
    const { h, cockpit } = build({ glab: true })
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: 'o' }))
    await cockpit.start()
    await cockpit.refreshLocal()
    await cockpit.refreshLocal('/dev/a')
    cockpit.onWindowFocus()
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    cockpit.onWindowFocus()
    await cockpit.getGraph('/dev/a')
    await cockpit.stop()
    expect(h.calls.fetchPrune).toEqual([])
    expect(h.calls.readMergeRequests).toEqual([])
    expect(h.calls.mergeRequestSaves).toEqual([])
  })
})

describe('emit throttle', () => {
  it('emits at most four snapshots a second, with a trailing emit', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(1000)
    const base = h.emitted.length

    for (let i = 0; i < 20; i += 1) {
      await cockpit.refreshLocal('/dev/a')
      await vi.advanceTimersByTimeAsync(10)
    }
    // 20 refreshes in about 200 ms: one leading emit and one trailing emit at most.
    expect(h.emitted.length - base).toBeLessThanOrEqual(2)
    await vi.advanceTimersByTimeAsync(300)
    const afterSettle = h.emitted.length - base
    expect(afterSettle).toBeLessThanOrEqual(3)
    expect(last(h).projects[0]?.local.state).toBe('idle')

    // Over any one second, never more than four.
    const stamps = h.emitted.map((s) => s.generatedAt)
    for (let i = 4; i < stamps.length; i += 1) expect(stamps[i]! - stamps[i - 4]!).toBeGreaterThanOrEqual(750)
  })
})

describe('graph', () => {
  it('reads the graph once per read of the project and rejects unknown ids', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()

    const first = await cockpit.getGraph('/dev/a')
    const second = await cockpit.getGraph('/dev/a')
    expect(second).toBe(first)
    expect(h.calls.readGraph).toEqual(['/dev/a'])

    await vi.advanceTimersByTimeAsync(1000)
    await cockpit.refreshLocal('/dev/a')
    await cockpit.getGraph('/dev/a')
    expect(h.calls.readGraph).toEqual(['/dev/a', '/dev/a'])

    await expect(cockpit.getGraph('/dev/nope')).rejects.toThrow('Unknown project')
  })
})

describe('saved copy', () => {
  it('saves the projects without sessions, debounced, and flushes on stop', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [] }
    await cockpit.start()
    expect(h.calls.snapshotSaves).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(2500)
    expect(h.calls.snapshotSaves).toHaveLength(1)
    const saved = h.calls.snapshotSaves[0]!
    expect(saved.map((p) => p.path)).toEqual(['/dev/a'])
    expect(saved[0]?.sessionIds).toEqual([])
    expect(JSON.stringify(saved)).not.toContain('a title')

    await cockpit.refreshLocal('/dev/a')
    await cockpit.stop()
    expect(h.calls.snapshotSaves).toHaveLength(2)
  })

  it('stops emitting after stop', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    await cockpit.stop()
    const count = h.emitted.length
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(h.emitted).toHaveLength(count)
  })
})
