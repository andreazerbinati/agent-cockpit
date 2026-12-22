import { describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '@shared/model'
import { MAX_SCAN_DEPTH, MAX_SCAN_EXCLUDE } from '@shared/settings'
import { createMockApi } from './api'
import { createMockSnapshot } from './data'

describe('mock snapshot', () => {
  const snapshot = createMockSnapshot(Date.now())

  it('has about 14 projects, 8 of them active', () => {
    expect(snapshot.projects).toHaveLength(14)
    expect(snapshot.projects.filter((p) => p.active)).toHaveLength(8)
  })

  it('covers every session state, every class and every merge request state', () => {
    expect(new Set(snapshot.sessions.map((s) => s.state))).toEqual(new Set(['running', 'waiting', 'idle']))
    expect(snapshot.sessions.some((s) => s.projectId === null)).toBe(true)
    const classes = new Set(snapshot.projects.flatMap((p) => p.branches.map((b) => b.verdict.class)))
    expect(classes).toEqual(new Set(['pending', 'review', 'safe', 'keep']))
    const states = new Set(
      snapshot.projects.flatMap((p) => p.branches.flatMap((b) => b.mergeRequests.map((m) => m.state)))
    )
    expect(states).toEqual(new Set(['opened', 'merged', 'closed']))
    expect(snapshot.projects.some((p) => p.local.state === 'failed')).toBe(true)
    expect(snapshot.projects.some((p) => p.local.state === 'reading')).toBe(true)
    expect(snapshot.projects.some((p) => p.network.state === 'refreshing')).toBe(true)
    expect(snapshot.projects.some((p) => p.worktrees.some((w) => w.missing))).toBe(true)
    expect(snapshot.projects.some((p) => p.mainCheckout.tree.ops.length > 0)).toBe(true)
    expect(snapshot.projects.some((p) => p.stashes.length > 0)).toBe(true)
  })
})

describe('mock digests', () => {
  const snapshot = createMockSnapshot(Date.now())

  it('covers every case of the digest views', () => {
    const { digests } = snapshot
    expect(digests.length).toBeGreaterThanOrEqual(6)
    expect(digests.some((d) => d.age?.commitsSince === 0 && d.artifactUrl !== null)).toBe(true)
    expect(digests.some((d) => d.age !== null && d.age.commitsSince >= 10 && d.age.ref === d.branch)).toBe(true)
    expect(digests.some((d) => d.age?.ref === 'origin/main' || d.age?.ref === 'origin/develop')).toBe(true)
    expect(digests.some((d) => d.age === null && d.artifactUrl === null && d.projectId !== null)).toBe(true)
    expect(digests.some((d) => d.projectId === null)).toBe(true)
    const open = new Set(snapshot.sessions.map((s) => s.id))
    expect(digests.some((d) => d.sessionIds.some((id) => open.has(id)))).toBe(true)
  })

  it('names only projects of the snapshot, and the project of each digest by its path', () => {
    const ids = new Set(snapshot.projects.map((p) => p.id))
    for (const digest of snapshot.digests) {
      if (digest.projectId !== null) {
        expect(ids.has(digest.projectId)).toBe(true)
        expect(digest.projectPath).toBe(digest.projectId)
      } else {
        expect(digest.projectPath === null || !ids.has(digest.projectPath)).toBe(true)
      }
    }
  })

  it('is sorted newest first and read from the knowledge folder', () => {
    const times = snapshot.digests.map((d) => d.updatedAt)
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(snapshot.digestsRead.folderFound).toBe(true)
    expect(snapshot.digestsRead.root).toMatch(/\/knowledge$/)
  })
})

describe('mock api', () => {
  it('announces what the digest buttons would do', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const api = createMockApi({ initialReadMs: null })
      const { digests } = await api.getSnapshot()
      const digest = digests.find((d) => d.artifactUrl !== null)!
      await api.openDigest(digest.path, 'editor')
      await api.openDigest(digest.path, 'finder')
      await api.openDigestArtifact(digest.path)
      expect(info.mock.calls.map((c) => c[0])).toEqual([
        `[cockpit mock] Would open ${digest.path} in the editor`,
        `[cockpit mock] Would open ${digest.path} in the Finder`,
        `[cockpit mock] Would open the artifact ${digest.artifactUrl} in the browser`
      ])
    } finally {
      info.mockRestore()
    }
  })

  it('has no digest in the empty scenario', async () => {
    const api = createMockApi({ initialReadMs: null, scenario: 'empty' })
    expect((await api.getSnapshot()).digests).toEqual([])
  })

  it('pushes snapshots while a network refresh runs', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    const seen: Snapshot[] = []
    api.onSnapshot((s) => seen.push(s))
    const first = await api.getSnapshot()
    const target = first.projects.find((p) => p.name === 'harbor-api')!

    await api.refreshNetwork(target.id)

    const during = seen.find((s) => s.projects.find((p) => p.id === target.id)?.network.state === 'refreshing')
    expect(during).toBeTruthy()
    const last = seen[seen.length - 1]!.projects.find((p) => p.id === target.id)!
    expect(last.network.state).toBe('idle')
    expect(last.network.fetchedAt).toBeGreaterThan(target.network.fetchedAt ?? 0)
  })

  it('reads the whole perimeter and ends with reading false', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    const seen: Snapshot[] = []
    api.onSnapshot((s) => seen.push(s))
    await api.refreshLocal()
    expect(seen.some((s) => s.reading)).toBe(true)
    expect(seen[seen.length - 1]!.reading).toBe(false)
  })

  it('starts from the saved copy and finishes the first read', async () => {
    vi.useFakeTimers()
    try {
      const api = createMockApi({ initialReadMs: 100 })
      const first = await Promise.all([api.getSnapshot(), vi.advanceTimersByTimeAsync(0)]).then(([s]) => s)
      expect(first.fromDisk).toBe(true)
      expect(first.reading).toBe(true)
      let latest = first
      api.onSnapshot((s) => (latest = s))
      await vi.advanceTimersByTimeAsync(100)
      expect(latest.fromDisk).toBe(false)
      expect(latest.reading).toBe(false)
      await vi.advanceTimersByTimeAsync(2000)
      expect(latest.projects.every((p) => p.local.state !== 'reading')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns a graph for a project and rejects for one that failed to read', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    const snapshot = await api.getSnapshot()
    const harbor = snapshot.projects.find((p) => p.name === 'harbor-api')!
    const graph = await api.getGraph(harbor.id)
    expect(graph.commits.length).toBeGreaterThan(3)
    expect(graph.tips.map((t) => t.label)).toContain('feat/rate-limits')
    const failed = snapshot.projects.find((p) => p.local.state === 'failed')!
    await expect(api.getGraph(failed.id)).rejects.toThrow()
  })
})

