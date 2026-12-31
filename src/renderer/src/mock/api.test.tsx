import { describe, expect, it, vi } from 'vitest'
import type { Branch, Project, Snapshot } from '@shared/model'
import { MAX_REFERENCE_NOTE } from '@shared/references'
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

    const withHeld = snapshot.projects.find((p) => p.branches.some((b) => b.reference?.held))!
    const held = withHeld.branches.find((b) => b.reference?.held)!
    expect((await api.getGraph(withHeld.id)).tips.map((t) => t.label)).not.toContain(held.name)
    expect((await api.getGraph(withHeld.id, true)).tips.at(-1)).toMatchObject({ label: held.name, sha: held.sha })
  })
})

describe('mock references', () => {
  const projectNamed = (snapshot: Snapshot, name: string): Project => snapshot.projects.find((p) => p.name === name)!
  const branchNamed = (project: Project, name: string): Branch => project.branches.find((b) => b.name === name)!

  async function start() {
    const api = createMockApi({ initialReadMs: null })
    let latest = await api.getSnapshot()
    api.onSnapshot((s) => (latest = s))
    return { api, project: (name: string) => projectNamed(latest, name) }
  }

  it('has a branch kept with a note and one whose mark no longer holds', () => {
    const { projects } = createMockSnapshot(Date.now())
    const held = projectNamed({ projects } as Snapshot, 'fathom-metrics')
    const kept = branchNamed(held, 'spike/columnar-store')
    expect(kept.reference?.held).toBe(true)
    expect(kept.reference?.note).not.toBe('')
    expect(kept.verdict).toEqual({ class: 'keep', reason: 'kept-as-reference' })
    expect(held.active).toBe(false)
    const lapsed = branchNamed(projectNamed({ projects } as Snapshot, 'atlas-sdk'), 'spike/http3-transport')
    expect(lapsed.reference?.held).toBe(false)
    expect(lapsed.reference?.note).not.toBe('')
    expect(lapsed.verdict.class).toBe('pending')
  })

  it('keeps a branch, replaces its note, and brings back the verdict it had', async () => {
    const { api, project } = await start()
    const quill = project('quill-docs')
    const name = 'docs/rewrite-intro'
    const before = branchNamed(quill, name)

    await api.keepAsReference(quill.id, name, before.sha, '  Tone of voice  ')
    expect(branchNamed(project('quill-docs'), name)).toMatchObject({
      verdict: { class: 'keep', reason: 'kept-as-reference' },
      reference: { note: 'Tone of voice', held: true }
    })
    await api.keepAsReference(quill.id, name, before.sha, '')
    expect(branchNamed(project('quill-docs'), name).reference).toEqual({ note: '', held: true })

    await api.stopKeeping(quill.id, name)
    expect(branchNamed(project('quill-docs'), name)).toEqual(before)
  })

  it('brings back a pending verdict for the branch that starts kept, and the project becomes active', async () => {
    const { api, project } = await start()
    const fathom = project('fathom-metrics')
    await api.stopKeeping(fathom.id, 'spike/columnar-store')
    const branch = branchNamed(project('fathom-metrics'), 'spike/columnar-store')
    expect(branch.reference).toBeNull()
    expect(branch.verdict).toMatchObject({ class: 'pending', reason: 'never-pushed' })
    expect(project('fathom-metrics').active).toBe(true)

    await api.keepAsReference(fathom.id, branch.name, branch.sha, '')
    expect(project('fathom-metrics').active).toBe(false)
  })

  it('rejects an unknown project or branch, a moved tip and a branch that cannot be kept', async () => {
    const { api, project } = await start()
    const harbor = project('harbor-api')
    const spike = branchNamed(harbor, 'spike/grpc-gateway')
    await expect(api.keepAsReference('nowhere', spike.name, spike.sha, '')).rejects.toThrow()
    await expect(api.keepAsReference(harbor.id, 'nothing', spike.sha, '')).rejects.toThrow()
    await expect(api.keepAsReference(harbor.id, spike.name, 'f'.repeat(40), '')).rejects.toThrow()
    const reviewed = branchNamed(harbor, 'feat/audit-log')
    await expect(api.keepAsReference(harbor.id, reviewed.name, reviewed.sha, '')).rejects.toThrow()
    const long = 'x'.repeat(MAX_REFERENCE_NOTE + 1)
    await expect(api.keepAsReference(harbor.id, spike.name, spike.sha, long)).rejects.toThrow()
    await expect(api.stopKeeping('nowhere', spike.name)).rejects.toThrow()
    await expect(api.stopKeeping(harbor.id, 'nothing')).rejects.toThrow()
    expect(project('harbor-api')).toEqual(harbor)
  })
})

