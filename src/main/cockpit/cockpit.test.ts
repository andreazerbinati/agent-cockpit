import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Branch, Project } from '@shared/model'
import { MAX_REFERENCE_NOTE } from '@shared/references'
import type { AutoFetchMinutes } from '@shared/settings'
import { classifyProject } from '../scan/classify'
import { AUTO_FETCH_CHECK_MS, DIGEST_INTERVAL_MS, createCockpit, systemTimers, type Cockpit } from './cockpit'
import {
  countKey,
  createHarness,
  deferred,
  makeBranch,
  makeDigest,
  makeIssueData,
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
  issues: null,
  local: { state: 'idle', error: null },
  network: { state: 'idle', fetchedAt: 5, fetchError: null, mergeRequestsError: null, issuesError: null }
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
    h.deps.git!.discover = async (folders, options) => {
      await listing.promise
      return discover(folders, options)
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
    expect(last(h).tools).toEqual({ git: null, glab: null, gh: null })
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

describe('the perimeter', () => {
  const paths = (cockpit: Cockpit) => cockpit.getSnapshot().projects.map((p) => p.path)
  const folders = (cockpit: Cockpit) => cockpit.getSnapshot().perimeter.folders

  it('is empty before the start, and the first snapshot already names the folders', async () => {
    const { h, cockpit } = build()
    h.world.settings = { ...h.world.settings, folders: ['/dev', '/work'], maxDepth: 3 }
    h.world.savedProjects = [savedProject('/dev/a')]
    expect(cockpit.getSnapshot().perimeter).toEqual({ folders: [], maxDepth: 5, fromSettings: false })
    await cockpit.start()
    expect(h.emitted[0]?.perimeter).toEqual({
      folders: [
        { path: '/dev', found: null, projectCount: 1 },
        { path: '/work', found: null, projectCount: 0 }
      ],
      maxDepth: 3,
      fromSettings: true
    })
    expect(h.emitted[0]?.digestsRead).toMatchObject({ readAt: null, root: '/dev/knowledge' })
  })

  it('says when the folders are the default ones', async () => {
    const { h, cockpit } = build()
    h.world.settings.foldersFromFile = false
    await cockpit.start()
    expect(last(h).perimeter.fromSettings).toBe(false)
  })

  it('is named without git too, and nothing is read', async () => {
    const { h, cockpit } = build({ git: false })
    await cockpit.start()
    expect(last(h).perimeter.folders).toEqual([{ path: '/dev', found: null, projectCount: 0 }])
    h.world.settings.folders = ['/work']
    await vi.advanceTimersByTimeAsync(300)
    await cockpit.applySettings()
    expect(last(h).perimeter.folders).toEqual([{ path: '/work', found: null, projectCount: 0 }])
    expect(h.calls.discover).toBe(0)
    expect(h.calls.digestReads).toBe(0)
  })

  it('loads the settings at every read and gives folders, depth and skipped names to discover', async () => {
    const { h, cockpit } = build()
    await cockpit.start()
    expect(h.calls.discoverArgs).toEqual([{ folders: ['/dev'], maxDepth: 5, exclude: ['archive', 'node_modules'] }])

    h.world.settings = { ...h.world.settings, folders: ['/work', '/dev'], maxDepth: 2, exclude: ['old'] }
    await cockpit.refreshLocal()
    expect(h.calls.discoverArgs[1]).toEqual({ folders: ['/work', '/dev'], maxDepth: 2, exclude: ['old'] })
    expect(folders(cockpit).map((f) => f.path)).toEqual(['/work', '/dev'])
    expect(cockpit.getSnapshot().perimeter.maxDepth).toBe(2)

    h.world.settings.maxDepth = 7
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(h.calls.discoverArgs[2]?.maxDepth).toBe(7)
  })

  it('says which folders were found, and null for one that no read has included', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/gone']
    h.world.missingFolders.add('/gone')
    await cockpit.start()
    expect(folders(cockpit).map((f) => f.found)).toEqual([true, false])

    h.world.settings.folders = ['/new', '/dev', '/gone']
    const listing = deferred()
    const discover = h.deps.git!.discover
    h.deps.git!.discover = async (asked, options) => {
      await listing.promise
      return discover(asked, options)
    }
    const refresh = cockpit.refreshLocal()
    await settle()
    expect(folders(cockpit).map((f) => f.found)).toEqual([null, true, false])
    listing.release()
    await refresh
    expect(folders(cockpit).map((f) => f.found)).toEqual([true, true, false])
  })

  it('counts a project in every scanned folder that contains it', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/dev/tools', '/dev/tool']
    h.world.paths = ['/dev/a', '/dev/tools/b', '/dev/tools/c']
    await cockpit.start()
    expect(folders(cockpit).map((f) => f.projectCount)).toEqual([3, 2, 0])
  })

  it('drops the projects of a removed folder and forgets whether it was found', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/work']
    h.world.paths = ['/dev/a', '/work/b']
    await cockpit.start()
    expect(paths(cockpit)).toEqual(['/dev/a', '/work/b'])

    h.world.settings.folders = ['/dev']
    await cockpit.refreshLocal()
    expect(paths(cockpit)).toEqual(['/dev/a'])
    expect(folders(cockpit)).toEqual([{ path: '/dev', found: true, projectCount: 1 }])

    h.world.settings.folders = ['/dev', '/work']
    h.deps.git!.discover = () => Promise.reject(new Error('cannot list'))
    await cockpit.refreshLocal()
    expect(folders(cockpit).map((f) => f.found)).toEqual([true, null])
  })

  it('discovers nothing and drops every project when there is no folder', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    h.world.settings.folders = []
    await cockpit.refreshLocal()
    expect(paths(cockpit)).toEqual([])
    expect(folders(cockpit)).toEqual([])
    expect(h.calls.discover).toBe(1)
    expect(cockpit.getSnapshot().reading).toBe(false)
  })

  it('keeps the projects when the folders cannot be listed', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    h.deps.git!.discover = () => Promise.reject(new Error('cannot list'))
    await cockpit.refreshLocal()
    expect(paths(cockpit)).toEqual(['/dev/a'])
    expect(folders(cockpit)[0]?.found).toBe(true)
  })

  it('saves nothing about the perimeter', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/scanned-only']
    h.world.paths = ['/dev/a']
    await cockpit.start()
    await cockpit.stop()
    expect(h.calls.snapshotSaves).toHaveLength(1)
    expect(JSON.stringify(h.calls.snapshotSaves)).not.toContain('/scanned-only')
  })
})