describe('mock settings', () => {
  const DEV = '/Users/alex/dev'

  /** Runs `test` with fake timers over an API whose snapshots are followed. */
  async function follow(
    options: Parameters<typeof createMockApi>[0],
    test: (api: ReturnType<typeof createMockApi>, latest: () => Snapshot, announced: () => string[]) => Promise<void>
  ): Promise<void> {
    vi.useFakeTimers()
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const api = createMockApi({ stepMs: 10, ...options })
      let [latest] = await Promise.all([api.getSnapshot(), vi.advanceTimersByTimeAsync(0)])
      api.onSnapshot((s) => (latest = s))
      await test(api, () => latest, () => info.mock.calls.map((c) => String(c[0])))
    } finally {
      info.mockRestore()
      vi.useRealTimers()
    }
  }

  const settingsOf = async (api: ReturnType<typeof createMockApi>) => {
    const [settings] = await Promise.all([api.getSettings(), vi.advanceTimersByTimeAsync(0)])
    return settings
  }

  it('starts with the folder of the snapshot', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      const settings = await settingsOf(api)
      expect(settings.folders).toEqual([DEV])
      expect(settings.foldersFromFile).toBe(false)
      expect(settings.knowledgeFolder).toBe(latest().digestsRead.root)
      expect(latest().perimeter.folders).toEqual([{ path: DEV, found: true, projectCount: 14 }])
    }))

  it('adds an invented folder that is read one step later', () =>
    follow({ initialReadMs: null }, async (api, latest, announced) => {
      const settings = await api.addScanFolders()
      expect(settings.folders).toEqual([DEV, '/Users/alex/work'])
      expect(settings.foldersFromFile).toBe(true)
      expect(announced()).toEqual(['[cockpit mock] Would open the folder dialog; added /Users/alex/work'])
      expect(latest().perimeter.folders[1]).toEqual({ path: '/Users/alex/work', found: null, projectCount: 0 })
      expect(latest().perimeter.fromSettings).toBe(true)
      await vi.advanceTimersByTimeAsync(10)
      expect(latest().perimeter.folders[1]).toEqual({ path: '/Users/alex/work', found: true, projectCount: 0 })
      expect(latest().reading).toBe(false)
    }))

  it('never adds the same folder twice', () =>
    follow({ initialReadMs: null }, async (api) => {
      for (let i = 0; i < 6; i++) await api.addScanFolders()
      const { folders } = await settingsOf(api)
      expect(new Set(folders).size).toBe(7)
    }))

  it('removes a folder with its projects, and rejects an unknown one', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      expect((await api.removeScanFolder(DEV)).folders).toEqual([])
      expect(latest().perimeter.folders).toEqual([])
      expect(latest().projects).toEqual([])
      expect(latest().sessions.every((s) => s.projectId === null)).toBe(true)
      await expect(api.removeScanFolder(DEV)).rejects.toThrow('Not a scanned folder')
    }))

  it('changes the scan options and rejects invalid ones', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      const settings = await api.setScanOptions({ maxDepth: 3, exclude: ['vendor'] })
      expect(settings).toMatchObject({ maxDepth: 3, exclude: ['vendor'], foldersFromFile: false })
      expect(latest().perimeter.maxDepth).toBe(3)
      await expect(api.setScanOptions({ maxDepth: MAX_SCAN_DEPTH + 1, exclude: [] })).rejects.toThrow()
      await expect(api.setScanOptions({ maxDepth: 3, exclude: ['a/b'] })).rejects.toThrow()
      const tooMany = Array.from({ length: MAX_SCAN_EXCLUDE + 1 }, (_, i) => `n${i}`)
      await expect(api.setScanOptions({ maxDepth: 3, exclude: tooMany })).rejects.toThrow()
      expect((await settingsOf(api)).exclude).toEqual(['vendor'])
    }))

  it('changes the branch rules, with a new read, and rejects invalid ones', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      const rules = { longLivedNames: ['trunk'], longLivedPrefixes: [], staleDays: 30, recentDays: 0 }
      expect((await api.setBranchRules(rules)).branches).toEqual(rules)
      expect(latest().reading).toBe(true)
      await vi.advanceTimersByTimeAsync(10)
      expect(latest().reading).toBe(false)
      await expect(api.setBranchRules({ ...rules, staleDays: -1 })).rejects.toThrow()
      await expect(api.setBranchRules({ ...rules, longLivedNames: ['a b'] })).rejects.toThrow()
      await expect(api.setBranchRules({ ...rules, longLivedPrefixes: ['/a'] })).rejects.toThrow()
      expect((await settingsOf(api)).branches).toEqual(rules)
    }))

  it('changes the applications without a read, and rejects a path', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      const before = latest()
      const applications = { editorApp: 'Zed', terminalApp: 'Ghostty' }
      expect((await api.setApplications(applications)).applications).toEqual(applications)
      await vi.advanceTimersByTimeAsync(10)
      expect(latest()).toBe(before)
      await expect(api.setApplications({ ...applications, editorApp: '/bin/sh' })).rejects.toThrow()
      expect((await settingsOf(api)).applications).toEqual(applications)
    }))

  it('switches the knowledge folder, read one step later, and back', () =>
    follow({ initialReadMs: null }, async (api, latest) => {
      const { root } = latest().digestsRead
      const count = latest().digests.length
      const { knowledgeFolder } = await api.chooseKnowledgeFolder()
      expect(knowledgeFolder).not.toBe(root)
      expect(latest().digestsRead.root).toBe(root)
      await vi.advanceTimersByTimeAsync(10)
      expect(latest().digestsRead.root).toBe(knowledgeFolder)
      expect(latest().digests).toEqual([])
      await api.chooseKnowledgeFolder()
      await vi.advanceTimersByTimeAsync(10)
      expect(latest().digestsRead.root).toBe(root)
      expect(latest().digests).toHaveLength(count)
    }))

  it('only announces the settings file', () =>
    follow({ initialReadMs: null }, async (api, _latest, announced) => {
      await api.showSettingsFile()
      expect(announced()).toHaveLength(1)
      expect(announced()[0]).toMatch(/Would show .*settings\.json in the Finder$/)
    }))

  it('starts with no folder in the empty scenario, and keeps a folder added during the first read', () =>
    follow({ initialReadMs: 100, scenario: 'empty' }, async (api, latest) => {
      expect(latest().perimeter.folders).toEqual([])
      expect((await settingsOf(api)).folders).toEqual([])
      await api.addScanFolders()
      await vi.advanceTimersByTimeAsync(10)
      expect(latest().reading).toBe(true)
      await vi.advanceTimersByTimeAsync(100)
      expect(latest().reading).toBe(false)
      expect(latest().perimeter.folders).toEqual([{ path: '/Users/alex/work', found: true, projectCount: 0 }])
    }))
})