describe('mock snoozes', () => {
  it('snoozes the only open session of a project, which becomes quiet, and brings it back', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    let latest = await api.getSnapshot()
    api.onSnapshot((s) => (latest = s))
    const dune = () => latest.projects.find((p) => p.name === 'dune-parser')!
    const session = () => latest.sessions.find((s) => s.projectId === dune().id)!
    expect(dune().active).toBe(false)
    await api.unsnoozeSession(session().id)
    expect(session().snooze).toBeNull()
    expect(dune().active).toBe(true)
    await api.snoozeSession(session().id, 'week')
    expect(session().snooze?.until).toBeGreaterThan(Date.now())
    expect(dune().active).toBe(false)
  })

  it('refuses what the app refuses', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    await expect(api.snoozeSession('local_a3', 'week')).rejects.toThrow(/running/)
    await expect(api.snoozeSession('local_gone', 'week')).rejects.toThrow(/no longer open/)
  })
})

describe('mock deletions', () => {
  it('deletes the branches that are not checked out and refuses the others', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    let latest = await api.getSnapshot()
    api.onSnapshot((s) => (latest = s))
    const harbor = () => latest.projects.find((p) => p.name === 'harbor-api')!
    const targets = ['spike/grpc-gateway', 'fix/retry-backoff', 'main'].map((name) => ({
      branch: name,
      tip: harbor().branches.find((b) => b.name === name)!.sha
    }))
    expect(await api.countLostCommits(harbor().id, targets)).toEqual([
      { branch: 'spike/grpc-gateway', commits: 4 },
      { branch: 'fix/retry-backoff', commits: 0 },
      { branch: 'main', commits: 0 }
    ])
    const deletions = await api.deleteBranches(harbor().id, targets)
    expect(deletions.map((d) => d.refusal)).toEqual([
      null,
      expect.stringMatching(/used by worktree/),
      expect.stringMatching(/long-lived/)
    ])
    const names = harbor().branches.map((b) => b.name)
    expect(names).not.toContain('spike/grpc-gateway')
    expect(names).toEqual(expect.arrayContaining(['fix/retry-backoff', 'main']))
  })

  it('deletes a worktree with its branch, and refuses one that changed or that is locked', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    let latest = await api.getSnapshot()
    api.onSnapshot((s) => (latest = s))
    const ferrite = () => latest.projects.find((p) => p.name === 'ferrite-cli')!
    const refs = ferrite().worktrees.map(({ path }) => ({ projectId: ferrite().id, path }))
    const inspected = await api.inspectWorktrees(refs)
    const safe = inspected.find((i) => i.path.endsWith('/startup-time'))!
    const locked = inspected.find((i) => i.path.endsWith('/docs'))!
    expect(safe).toMatchObject({ refusal: null, branch: { branch: 'perf/startup-time' }, ignoredFiles: { names: ['.env'] } })
    expect(locked.refusal).toMatch(/locked \(on the backup disk\)/)

    const target = ({ projectId, path, state, branch }: typeof safe) => ({ projectId, path, state, branch })
    const stale = await api.deleteWorktrees([{ ...target(safe), state: 'older' }])
    expect(stale[0]?.refusal).toMatch(/changed since/)
    const deletions = await api.deleteWorktrees([target(safe), target(locked)])
    expect(deletions.map((d) => d.refusal)).toEqual([null, expect.stringMatching(/locked/)])
    expect(deletions[0]?.branch?.refusal).toBeNull()
    expect(ferrite().worktrees.map((w) => w.path)).not.toContain(safe.path)
    expect(ferrite().branches.map((b) => b.name)).not.toContain('perf/startup-time')
  })
})

describe('mock updates of skills', () => {
  it('has an installed skill with an update and one without, and nothing on the others', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    const { skills } = await api.getSkills()
    const { updates } = await api.checkSkillUpdates()
    expect(new Set(updates.map((u) => u.state))).toEqual(new Set(['available', 'current']))
    expect(updates.every((u) => skills.some((s) => s.folder === u.folder && s.installedFrom !== null))).toBe(true)
    const behind = updates.filter((u) => u.state === 'available')
    await api.updateSkills(behind.map(({ folder }) => ({ folder, overwrite: true })))
    expect((await api.checkSkillUpdates()).updates.every((u) => u.state === 'current')).toBe(true)
  })
})

describe('mock deletions of skills', () => {
  it('deletes a personal skill for every agent that finds the folder, and refuses the others', async () => {
    const api = createMockApi({ initialReadMs: null, stepMs: 1 })
    const { skills } = await api.getSkills()
    const grill = skills.filter((s) => s.name === 'grill')
    expect(grill.map((s) => s.agent)).toEqual(['claude', 'codex'])
    const pdf = skills.find((s) => s.name === 'pdf')!
    const deletions = await api.deleteSkills([
      { folder: grill[0]!.folder, ids: grill.map((s) => s.id) },
      { folder: pdf.folder, ids: [pdf.id] }
    ])
    expect(deletions.map((d) => d.refusal)).toEqual([null, expect.stringMatching(/personal/)])
    expect((await api.getSkills()).skills).toHaveLength(skills.length - 2)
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