describe('applySettings', () => {
  const paths = (cockpit: Cockpit) => cockpit.getSnapshot().projects.map((p) => p.path)

  it('emits the new perimeter at once, then reads it', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/work/b']
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(1000)
    const emits = h.emitted.length
    const gate = deferred()
    h.world.gates.set('/work/b', gate)

    h.world.settings.folders = ['/dev', '/work']
    const applied = cockpit.applySettings()
    await settle()
    expect(h.emitted[emits]?.perimeter.folders).toEqual([
      { path: '/dev', found: true, projectCount: 1 },
      { path: '/work', found: null, projectCount: 0 }
    ])

    gate.release()
    await applied
    expect(paths(cockpit)).toEqual(['/dev/a', '/work/b'])
    expect(cockpit.getSnapshot().perimeter.folders[1]).toEqual({ path: '/work', found: true, projectCount: 1 })
  })

  it('reads again after a running read, once for several calls and with the last settings', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/work/b', '/other/c']
    await cockpit.start()
    h.calls.discoverArgs.length = 0
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const running = cockpit.refreshLocal()
    await settle()
    expect(h.calls.discoverArgs).toHaveLength(1)

    h.world.settings.folders = ['/work']
    const first = cockpit.applySettings()
    await settle()
    h.world.settings.folders = ['/other']
    const second = cockpit.applySettings()
    await vi.advanceTimersByTimeAsync(300)
    expect(h.calls.discoverArgs).toHaveLength(1)
    expect(last(h).perimeter.folders.map((f) => f.path)).toEqual(['/other'])

    gate.release()
    await Promise.all([running, first, second])
    expect(h.calls.discoverArgs.map((args) => args.folders)).toEqual([['/dev'], ['/other']])
    expect(paths(cockpit)).toEqual(['/other/c'])
  })

  it('reads again for a change made while the second read is running', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a', '/work/b', '/other/c']
    const gateA = deferred()
    const gateB = deferred()
    h.world.gates.set('/dev/a', gateA)
    h.world.gates.set('/work/b', gateB)
    const started = cockpit.start()
    await settle()
    h.world.settings.folders = ['/work']
    const first = cockpit.applySettings()
    await settle()
    gateA.release()
    await settle()
    expect(h.calls.discoverArgs.map((args) => args.folders)).toEqual([['/dev'], ['/work']])

    h.world.settings.folders = ['/other']
    const second = cockpit.applySettings()
    await settle()
    gateB.release()
    await Promise.all([started, first, second])
    expect(h.calls.discoverArgs.map((args) => args.folders)).toEqual([['/dev'], ['/work'], ['/other']])
    expect(paths(cockpit)).toEqual(['/other/c'])
  })

  it('keeps a project whose folder is removed and added back while the project is being read', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/work']
    h.world.paths = ['/dev/a', '/work/b']
    await cockpit.start()
    const gate = deferred()
    h.world.gates.set('/work/b', gate)
    const refresh = cockpit.refreshLocal('/work/b')
    await settle()

    h.world.settings.folders = ['/dev']
    await cockpit.applySettings()
    expect(paths(cockpit)).toEqual(['/dev/a'])
    h.world.settings.folders = ['/dev', '/work']
    const applied = cockpit.applySettings()
    await settle()
    expect(h.calls.discover).toBe(3)

    gate.release()
    await Promise.all([refresh, applied])
    expect(paths(cockpit)).toEqual(['/dev/a', '/work/b'])
    expect(cockpit.getSnapshot().perimeter.folders[1]).toEqual({ path: '/work', found: true, projectCount: 1 })
  })

  it('does not remember what a running discovery says about a folder removed meanwhile', async () => {
    const { h, cockpit } = build()
    h.world.settings.folders = ['/dev', '/work']
    const listings = [deferred(), deferred()]
    const discover = h.deps.git!.discover
    h.deps.git!.discover = async (asked, options) => {
      const listing = listings[h.calls.discover]
      const discovery = discover(asked, options)
      await listing?.promise
      return discovery
    }
    const started = cockpit.start()
    await settle()
    h.world.settings.folders = ['/dev']
    const applied = cockpit.applySettings()
    await settle()

    // Added back before the first discovery ends: only the second one says whether it is there.
    h.world.settings.folders = ['/dev', '/work']
    listings[0]!.release()
    await settle()
    expect(h.calls.discover).toBe(2)
    expect(cockpit.getSnapshot().perimeter.folders.map((f) => f.found)).toEqual([true, null])
    listings[1]!.release()
    await Promise.all([started, applied])
    expect(cockpit.getSnapshot().perimeter.folders.map((f) => f.found)).toEqual([true, true])
  })

  it('ignores a load of older settings that finishes after a newer one', async () => {
    const { h, cockpit } = build()
    await cockpit.start()
    const old = deferred()
    const load = h.deps.settings.load
    h.deps.settings.load = async () => {
      const loaded = await load()
      await old.promise
      return loaded
    }
    const running = cockpit.refreshLocal()
    await settle()
    h.deps.settings.load = load
    h.world.settings.folders = ['/work']
    const applied = cockpit.applySettings()
    await settle()
    old.release()
    await running
    expect(cockpit.getSnapshot().perimeter.folders.map((f) => f.path)).toEqual(['/work'])
    await applied
    expect(h.calls.discoverArgs[h.calls.discoverArgs.length - 1]?.folders).toEqual(['/work'])
  })

  it('waits for the saved projects when it is called during the launch', async () => {
    const { h, cockpit } = build()
    h.world.savedProjects = [savedProject('/dev/a')]
    h.world.paths = ['/dev/a', '/work/b']
    const gate = deferred()
    const load = h.deps.snapshotStore.load
    h.deps.snapshotStore.load = async () => {
      await gate.promise
      return load()
    }
    const started = cockpit.start()
    await settle()
    h.world.settings.folders = ['/work']
    const applied = cockpit.applySettings()
    await settle()
    expect(h.calls.discover).toBe(0)
    gate.release()
    await Promise.all([started, applied])
    expect(h.emitted[0]?.fromDisk).toBe(true)
    expect(paths(cockpit)).toEqual(['/work/b'])
  })

  it('does nothing before the start and after the stop', async () => {
    const { h, cockpit } = build()
    await cockpit.applySettings()
    expect(h.calls.settingsLoads).toBe(0)
    expect(h.emitted).toEqual([])

    await cockpit.start()
    await cockpit.stop()
    const loads = h.calls.settingsLoads
    const emits = h.emitted.length
    await cockpit.applySettings()
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.calls.settingsLoads).toBe(loads)
    expect(h.emitted).toHaveLength(emits)
    expect(h.calls.discover).toBe(1)
  })

  it('starts no second read when stopped while the first one is running', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const started = cockpit.start()
    await settle()
    const applied = cockpit.applySettings()
    await settle()
    await cockpit.stop()
    gate.release()
    await Promise.all([started, applied])
    expect(h.calls.discover).toBe(1)
  })
})

describe('the branch rules', () => {
  const RULES = { longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'], staleDays: 30, recentDays: 1 }

  it('reads and classifies with those of the settings, and with the new ones after applySettings', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    expect(h.calls.readFactsRules).toEqual([{ longLivedNames: ['main'], longLivedPrefixes: ['release/'] }])
    expect(h.calls.classifyThresholds).toEqual([{ staleDays: 60, recentDays: 3 }])

    h.world.settings.branches = RULES
    await cockpit.applySettings()
    expect(h.calls.readFactsRules[1]).toEqual({ longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'] })
    expect(h.calls.classifyThresholds[1]).toEqual({ staleDays: 30, recentDays: 1 })
  })

  it('gives them to the read of one project too', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    h.world.settings.branches = RULES
    await cockpit.applySettings()

    await cockpit.refreshLocal('/dev/a')
    expect(h.calls.readFactsRules[2]).toEqual({ longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'] })
    expect(h.calls.classifyThresholds[2]).toEqual({ staleDays: 30, recentDays: 1 })
  })

  it('reads a project again when the read it would join started with the previous rules', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    await cockpit.start()
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const refresh = cockpit.refreshLocal('/dev/a')
    await settle()

    h.world.settings.branches = RULES
    const applied = cockpit.applySettings()
    await settle()
    gate.release()
    await Promise.all([refresh, applied])

    expect(h.calls.classifyThresholds).toEqual([
      { staleDays: 60, recentDays: 3 },
      { staleDays: 60, recentDays: 3 },
      { staleDays: 30, recentDays: 1 }
    ])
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
      warnings: [],
      cloud: { state: 'read', readAt: 1, partial: false }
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
    expect(snapshot.sessionsRead).toEqual({ readAt: 1, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } })
  })

  it('joins a cloud session to the clone of its repository and marks the project active', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/app']
    h.world.projects.set('/dev/app', makeProject('/dev/app', { origin: 'git@github.com:acme/app.git' }))
    const cloud = { source: 'cloud' as const, cwd: null }
    h.world.sessions = {
      ...h.world.sessions,
      sessions: [
        makeSession('session_1', '', { ...cloud, repository: 'github.com/acme/app' }),
        makeSession('session_2', '', { ...cloud, repository: 'github.com/acme/other' })
      ]
    }
    await cockpit.start()

    const snapshot = cockpit.getSnapshot()
    expect(snapshot.sessions.map((s) => [s.id, s.projectId, s.checkoutPath])).toEqual([
      ['session_1', '/dev/app', null],
      ['session_2', null, null]
    ])
    expect(snapshot.projects[0]).toMatchObject({ active: true, sessionIds: ['session_1'] })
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
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } }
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
      warnings: [],
      cloud: { state: 'read', readAt: 1, partial: false }
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.emitted.length).toBeGreaterThan(before)
    expect(last(h).sessions[0]?.state).toBe('running')
    expect(last(h).sessionsRead.readAt).toBe(3)
  })

  it('keeps the previous sessions when a read fails', async () => {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } }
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
      mergeRequestsError: null,
      issuesError: null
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
    const { h, cockpit } = build({ glab: true, gh: true })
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
    expect(h.calls.readPullRequests).toEqual([])
    expect(h.calls.readIssues).toEqual([])
    expect(h.calls.mergeRequestSaves).toEqual([])
  })
})

