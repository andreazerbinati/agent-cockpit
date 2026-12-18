import { describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '@shared/model'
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

describe('mock api', () => {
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