describe('automatic fetch', () => {
  const MINUTE = 60_000
  const HOUR = 60 * MINUTE

  /** Two projects with a remote, last fetched just now, and one without. */
  function world(minutes: AutoFetchMinutes, fetchedAt: number | null = Date.now()): { h: Harness; cockpit: Cockpit } {
    const built = build()
    const { h } = built
    h.world.settings.autoFetchMinutes = minutes
    h.world.paths = ['/dev/a', '/dev/b', '/dev/local']
    for (const path of ['/dev/a', '/dev/b']) h.world.projects.set(path, makeProject(path, { origin: 'git@x:a/b.git' }))
    h.world.savedProjects = h.world.paths.map((path) => {
      const saved = savedProject(path)
      return { ...saved, network: { ...saved.network, fetchedAt } }
    })
    return built
  }

  it('is off by default: nothing is fetched and no time is shown', async () => {
    const { h, cockpit } = world(0, 5)
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(h.calls.fetchPrune).toEqual([])
    expect(cockpit.getSnapshot().autoFetch).toEqual({ minutes: 0, nextAt: null })
  })

  it('fetches every project with a remote each time the interval has passed', async () => {
    const { h, cockpit } = world(15)
    const startedAt = Date.now()
    await cockpit.start()
    expect(cockpit.getSnapshot().autoFetch).toEqual({ minutes: 15, nextAt: startedAt + 15 * MINUTE })
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1)
    expect(h.calls.fetchPrune).toEqual([])
    await vi.advanceTimersByTimeAsync(AUTO_FETCH_CHECK_MS)
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
    await vi.advanceTimersByTimeAsync(15 * MINUTE + AUTO_FETCH_CHECK_MS)
    expect(h.calls.fetchPrune).toHaveLength(4)
  })

  it.each([
    ['older than the interval', 5],
    ['unknown', null]
  ])('fetches after the first read when the last fetch is %s', async (_title, fetchedAt) => {
    vi.setSystemTime(10 * HOUR)
    const { h, cockpit } = world(60, fetchedAt)
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const started = cockpit.start()
    await vi.advanceTimersByTimeAsync(2 * AUTO_FETCH_CHECK_MS)
    expect(h.calls.fetchPrune).toEqual([])
    gate.release()
    await started
    await settle()
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
  })

  it('counts the interval again from a fetch of every project, not from that of one', async () => {
    const { h, cockpit } = world(15)
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    await cockpit.refreshNetwork('/dev/a')
    expect(cockpit.getSnapshot().autoFetch.nextAt).toBe(Date.now() + 5 * MINUTE)
    await cockpit.refreshNetwork()
    expect(cockpit.getSnapshot().autoFetch.nextAt).toBe(Date.now() + 15 * MINUTE)
    h.calls.fetchPrune.length = 0
    await vi.advanceTimersByTimeAsync(14 * MINUTE)
    expect(h.calls.fetchPrune).toEqual([])
  })

  it('does not start while a fetch of every project is running', async () => {
    const { h, cockpit } = world(15)
    const gate = deferred()
    const fetchPrune = h.deps.git!.fetchPrune
    h.deps.git!.fetchPrune = async (path) => {
      const result = await fetchPrune(path)
      await gate.promise
      return result
    }
    await cockpit.start()
    const running = cockpit.refreshNetwork()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
    gate.release()
    await running
    await vi.advanceTimersByTimeAsync(14 * MINUTE)
    expect(h.calls.fetchPrune).toHaveLength(2)
  })

  it('waits while the computer has no connection, then fetches once', async () => {
    const { h, cockpit } = world(15)
    h.world.online = false
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.calls.fetchPrune).toEqual([])
    h.world.online = true
    await vi.advanceTimersByTimeAsync(2 * AUTO_FETCH_CHECK_MS)
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
  })

  it('fetches once after a sleep longer than several intervals', async () => {
    const { h, cockpit } = world(15)
    await cockpit.start()
    vi.setSystemTime(Date.now() + 8 * HOUR)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
  })

  it('waits a whole interval after a fetch that failed', async () => {
    const { h, cockpit } = world(15)
    for (const path of ['/dev/a', '/dev/b']) h.world.fetchResults.set(path, { code: 128, stderr: 'no route' })
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(29 * MINUTE)
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
  })

  it('follows a change of the settings without a restart', async () => {
    const { h, cockpit } = world(0)
    await cockpit.start()
    await vi.advanceTimersByTimeAsync(20 * MINUTE)
    h.world.settings.autoFetchMinutes = 15
    await cockpit.applySettings()
    await settle()
    expect(h.calls.fetchPrune).toEqual(['/dev/a', '/dev/b'])
    h.world.settings.autoFetchMinutes = 0
    await cockpit.applySettings()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.calls.fetchPrune).toHaveLength(2)
  })

  it('starts nothing after the stop', async () => {
    const { h, cockpit } = world(15)
    await cockpit.start()
    await cockpit.stop()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.calls.fetchPrune).toEqual([])
  })

  it('shows no time when no project has a remote', async () => {
    const { h, cockpit } = world(15)
    h.world.projects.clear()
    await cockpit.start()
    expect(cockpit.getSnapshot().autoFetch).toEqual({ minutes: 15, nextAt: null })
  })
})

describe('pull requests', () => {
  const ORIGIN = 'git@github.com:owner/a.git'

  async function started(options: HarnessOptions, origin = ORIGIN): Promise<{ h: Harness; cockpit: Cockpit }> {
    const built = build(options)
    built.h.world.paths = ['/dev/a']
    built.h.world.projects.set('/dev/a', makeProject('/dev/a', { origin }))
    await built.cockpit.start()
    return built
  }
  const network = (cockpit: Cockpit) => cockpit.getSnapshot().projects[0]!.network

  it('reads those of a GitHub project with gh, not glab, and saves them as the merge requests', async () => {
    const { h, cockpit } = await started({ gh: true, glab: true })
    h.world.pullRequestResult = { data: makeMergeRequestData(7), error: null }

    await cockpit.refreshNetwork('/dev/a')

    expect(h.calls.readPullRequests).toEqual([ORIGIN])
    expect(h.calls.readMergeRequests).toEqual([])
    expect(h.calls.mergeRequestSaves).toEqual(['/dev/a'])
    expect(network(cockpit)).toMatchObject({ state: 'idle', mergeRequestsError: null })
  })

  it('reads them without glab', async () => {
    const { h, cockpit } = await started({ gh: true })
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.readPullRequests).toEqual([ORIGIN])
    expect(h.calls.mergeRequestSaves).toEqual(['/dev/a'])
  })

  it('reads them where no issue is read for lack of the push right', async () => {
    const { h, cockpit } = await started({ gh: true })
    h.world.issuesResult = { kind: 'skipped', reason: 'no-push' }
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.mergeRequestSaves).toEqual(['/dev/a'])
  })

  it('reports a failing read with the merge requests and saves nothing', async () => {
    const { h, cockpit } = await started({ gh: true })
    h.world.pullRequestResult = { data: null, error: 'gh-failed: gh: Not Found (HTTP 404)' }
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.mergeRequestSaves).toEqual([])
    expect(network(cockpit)).toMatchObject({ mergeRequestsError: 'gh-failed: gh: Not Found (HTTP 404)', issuesError: null })
  })

  it('keeps what was saved without gh, and does not ask glab', async () => {
    const { h, cockpit } = await started({ glab: true })
    h.world.stored.set('/dev/a', makeMergeRequestData())
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.fetchPrune).toEqual(['/dev/a'])
    expect(h.calls.readMergeRequests).toEqual([])
    expect(h.calls.mergeRequestSaves).toEqual([])
    expect(h.world.stored.get('/dev/a')).toEqual(makeMergeRequestData())
    expect(network(cockpit).mergeRequestsError).toBeNull()
  })

  it('reads none with gh for a project that is not on github.com', async () => {
    const origin = 'git@gitlab.example.com:g/a.git'
    const { h, cockpit } = await started({ gh: true, glab: true }, origin)
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.readPullRequests).toEqual([])
    expect(h.calls.readMergeRequests).toEqual([origin])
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
    await cockpit.getGraph('/dev/a', true)
    expect(h.calls.readGraph).toEqual(['/dev/a', '/dev/a with kept'])
    h.calls.readGraph.length = 1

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
    h.world.sessions = { sessions: [makeSession('local_1', '/dev/a')], readAt: 1, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } }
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

describe('digests', () => {
  const COMMIT = 'abcdef1'
  const NEW_COMMIT = '1234567'

  /** A project `/dev/app` with the local branch `feat-x`, the worktree `/dev/app-wt` and `origin/main` as the trunk. */
  function setup(options: HarnessOptions = {}): { h: Harness; cockpit: Cockpit } {
    const built = build(options)
    built.h.world.paths = ['/dev/app']
    built.h.world.projects.set(
      '/dev/app',
      makeProject('/dev/app', {
        branches: [makeBranch('feat-x')],
        worktrees: [makeWorktree('/dev/app-wt')]
      })
    )
    return built
  }

  const publish = (h: Harness, ...digests: ReturnType<typeof makeDigest>[]): void => {
    h.world.digests = { digests, readAt: h.world.digests.readAt + 1, folderFound: true, warnings: [] }
  }

  const digestOf = (cockpit: Cockpit, path: string) => cockpit.getSnapshot().digests.find((d) => d.path === path)

  it('joins each digest to the project that contains its path, through the main checkout or a worktree', async () => {
    const { h, cockpit } = setup()
    publish(
      h,
      makeDigest('/k/main.md', { projectPath: '/dev/app' }),
      makeDigest('/k/inside.md', { projectPath: '/dev/app/src/deep' }),
      makeDigest('/k/worktree.md', { projectPath: '/dev/app-wt' }),
      makeDigest('/k/unknown.md', { projectPath: '/dev/elsewhere' }),
      makeDigest('/k/prefix.md', { projectPath: '/dev/app-wt-two' }),
      makeDigest('/k/none.md', { projectPath: null })
    )
    await cockpit.start()
    await settle()
    const byPath = new Map(cockpit.getSnapshot().digests.map((d) => [d.path, d.projectId]))
    expect(byPath.get('/k/main.md')).toBe('/dev/app')
    expect(byPath.get('/k/inside.md')).toBe('/dev/app')
    expect(byPath.get('/k/worktree.md')).toBe('/dev/app')
    expect(byPath.get('/k/unknown.md')).toBeNull()
    expect(byPath.get('/k/prefix.md')).toBeNull()
    expect(byPath.get('/k/none.md')).toBeNull()
    expect(cockpit.getSnapshot().digests.map((d) => d.path)).toEqual([
      '/k/main.md',
      '/k/inside.md',
      '/k/worktree.md',
      '/k/unknown.md',
      '/k/prefix.md',
      '/k/none.md'
    ])
  })

  it('keeps every field of the digest, in the order the reader gave', async () => {
    const { h, cockpit } = setup()
    const first = makeDigest('/k/a.md', { title: 'A', summary: 's', projectPath: '/dev/app', artifactUrl: 'https://claude.ai/x', sessionIds: ['local_1'], updatedAt: 9 })
    publish(h, first, makeDigest('/k/b.md', { updatedAt: 3 }))
    await cockpit.start()
    await settle()
    expect(cockpit.getSnapshot().digests[0]).toEqual({ ...first, projectId: '/dev/app', age: null })
    expect(cockpit.getSnapshot().digests[1]?.path).toBe('/k/b.md')
  })

  it('has no digests and an unread folder before the first read, and mirrors the read afterwards', async () => {
    const { h, cockpit } = setup()
    expect(cockpit.getSnapshot().digests).toEqual([])
    expect(cockpit.getSnapshot().digestsRead).toEqual({ readAt: null, root: '', folderFound: true, warnings: [] })
    h.world.digests = { digests: [], readAt: 777, folderFound: false, warnings: ['unreadable-file'] }
    await cockpit.start()
    await settle()
    expect(cockpit.getSnapshot().digestsRead).toEqual({
      readAt: 777,
      root: '/dev/knowledge',
      folderFound: false,
      warnings: ['unreadable-file']
    })
  })

  describe('age', () => {
    it('counts on the local branch of the digest when the project has it', async () => {
      const { h, cockpit } = setup()
      h.world.counts.set(countKey('/dev/app', COMMIT, 'refs/heads/feat-x'), 4)
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app-wt', branch: 'feat-x', commit: COMMIT }))
      await cockpit.start()
      await settle()
      expect(digestOf(cockpit, '/k/a.md')?.age).toEqual({ ref: 'feat-x', commitsSince: 4 })
      expect(h.calls.countCommits).toEqual([countKey('/dev/app', COMMIT, 'refs/heads/feat-x')])
    })

    it('counts on origin/<default branch> when the branch is gone or the digest names none', async () => {
      const { h, cockpit } = setup()
      h.world.counts.set(countKey('/dev/app', COMMIT, 'refs/remotes/origin/main'), 7)
      publish(
        h,
        makeDigest('/k/gone.md', { projectPath: '/dev/app', branch: 'deleted', commit: COMMIT }),
        makeDigest('/k/none.md', { projectPath: '/dev/app', branch: null, commit: COMMIT })
      )
      await cockpit.start()
      await settle()
      expect(digestOf(cockpit, '/k/gone.md')?.age).toEqual({ ref: 'origin/main', commitsSince: 7 })
      expect(digestOf(cockpit, '/k/none.md')?.age).toEqual({ ref: 'origin/main', commitsSince: 7 })
    })

    it('takes the first long-lived branch when the default one is not among them, and HEAD when there is none', async () => {
      const { h, cockpit } = setup()
      h.world.paths = ['/dev/app', '/dev/dev-only', '/dev/bare']
      h.world.projects.set('/dev/dev-only', makeProject('/dev/dev-only', { defaultBranch: 'main', longLivedBranches: ['origin/develop'] }))
      h.world.projects.set('/dev/bare', makeProject('/dev/bare', { longLivedBranches: [] }))
      h.world.counts.set(countKey('/dev/dev-only', COMMIT, 'refs/remotes/origin/develop'), 2)
      h.world.counts.set(countKey('/dev/bare', COMMIT, 'HEAD'), 3)
      publish(
        h,
        makeDigest('/k/dev.md', { projectPath: '/dev/dev-only', commit: COMMIT }),
        makeDigest('/k/bare.md', { projectPath: '/dev/bare', branch: 'whatever', commit: COMMIT })
      )
      await cockpit.start()
      await settle()
      expect(digestOf(cockpit, '/k/dev.md')?.age).toEqual({ ref: 'origin/develop', commitsSince: 2 })
      expect(digestOf(cockpit, '/k/bare.md')?.age).toEqual({ ref: 'HEAD', commitsSince: 3 })
    })

    it('never passes the text of the digest to git: the branch is only compared, the ref is built from the project', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', branch: '--output=/tmp/x', commit: COMMIT }))
      await cockpit.start()
      await settle()
      expect(h.calls.countCommits).toEqual([countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')])
    })

    it('is null without a commit, without a project and when the count fails', async () => {
      const { h, cockpit } = setup()
      h.world.counts.set(countKey('/dev/app', COMMIT, 'refs/remotes/origin/main'), null)
      publish(
        h,
        makeDigest('/k/no-commit.md', { projectPath: '/dev/app', commit: null }),
        makeDigest('/k/no-project.md', { projectPath: '/dev/elsewhere', commit: COMMIT }),
        makeDigest('/k/null-path.md', { projectPath: null, commit: COMMIT }),
        makeDigest('/k/failed.md', { projectPath: '/dev/app', commit: COMMIT })
      )
      await cockpit.start()
      await settle()
      for (const path of ['/k/no-commit.md', '/k/no-project.md', '/k/null-path.md', '/k/failed.md']) {
        expect(digestOf(cockpit, path)?.age, path).toBeNull()
      }
      expect(h.calls.countCommits).toEqual([countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')])
    })

    it('is null until the count arrives, and the snapshot never waits for it', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      const key = countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')
      h.world.countGates.set(key, gate)
      h.world.counts.set(key, 5)
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await vi.advanceTimersByTimeAsync(300)
      expect(digestOf(cockpit, '/k/a.md')).toMatchObject({ projectId: '/dev/app', age: null })
      expect(last(h).digests[0]).toMatchObject({ path: '/k/a.md', age: null })
      const emits = h.emitted.length

      gate.release()
      await vi.advanceTimersByTimeAsync(300)
      expect(digestOf(cockpit, '/k/a.md')?.age).toEqual({ ref: 'origin/main', commitsSince: 5 })
      expect(h.emitted.length).toBeGreaterThan(emits)
      expect(last(h).digests[0]?.age).toEqual({ ref: 'origin/main', commitsSince: 5 })
    })

    it('counts again only when the commit, the ref, the project or the read of the project changed', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await settle()
      expect(h.calls.countCommits).toHaveLength(1)

      // The same digests read again, a perimeter-free interval and a focus: nothing to recount.
      cockpit.onWindowFocus()
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.digestReads).toBeGreaterThan(1)
      expect(h.calls.countCommits).toHaveLength(1)

      // The project is read again.
      await vi.advanceTimersByTimeAsync(1)
      await cockpit.refreshLocal('/dev/app')
      await settle()
      expect(h.calls.countCommits).toHaveLength(2)

      // The commit changes.
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: NEW_COMMIT }))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.countCommits).toHaveLength(3)
      expect(h.calls.countCommits[2]).toBe(countKey('/dev/app', NEW_COMMIT, 'refs/remotes/origin/main'))

      // The ref changes: the branch of the digest now exists.
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: NEW_COMMIT, branch: 'feat-x' }))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.countCommits).toHaveLength(4)
      expect(h.calls.countCommits[3]).toBe(countKey('/dev/app', NEW_COMMIT, 'refs/heads/feat-x'))
    })

    it('does not count again for a change of the text of the digest that is not its commit, branch or project', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await settle()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT, title: 'new title', updatedAt: 99 }))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(digestOf(cockpit, '/k/a.md')?.title).toBe('new title')
      expect(h.calls.countCommits).toHaveLength(1)
    })

    it('caches a failed count as null and does not retry it', async () => {
      const { h, cockpit } = setup()
      h.deps.git!.countCommits = (path, from, to) => {
        h.calls.countCommits.push(countKey(path, from, to))
        return Promise.reject(new Error('git exploded'))
      }
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await settle()
      await vi.advanceTimersByTimeAsync(3 * DIGEST_INTERVAL_MS)
      expect(digestOf(cockpit, '/k/a.md')?.age).toBeNull()
      expect(h.calls.countCommits).toHaveLength(1)
    })

    it('keeps showing the previous count while the project is counted again, and emits only when the count differs', async () => {
      const { h, cockpit } = setup()
      const key = countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')
      h.world.counts.set(key, 5)
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await vi.advanceTimersByTimeAsync(300)
      expect(digestOf(cockpit, '/k/a.md')?.age?.commitsSince).toBe(5)

      const gate = deferred()
      h.world.countGates.set(key, gate)
      await vi.advanceTimersByTimeAsync(1)
      await cockpit.refreshLocal('/dev/app')
      await vi.advanceTimersByTimeAsync(300)
      expect(digestOf(cockpit, '/k/a.md')?.age?.commitsSince).toBe(5)

      const emits = h.emitted.length
      gate.release()
      await vi.advanceTimersByTimeAsync(300)
      expect(h.emitted).toHaveLength(emits)

      h.world.countGates.delete(key)
      h.world.counts.set(key, 6)
      await vi.advanceTimersByTimeAsync(1)
      await cockpit.refreshLocal('/dev/app')
      await vi.advanceTimersByTimeAsync(300)
      expect(digestOf(cockpit, '/k/a.md')?.age?.commitsSince).toBe(6)
      expect(h.emitted.length).toBeGreaterThan(emits)
    })

    it('counts work that arrives while a pass is running, without another trigger', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      const key = countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')
      h.world.countGates.set(key, gate)
      h.world.counts.set(key, 5)
      h.world.counts.set(countKey('/dev/app', NEW_COMMIT, 'refs/remotes/origin/main'), 8)
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await settle()
      expect(h.calls.countCommits).toEqual([key])

      // While the first count waits: a second digest is read and the project is read again.
      publish(
        h,
        makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }),
        makeDigest('/k/b.md', { projectPath: '/dev/app', commit: NEW_COMMIT })
      )
      cockpit.onWindowFocus()
      await vi.advanceTimersByTimeAsync(1)
      await cockpit.refreshLocal('/dev/app')
      expect(digestOf(cockpit, '/k/b.md')).toMatchObject({ age: null })

      // Nothing else happens from here: no timer tick, no focus, no read.
      const reads = h.calls.digestReads
      gate.release()
      await Promise.resolve()
      await settle()
      expect(h.calls.digestReads).toBe(reads)
      expect(digestOf(cockpit, '/k/a.md')?.age).toEqual({ ref: 'origin/main', commitsSince: 5 })
      expect(digestOf(cockpit, '/k/b.md')?.age).toEqual({ ref: 'origin/main', commitsSince: 8 })
      expect(h.calls.countCommits).toHaveLength(3)
    })

    it('changes nothing and emits nothing when a count finishes after stop', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      const key = countKey('/dev/app', COMMIT, 'refs/remotes/origin/main')
      h.world.countGates.set(key, gate)
      h.world.counts.set(key, 5)
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await vi.advanceTimersByTimeAsync(300)
      expect(h.calls.countCommits).toEqual([key])

      await cockpit.stop()
      const emits = h.emitted.length
      gate.release()
      await vi.advanceTimersByTimeAsync(1000)
      expect(h.emitted).toHaveLength(emits)
      expect(digestOf(cockpit, '/k/a.md')?.age).toBeNull()
      expect(h.calls.countCommits).toHaveLength(1)
    })

    it('drops the count of a digest that is gone and of a project that is gone', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await settle()
      expect(h.calls.countCommits).toHaveLength(1)

      publish(h)
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(cockpit.getSnapshot().digests).toEqual([])
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.countCommits).toHaveLength(2)

      h.world.paths = []
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(digestOf(cockpit, '/k/a.md')).toMatchObject({ projectId: null, age: null })
      h.world.paths = ['/dev/app']
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(digestOf(cockpit, '/k/a.md')).toMatchObject({ projectId: '/dev/app' })
      expect(h.calls.countCommits).toHaveLength(3)
    })
  })

  describe('reads', () => {
    it('reads once at the start, without delaying the first read of the perimeter', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      h.deps.digestReader = {
        read: async () => {
          h.calls.digestReads += 1
          await gate.promise
          return h.world.digests
        }
      }
      await cockpit.start()
      expect(h.calls.digestReads).toBe(1)
      expect(h.calls.readFacts).toEqual(['/dev/app'])
      expect(cockpit.getSnapshot().projects).toHaveLength(1)
      gate.release()
    })

    it('reads on the timer, every thirty seconds', async () => {
      const { h, cockpit } = setup()
      await cockpit.start()
      await settle()
      expect(h.calls.digestReads).toBe(1)
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS - 1)
      expect(h.calls.digestReads).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(h.calls.digestReads).toBe(2)
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.digestReads).toBe(3)
    })

    it('reads on window focus, whatever the age of the last perimeter read', async () => {
      const { h, cockpit } = setup()
      await cockpit.start()
      await settle()
      const before = h.calls.digestReads
      cockpit.onWindowFocus()
      await settle()
      expect(h.calls.digestReads).toBe(before + 1)
      expect(h.calls.discover).toBe(1)
    })

    it('reads at the start of every whole-perimeter read', async () => {
      const { h, cockpit } = setup()
      await cockpit.start()
      await settle()
      const before = h.calls.digestReads
      await cockpit.refreshLocal()
      expect(h.calls.digestReads).toBe(before + 1)
      await cockpit.refreshLocal('/dev/app')
      expect(h.calls.digestReads).toBe(before + 1)
    })

    it('runs one read at a time', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      let running = 0
      let peak = 0
      h.deps.digestReader = {
        read: async () => {
          h.calls.digestReads += 1
          running += 1
          peak = Math.max(peak, running)
          await gate.promise
          running -= 1
          return h.world.digests
        }
      }
      await cockpit.start()
      cockpit.onWindowFocus()
      cockpit.onWindowFocus()
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.calls.digestReads).toBe(1)
      gate.release()
      await settle()
      expect(peak).toBe(1)
      cockpit.onWindowFocus()
      await settle()
      expect(h.calls.digestReads).toBe(2)
    })

    it('keeps the previous digests when a read fails, and recovers on the next one', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app' }))
      await cockpit.start()
      await settle()
      const readAt = cockpit.getSnapshot().digestsRead.readAt
      h.world.failDigests = true
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(cockpit.getSnapshot().digests.map((d) => d.path)).toEqual(['/k/a.md'])
      expect(cockpit.getSnapshot().digestsRead.readAt).toBe(readAt)

      h.world.failDigests = false
      publish(h, makeDigest('/k/b.md'))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(cockpit.getSnapshot().digests.map((d) => d.path)).toEqual(['/k/b.md'])
    })

    it('still reads the perimeter when the first digest read fails', async () => {
      const { h, cockpit } = setup()
      h.world.failDigests = true
      await cockpit.start()
      await settle()
      expect(cockpit.getSnapshot().projects).toHaveLength(1)
      expect(cockpit.getSnapshot().digests).toEqual([])
    })

    it('emits when the digests change and not when a read returns the same ones', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await vi.advanceTimersByTimeAsync(300)
      expect(last(h).digests).toHaveLength(1)

      const emits = h.emitted.length
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.emitted).toHaveLength(emits)

      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }), makeDigest('/k/b.md'))
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.emitted.length).toBeGreaterThan(emits)
      expect(last(h).digests.map((d) => d.path)).toEqual(['/k/a.md', '/k/b.md'])

      const afterChange = h.emitted.length
      h.world.digests = { ...h.world.digests, warnings: ['no-front-matter'] }
      await vi.advanceTimersByTimeAsync(DIGEST_INTERVAL_MS)
      expect(h.emitted.length).toBeGreaterThan(afterChange)
      expect(last(h).digestsRead.warnings).toEqual(['no-front-matter'])
    })

    it('does nothing after stop: no read, no timer, no emit', async () => {
      const { h, cockpit } = setup()
      await cockpit.start()
      await settle()
      await cockpit.stop()
      const reads = h.calls.digestReads
      const emits = h.emitted.length
      cockpit.onWindowFocus()
      publish(h, makeDigest('/k/a.md'))
      await vi.advanceTimersByTimeAsync(10 * DIGEST_INTERVAL_MS)
      expect(h.calls.digestReads).toBe(reads)
      expect(h.emitted).toHaveLength(emits)
    })

    it('drops a read that finishes after stop', async () => {
      const { h, cockpit } = setup()
      const gate = deferred()
      h.deps.digestReader = {
        read: async () => {
          h.calls.digestReads += 1
          await gate.promise
          return { digests: [makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT })], readAt: 5, folderFound: true, warnings: [] }
        }
      }
      await cockpit.start()
      await cockpit.stop()
      const emits = h.emitted.length
      gate.release()
      await settle()
      expect(h.emitted).toHaveLength(emits)
      expect(h.calls.countCommits).toEqual([])
      expect(cockpit.getSnapshot().digests).toEqual([])
    })

    describe('when the knowledge folder changes', () => {
      const holding = (path: string) => ({ digests: [makeDigest(path)], readAt: 5, folderFound: true, warnings: [] })
      const shown = (cockpit: Cockpit) => cockpit.getSnapshot().digests.map((d) => d.path)

      it('reads the new folder and drops the digests of the old one', async () => {
        const { h, cockpit } = setup()
        h.world.digestsByRoot.set('/dev/knowledge', holding('/dev/knowledge/a.md'))
        h.world.digestsByRoot.set('/notes', holding('/notes/b.md'))
        await cockpit.start()
        await settle()
        expect(shown(cockpit)).toEqual(['/dev/knowledge/a.md'])
        expect(cockpit.getSnapshot().digestsRead.root).toBe('/dev/knowledge')

        h.world.settings.knowledgeFolder = '/notes'
        await cockpit.applySettings()
        await settle()
        expect(h.calls.digestRoots).toEqual(['/dev/knowledge', '/notes'])
        expect(shown(cockpit)).toEqual(['/notes/b.md'])
        expect(cockpit.getSnapshot().digestsRead.root).toBe('/notes')
      })

      it('emits the new folder also when both hold the same digests', async () => {
        const { h, cockpit } = setup()
        await cockpit.start()
        await vi.advanceTimersByTimeAsync(1000)
        // The new folder is read after the perimeter, so that no other change causes the emit.
        const gate = deferred()
        h.world.digestGates.set('/notes', gate)
        h.world.settings.knowledgeFolder = '/notes'
        await cockpit.applySettings()
        await vi.advanceTimersByTimeAsync(1000)
        expect(last(h).digestsRead.root).toBe('/dev/knowledge')
        const emits = h.emitted.length

        gate.release()
        await settle()
        expect(h.emitted).toHaveLength(emits + 1)
        expect(last(h).digestsRead.root).toBe('/notes')
      })

      it('reads the new folder after a running read of the old one, whose digests are not shown', async () => {
        const { h, cockpit } = setup()
        h.world.digestsByRoot.set('/dev/knowledge', holding('/dev/knowledge/a.md'))
        h.world.digestsByRoot.set('/notes', holding('/notes/b.md'))
        const oldGate = deferred()
        const newGate = deferred()
        h.world.digestGates.set('/dev/knowledge', oldGate)
        h.world.digestGates.set('/notes', newGate)
        await cockpit.start()
        h.world.settings.knowledgeFolder = '/notes'
        await cockpit.applySettings()
        expect(h.calls.digestRoots).toEqual(['/dev/knowledge'])
        expect(cockpit.getSnapshot().digestsRead).toMatchObject({ readAt: null, root: '/notes' })

        // Past the emit throttle on both sides, so that an emit of the old digests would be seen.
        await vi.advanceTimersByTimeAsync(1000)
        oldGate.release()
        await vi.advanceTimersByTimeAsync(1000)
        expect(h.calls.digestRoots).toEqual(['/dev/knowledge', '/notes'])
        expect(shown(cockpit)).toEqual([])
        expect(h.emitted.flatMap((s) => s.digests)).toEqual([])

        newGate.release()
        await settle()
        expect(shown(cockpit)).toEqual(['/notes/b.md'])
      })

      it('does not wait for a running read of the perimeter', async () => {
        const { h, cockpit } = setup()
        await cockpit.start()
        await settle()
        const gate = deferred()
        h.world.gates.set('/dev/app', gate)
        const running = cockpit.refreshLocal()
        await settle()
        h.world.settings.knowledgeFolder = '/notes'
        const applied = cockpit.applySettings()
        await settle()
        expect(cockpit.getSnapshot().digestsRead.root).toBe('/notes')
        expect(h.calls.discover).toBe(2)
        gate.release()
        await Promise.all([running, applied])
      })

      it('takes effect at the next read of the perimeter when the file is edited by hand', async () => {
        const { h, cockpit } = setup()
        await cockpit.start()
        h.world.settings.knowledgeFolder = '/notes'
        await cockpit.refreshLocal()
        await settle()
        expect(cockpit.getSnapshot().digestsRead.root).toBe('/notes')
      })
    })

    it('reads nothing without git', async () => {
      const { h, cockpit } = setup({ git: false })
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      cockpit.onWindowFocus()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(h.calls.digestReads).toBe(0)
      expect(h.calls.countCommits).toEqual([])
      expect(last(h).digests).toEqual([])
      expect(last(h).digestsRead).toEqual({ readAt: null, root: '/dev/knowledge', folderFound: true, warnings: [] })
    })

    it('does not save the digests with the projects', async () => {
      const { h, cockpit } = setup()
      publish(h, makeDigest('/k/a.md', { projectPath: '/dev/app', commit: COMMIT }))
      await cockpit.start()
      await cockpit.stop()
      expect(JSON.stringify(h.calls.snapshotSaves)).not.toContain('/k/a.md')
    })
  })
})

describe('issues', () => {
  const ORIGIN = 'git@github.com:owner/a.git'

  async function started(options: HarnessOptions = { gh: true }): Promise<{ h: Harness; cockpit: Cockpit }> {
    const built = build(options)
    built.h.world.paths = ['/dev/a']
    built.h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: ORIGIN }))
    await built.cockpit.start()
    return built
  }
  const project = (cockpit: Cockpit) => cockpit.getSnapshot().projects[0]!

  it('reads the open issues of a project in the network refresh and shows them with the project', async () => {
    const { h, cockpit } = await started()
    expect(project(cockpit).issues).toBeNull()
    h.world.issuesResult = { kind: 'read', data: makeIssueData(7, [3, 1]), error: null }

    await cockpit.refreshNetwork('/dev/a')

    expect(h.calls.readIssues).toEqual([ORIGIN])
    expect(project(cockpit).issues).toEqual(makeIssueData(7, [3, 1]))
    expect(project(cockpit).network).toMatchObject({ state: 'idle', issuesError: null })
    expect(cockpit.getSnapshot().tools.gh).toBe('/usr/bin/gh')
  })

  it('keeps the issues across local reads, also one that fails', async () => {
    const { h, cockpit } = await started()
    await cockpit.refreshNetwork('/dev/a')
    await cockpit.refreshLocal('/dev/a')
    expect(project(cockpit).issues).toEqual(makeIssueData())
    h.world.failing.add('/dev/a')
    await cockpit.refreshLocal()
    expect(project(cockpit).local.state).toBe('failed')
    expect(project(cockpit).issues).toEqual(makeIssueData())
    expect(h.calls.readIssues).toHaveLength(1)
  })

  it('shows partial issues together with the error that cut the read short', async () => {
    const { h, cockpit } = await started()
    h.world.issuesResult = { kind: 'read', data: { ...makeIssueData(), partial: true }, error: 'gh-timeout: slow' }
    await cockpit.refreshNetwork('/dev/a')
    expect(project(cockpit).issues?.partial).toBe(true)
    expect(project(cockpit).network.issuesError).toBe('gh-timeout: slow')
  })

  it('keeps the issues of the previous refresh when a read fails, and clears the error when the next works', async () => {
    const { h, cockpit } = await started()
    await cockpit.refreshNetwork('/dev/a')
    h.world.issuesResult = { kind: 'failed', error: 'gh-failed: gh: Bad credentials (HTTP 401)\nmore' }
    await cockpit.refreshNetwork('/dev/a')
    expect(project(cockpit).issues).toEqual(makeIssueData())
    expect(project(cockpit).network.issuesError).toBe('gh-failed: gh: Bad credentials (HTTP 401)')
    expect(project(cockpit).network.fetchedAt).toBe(1_000_000)

    h.world.issuesResult = { kind: 'read', data: makeIssueData(9, []), error: null }
    await cockpit.refreshNetwork('/dev/a')
    expect(project(cockpit).issues).toEqual(makeIssueData(9, []))
    expect(project(cockpit).network.issuesError).toBeNull()
  })

  it('records a reader that throws', async () => {
    const { h, cockpit } = await started()
    h.deps.gh!.readIssues = () => Promise.reject(new Error('boom'))
    await cockpit.refreshNetwork('/dev/a')
    expect(project(cockpit).network).toMatchObject({ state: 'idle', issuesError: 'boom' })
  })

  it('drops the issues of a project that has none to show any more', async () => {
    const { h, cockpit } = await started()
    await cockpit.refreshNetwork('/dev/a')
    h.world.issuesResult = { kind: 'skipped', reason: 'no-push' }
    await cockpit.refreshNetwork('/dev/a')
    expect(project(cockpit).issues).toBeNull()
    expect(project(cockpit).network.issuesError).toBeNull()
  })

  it('reads no issue without gh, and exposes tools.gh null', async () => {
    const { h, cockpit } = await started({ gh: false })
    await cockpit.refreshNetwork('/dev/a')
    expect(h.calls.fetchPrune).toEqual(['/dev/a'])
    expect(h.calls.readIssues).toEqual([])
    expect(project(cockpit).issues).toBeNull()
    expect(cockpit.getSnapshot().tools.gh).toBeNull()
  })

  it('saves the issues with the projects and shows the saved ones at the next launch', async () => {
    const { h, cockpit } = await started()
    await cockpit.refreshNetwork('/dev/a')
    await cockpit.stop()
    const saved = h.calls.snapshotSaves[h.calls.snapshotSaves.length - 1]!
    expect(saved[0]?.issues).toEqual(makeIssueData())

    const next = build({ gh: true })
    next.h.world.savedProjects = saved
    next.h.world.paths = ['/dev/a']
    next.h.world.projects.set('/dev/a', makeProject('/dev/a', { origin: ORIGIN }))
    await next.cockpit.start()
    expect(next.h.emitted[0]?.fromDisk).toBe(true)
    expect(next.h.emitted[0]?.projects[0]?.issues).toEqual(makeIssueData())
    expect(project(next.cockpit).issues).toEqual(makeIssueData())
    expect(next.h.calls.readIssues).toEqual([])
  })

  it('launches from a copy saved before issues existed, or holding something else in their place', async () => {
    const { h, cockpit } = build({ gh: true })
    const old = savedProject('/dev/a') as unknown as Record<string, unknown>
    delete old['issues']
    old['network'] = { state: 'idle', fetchedAt: 5, fetchError: null, mergeRequestsError: null }
    const odd = { ...savedProject('/dev/b'), issues: { readAt: 'yesterday' } } as unknown as Project
    h.world.savedProjects = [old as unknown as Project, odd]
    h.world.paths = ['/dev/a', '/dev/b']
    await cockpit.start()
    expect(h.emitted[0]?.projects.map((p) => p.issues)).toEqual([null, null])
    expect(h.emitted[0]?.projects[0]?.network).toEqual({
      state: 'idle',
      fetchedAt: 5,
      fetchError: null,
      mergeRequestsError: null,
      issuesError: null
    })
  })
})

describe('branches kept as reference', () => {
  const TIP = 'a'.repeat(40)

  /** One project with one branch never pushed, classed by the real rules. */
  function withSpike(overrides: Partial<Branch> = {}): { h: Harness; cockpit: Cockpit } {
    const { h, cockpit } = build()
    h.deps.classify = (facts, now, thresholds, marks) => classifyProject(facts, now, thresholds, marks)
    h.world.paths = ['/dev/a']
    const spike = makeBranch('spike', { sha: TIP, localOnlyCommits: 2, ...overrides })
    h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [spike] }))
    return { h, cockpit }
  }

  const project = (cockpit: Cockpit) => cockpit.getSnapshot().projects[0]!
  const spikeOf = (cockpit: Cockpit) => project(cockpit).branches[0]!
  const marked = (h: Harness, note = '') => h.world.references.set('/dev/a', new Map([['spike', { tip: TIP, note }]]))

  it('classes the branches with the marks of their project', async () => {
    const { h, cockpit } = withSpike()
    marked(h, 'Canvas or SVG')
    await cockpit.start()
    expect(spikeOf(cockpit).verdict.reason).toBe('kept-as-reference')
    expect(spikeOf(cockpit).reference).toEqual({ note: 'Canvas or SVG', held: true })
    expect(project(cockpit).active).toBe(false)
  })

  it('loads the marks after the facts, so one saved while git ran is followed', async () => {
    const { h, cockpit } = withSpike()
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const started = cockpit.start()
    await settle()
    marked(h)
    gate.release()
    await started
    expect(spikeOf(cockpit).verdict.reason).toBe('kept-as-reference')
  })

  it('counts a store that throws as no marks', async () => {
    const { h, cockpit } = withSpike()
    marked(h)
    h.world.failReferences = true
    await cockpit.start()
    expect(project(cockpit).local).toEqual({ state: 'idle', error: null })
    expect(spikeOf(cockpit).verdict.reason).toBe('never-pushed')
    expect(spikeOf(cockpit).reference).toBeNull()
  })

  it('saves the trimmed note and resolves with the new class in the snapshot', async () => {
    const { h, cockpit } = withSpike()
    await cockpit.start()
    expect(project(cockpit).active).toBe(true)

    await cockpit.keepAsReference('/dev/a', 'spike', TIP, '  Canvas or SVG\n')
    expect(h.world.references.get('/dev/a')?.get('spike')).toEqual({ tip: TIP, note: 'Canvas or SVG' })
    expect(spikeOf(cockpit).verdict).toEqual({ class: 'keep', reason: 'kept-as-reference' })
    expect(spikeOf(cockpit).reference).toEqual({ note: 'Canvas or SVG', held: true })
    expect(project(cockpit).active).toBe(false)
  })

  it('removes the mark and resolves with the class of before in the snapshot', async () => {
    const { h, cockpit } = withSpike()
    marked(h)
    await cockpit.start()

    await cockpit.stopKeeping('/dev/a', 'spike')
    expect(h.world.references.get('/dev/a')?.size).toBe(0)
    expect(spikeOf(cockpit).verdict.reason).toBe('never-pushed')
    expect(spikeOf(cockpit).reference).toBeNull()
  })

  it.each([
    ['keeping', 'kept-as-reference'],
    ['stopping', 'never-pushed']
  ])('reads again after a running read that loaded the marks before, when %s', async (change, reason) => {
    const { h, cockpit } = withSpike()
    if (change === 'stopping') marked(h)
    await cockpit.start()
    const gate = deferred()
    h.world.referenceGates.set('/dev/a', gate)
    const running = cockpit.refreshLocal('/dev/a')
    await settle()

    let resolved = false
    const changed = (
      change === 'keeping'
        ? cockpit.keepAsReference('/dev/a', 'spike', TIP, '')
        : cockpit.stopKeeping('/dev/a', 'spike')
    ).then(() => {
      resolved = true
    })
    await settle()
    expect(resolved).toBe(false)

    gate.release()
    await Promise.all([running, changed])
    expect(spikeOf(cockpit).verdict.reason).toBe(reason)
  })

  it('does not bring back a project that left the perimeter while the mark was saved', async () => {
    const { h, cockpit } = withSpike()
    await cockpit.start()
    const gate = deferred()
    h.world.gates.set('/dev/a', gate)
    const running = cockpit.refreshLocal('/dev/a')
    await settle()
    const kept = cockpit.keepAsReference('/dev/a', 'spike', TIP, '')
    h.world.paths = []
    await cockpit.refreshLocal()
    gate.release()
    await Promise.all([running, kept])
    expect(cockpit.getSnapshot().projects).toEqual([])
  })

  it.each([
    ['an unknown project', '/dev/gone', 'spike', TIP, '', /Unknown project/, {}],
    ['an unknown branch', '/dev/a', 'gone', TIP, '', /Unknown branch/, {}],
    ['a tip the branch is no longer on', '/dev/a', 'spike', 'b'.repeat(40), '', /has moved/, {}],
    ['a branch that is not unmerged', '/dev/a', 'spike', TIP, '', /cannot be kept/, { mergedInto: 'origin/main' }],
    ['a note that is too long', '/dev/a', 'spike', TIP, 'x'.repeat(MAX_REFERENCE_NOTE + 1), /at most 500/, {}]
  ])('rejects keeping %s and saves nothing', async (_name, id, branch, tip, note, message, overrides) => {
    const { h, cockpit } = withSpike(overrides)
    await cockpit.start()
    await expect(cockpit.keepAsReference(id, branch, tip, note)).rejects.toThrow(message)
    expect(h.world.references.size).toBe(0)
  })

  it('rejects keeping a branch that moved after the last read, and offers its note again', async () => {
    const { h, cockpit } = withSpike()
    await cockpit.start()
    const moved = makeBranch('spike', { sha: 'b'.repeat(40), localOnlyCommits: 3 })
    h.world.projects.set('/dev/a', makeProject('/dev/a', { branches: [moved] }))
    await expect(cockpit.keepAsReference('/dev/a', 'spike', TIP, 'why')).rejects.toThrow(/has moved/)
    expect(spikeOf(cockpit).verdict.reason).toBe('never-pushed')
    expect(spikeOf(cockpit).reference).toEqual({ note: 'why', held: false })
  })

  it('resolves with the mark saved when the project cannot be read again', async () => {
    const { h, cockpit } = withSpike()
    await cockpit.start()
    const failing = { ...makeProject('/dev/a'), notes: [{ code: 'read-failed', detail: 'boom' }] }
    const readable = h.world.projects.get('/dev/a')!
    h.world.projects.set('/dev/a', failing)
    await cockpit.keepAsReference('/dev/a', 'spike', TIP, '')
    expect(project(cockpit).local.state).toBe('failed')
    h.world.projects.set('/dev/a', readable)
    await cockpit.refreshLocal('/dev/a')
    expect(spikeOf(cockpit).verdict.reason).toBe('kept-as-reference')
  })

  it('rejects keeping a branch with an open merge request', async () => {
    const { h, cockpit } = withSpike({
      mergeRequests: [
        {
          iid: 1,
          state: 'opened',
          title: 'A change',
          sourceBranch: 'spike',
          targetBranch: 'main',
          sha: TIP,
          squashCommitSha: null,
          draft: false,
          hasConflicts: false,
          mergeStatus: null,
          mergedAt: null,
          updatedAt: null,
          webUrl: 'https://gitlab.example.com/g/p/-/merge_requests/1',
          tipCovered: null,
          commitsAfter: null,
          squashIn: null
        }
      ]
    })
    await cockpit.start()
    await expect(cockpit.keepAsReference('/dev/a', 'spike', TIP, '')).rejects.toThrow(/cannot be kept/)
    expect(h.world.references.size).toBe(0)
  })

  it('takes a note that is within the limit once trimmed', async () => {
    const { cockpit } = withSpike()
    await cockpit.start()
    const note = 'x'.repeat(MAX_REFERENCE_NOTE)
    await cockpit.keepAsReference('/dev/a', 'spike', TIP, `  ${note}  `)
    expect(spikeOf(cockpit).reference?.note).toBe(note)
  })

  it('rejects when the mark cannot be saved', async () => {
    const { h, cockpit } = withSpike()
    await cockpit.start()
    h.world.failReferences = true
    await expect(cockpit.keepAsReference('/dev/a', 'spike', TIP, '')).rejects.toThrow(/cannot be read/)
    await expect(cockpit.stopKeeping('/dev/a', 'spike')).rejects.toThrow(/cannot be read/)
  })

  it('rejects stopping for an unknown project only', async () => {
    const { cockpit } = withSpike()
    await cockpit.start()
    await expect(cockpit.stopKeeping('/dev/gone', 'spike')).rejects.toThrow(/Unknown project/)
    await expect(cockpit.stopKeeping('/dev/a', 'gone')).resolves.toBeUndefined()
  })
})

describe('deleting branches', () => {
  const at = (branch: string) => ({ branch, tip: `sha-${branch}` })

  async function started(...branches: Branch[]): Promise<{ h: Harness; cockpit: Cockpit; names: () => string[] }> {
    const { h, cockpit } = build()
    h.world.paths = ['/dev/a']
    h.world.projects.set('/dev/a', makeProject('/dev/a', { branches }))
    await cockpit.start()
    return { h, cockpit, names: () => cockpit.getSnapshot().projects[0]!.branches.map((b) => b.name) }
  }

  it('deletes the branches in their order and resolves when the snapshot is without them', async () => {
    const { h, cockpit, names } = await started(makeBranch('a'), makeBranch('b'), makeBranch('c'))
    expect(await cockpit.deleteBranches('/dev/a', [at('c'), at('a')])).toEqual([
      { ...at('c'), refusal: null },
      { ...at('a'), refusal: null }
    ])
    expect(h.calls.deleteBranch).toEqual(['/dev/a c sha-c', '/dev/a a sha-a'])
    expect(names()).toEqual(['b'])
  })

  it('goes on after a refusal of git, and gives its reason', async () => {
    const { h, cockpit, names } = await started(makeBranch('a'), makeBranch('b'))
    h.world.refusals.set('a', "cannot delete branch 'a' used by worktree at '/dev/wt'")
    const deletions = await cockpit.deleteBranches('/dev/a', [at('a'), at('b')])
    expect(deletions.map((d) => d.refusal)).toEqual(["cannot delete branch 'a' used by worktree at '/dev/wt'", null])
    expect(names()).toEqual(['a'])
  })

  it('never asks git to delete a long-lived branch, also one that became so after the last read', async () => {
    const { h, cockpit, names } = await started(makeBranch('main', { isLongLived: true }), makeBranch('trunk'))
    h.world.projects.set(
      '/dev/a',
      makeProject('/dev/a', {
        branches: [makeBranch('main', { isLongLived: true }), makeBranch('trunk', { isLongLived: true })]
      })
    )
    const deletions = await cockpit.deleteBranches('/dev/a', [at('main'), at('trunk')])
    expect(deletions.map((d) => d.refusal)).toEqual([
      'long-lived branches are never deleted',
      'long-lived branches are never deleted'
    ])
    expect(h.calls.deleteBranch).toEqual([])
    expect(names()).toEqual(['main', 'trunk'])
  })

  it('refuses a branch that is not in the project, and one git throws for', async () => {
    const { h, cockpit } = await started(makeBranch('a'))
    h.deps.git!.deleteBranch = () => Promise.reject(new Error('boom'))
    const deletions = await cockpit.deleteBranches('/dev/a', [at('gone'), at('a')])
    expect(deletions.map((d) => d.refusal)).toEqual(['the branch is not in this project', 'boom'])
  })

  it('counts the lost commits as if all the branches were deleted, and none for merged work', async () => {
    const { h, cockpit } = await started(
      makeBranch('a', { unmerged: true }),
      makeBranch('b', { unmerged: true }),
      makeBranch('squashed', { unmerged: false, localOnlyCommits: 4 })
    )
    h.world.lost.set('sha-a', 2).set('sha-b', null).set('sha-squashed', 4)
    expect(await cockpit.countLostCommits('/dev/a', [at('a'), at('b'), at('squashed')])).toEqual([
      { branch: 'a', commits: 2 },
      { branch: 'b', commits: null },
      { branch: 'squashed', commits: 0 }
    ])
    expect(h.calls.countLostCommits).toEqual(['/dev/a sha-a a,b,squashed', '/dev/a sha-b a,b,squashed'])
  })

  it('does not count for a branch that is gone or on another commit', async () => {
    const { h, cockpit } = await started(makeBranch('a', { unmerged: true }))
    expect(await cockpit.countLostCommits('/dev/a', [{ branch: 'a', tip: 'other' }, at('gone')])).toEqual([
      { branch: 'a', commits: null },
      { branch: 'gone', commits: null }
    ])
    expect(h.calls.countLostCommits).toEqual([])
  })

  it('rejects for an unknown project and without git', async () => {
    const { h, cockpit } = await started(makeBranch('a'))
    await expect(cockpit.deleteBranches('/dev/gone', [at('a')])).rejects.toThrow(/Unknown project/)
    await expect(cockpit.countLostCommits('/dev/gone', [at('a')])).rejects.toThrow(/Unknown project/)
    expect(h.calls.deleteBranch).toEqual([])
    await cockpit.stop()
    const without = build({ git: false })
    await without.cockpit.start()
    await expect(without.cockpit.deleteBranches('/dev/a', [at('a')])).rejects.toThrow()
  })
})
