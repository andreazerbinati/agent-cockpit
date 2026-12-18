// The layout is pure. This file has a `.tsx` extension only because vitest.config.mts runs
// `src/renderer/**/*.test.ts` in no project (the node project excludes the renderer, the
// renderer project includes `*.test.tsx` only).
import { describe, expect, it } from 'vitest'
import type { ProjectGraph } from '@shared/model'
import { sampleGraphs } from './fixtures'
import { edgeLaneAt, layoutLanes, type LaneEdge, type LaneLayout } from './layout'
import { compactBoundaries } from './order'

const h = (id: string): string => id.padEnd(40, '0')

function nodeOf(layout: LaneLayout, id: string) {
  const row = layout.rowOf.get(h(id))
  if (row === undefined) throw new Error(`no commit ${id}`)
  const node = layout.nodes[row]
  if (!node) throw new Error(`no node for ${id}`)
  return node
}

const edgesFrom = (layout: LaneLayout, id: string): LaneEdge[] =>
  layout.edges.filter((edge) => edge.from === h(id))

/** Invariants every layout must hold. `strict` adds the quadratic overlap check. */
function checkInvariants(graph: ProjectGraph, layout: LaneLayout, strict: boolean): void {
  const { nodes, edges } = layout
  expect(nodes).toHaveLength(graph.commits.length)
  nodes.forEach((node, row) => {
    const commit = graph.commits[row]
    expect(commit).toBeDefined()
    expect(node.hash).toBe(commit?.hash)
    expect(node.row).toBe(row)
    expect(Number.isInteger(node.lane)).toBe(true)
    expect(node.lane).toBeGreaterThanOrEqual(0)
    expect(node.lane).toBeLessThan(layout.laneCount)
    if (node.boundary) expect(node.lane).toBeLessThan(layout.reservedLanes)
    else expect(node.lane).toBeGreaterThanOrEqual(layout.reservedLanes)
  })

  const occupancy = new Map<string, string>()
  let edgesToCommits = 0
  for (const edge of edges) {
    expect(nodes[edge.fromRow]?.lane).toBe(edge.fromLane)
    expect(edge.midLane).toBeLessThan(layout.laneCount)
    if (edge.kind === 'fade') {
      expect(edge.to).toBeNull()
      continue
    }
    edgesToCommits += 1
    const toRow = edge.toRow
    if (toRow === null) throw new Error('edge without end row')
    expect(toRow).toBeGreaterThan(edge.fromRow)
    expect(nodes[toRow]?.lane).toBe(edge.toLane)
    expect(nodes[toRow]?.hash).toBe(edge.to)
    for (let row = edge.fromRow + 1; row < toRow; row++) {
      const lane = edgeLaneAt(edge, row)
      expect(lane).toBe(edge.midLane)
      // An edge never passes through the dot of another commit.
      if (nodes[row]?.lane === lane) throw new Error(`edge ${edge.from}->${edge.to} crosses a dot at row ${row}`)
      if (strict) {
        // Two lines in one lane at one row lead to the same commit.
        const key = `${lane}:${row}`
        const target = occupancy.get(key)
        if (target !== undefined && target !== edge.to) {
          throw new Error(`lane ${lane} row ${row} is used by lines to two commits`)
        }
        occupancy.set(key, edge.to ?? '')
      }
    }
  }

  // Every parent inside the set (below its child) has an edge; the others have a fade stub.
  let expected = 0
  graph.commits.forEach((commit, row) => {
    if (commit.boundary) return
    for (const parent of new Set(commit.parents)) {
      const parentRow = layout.rowOf.get(parent)
      if (parentRow !== undefined && parentRow > row) expected += 1
    }
  })
  const boundaryJoins = edges.filter((e) => e.kind === 'dashed').length
  expect(edgesToCommits - boundaryJoins).toBe(expected)
}

describe('layoutLanes invariants', () => {
  for (const [name, graph] of Object.entries(sampleGraphs)) {
    it(`holds for ${name}`, () => {
      checkInvariants(graph, layoutLanes(graph), graph.commits.length <= 400)
    })
    it(`holds for ${name} with the boundary commits moved up`, () => {
      const moved = compactBoundaries(graph)
      checkInvariants(moved, layoutLanes(moved), moved.commits.length <= 400)
    })
  }

  it('holds, strictly, for the first 400 commits of the large graph', () => {
    const large = sampleGraphs['large2000']
    if (!large) throw new Error('fixture missing')
    const part: ProjectGraph = { ...large, commits: large.commits.slice(0, 400) }
    checkInvariants(part, layoutLanes(part), true)
  })

  it('puts boundary commits in the reserved lanes only', () => {
    for (const graph of Object.values(sampleGraphs)) {
      const layout = layoutLanes(graph)
      for (const node of layout.nodes) {
        expect(node.lane < layout.reservedLanes).toBe(node.boundary)
      }
    }
  })
})

describe('layoutLanes on small graphs', () => {
  it('lays out an empty graph', () => {
    const layout = layoutLanes(sampleGraphs['empty'] as ProjectGraph)
    expect(layout.nodes).toEqual([])
    expect(layout.edges).toEqual([])
    expect(layout.laneCount).toBe(0)
  })

  it('keeps one branch in one lane next to the long-lived lane', () => {
    const layout = layoutLanes(sampleGraphs['oneBranch'] as ProjectGraph)
    expect(layout.laneCount).toBe(2)
    expect(layout.longLivedLanes).toEqual([{ name: 'origin/main', lane: 0 }])
    expect(['b3c4d5e', 'b2c3d4e', 'b1c2d3e'].map((id) => nodeOf(layout, id).lane)).toEqual([1, 1, 1])
    expect(nodeOf(layout, 'a0f1e2d')).toMatchObject({ lane: 0, boundary: true })
    // The last commit forks from the long-lived line: its edge ends in lane 0.
    expect(edgesFrom(layout, 'b1c2d3e')).toMatchObject([{ kind: 'line', fromLane: 1, midLane: 1, toLane: 0 }])
    // The fork point's own history is cut off: a fade stub.
    expect(edgesFrom(layout, 'a0f1e2d')).toMatchObject([{ kind: 'fade' }])
  })

  it('reuses the lane of a branch that has ended', () => {
    const layout = layoutLanes(sampleGraphs['twoBranches'] as ProjectGraph)
    expect(layout.laneCount).toBe(2)
    expect(nodeOf(layout, 'c2c2c20').lane).toBe(1)
    expect(nodeOf(layout, 'd2d2d20').lane).toBe(1)
    // The two fork points are joined by a dashed line.
    expect(edgesFrom(layout, 'aa22bb3')).toMatchObject([
      { kind: 'dashed', fromLane: 0, toLane: 0, to: h('aa11bb2') }
    ])
  })

  it('needs one lane per branch when the branches overlap', () => {
    const layout = layoutLanes(sampleGraphs['twoBranchesInterleaved'] as ProjectGraph)
    expect(layout.laneCount).toBe(3)
    expect(nodeOf(layout, 'e2e2e20').lane).toBe(1)
    expect(nodeOf(layout, 'f2f2f20').lane).toBe(2)
    expect(nodeOf(layout, 'e1e1e10').lane).toBe(1)
    expect(nodeOf(layout, 'f1f1f10').lane).toBe(2)
  })

  it('keeps a stacked branch on top of its base branch', () => {
    const layout = layoutLanes(sampleGraphs['stacked'] as ProjectGraph)
    expect(layout.laneCount).toBe(2)
    for (const id of ['1a2b3c1', '1a2b3c0', '2b3c4d2', '2b3c4d1']) {
      expect(nodeOf(layout, id).lane).toBe(1)
    }
  })

  it('draws the second parent of a merge commit in a line of its own', () => {
    const layout = layoutLanes(sampleGraphs['mergeCommit'] as ProjectGraph)
    expect(layout.laneCount).toBe(3)
    expect(nodeOf(layout, '4d5e6f3').lane).toBe(1)
    expect(nodeOf(layout, '4d5e6f9').lane).toBe(2)
    const [first, second] = edgesFrom(layout, '4d5e6f3')
    expect(first).toMatchObject({ kind: 'line', midLane: 1, to: h('4d5e6f2') })
    expect(second).toMatchObject({ kind: 'merge', midLane: 2, to: h('4d5e6f9') })
  })

  it('draws a merge of a long-lived branch as an edge into the reserved lane', () => {
    const layout = layoutLanes(sampleGraphs['mergedLongLived'] as ProjectGraph)
    const merge = edgesFrom(layout, '6f7a8b3').find((edge) => edge.kind === 'merge')
    expect(merge).toMatchObject({ to: h('7a8b9c1'), toLane: 0 })
    expect(nodeOf(layout, '7a8b9c1')).toMatchObject({ lane: 0, boundary: true })
    expect(layout.laneCount).toBe(3)
  })

  it('reserves one lane per long-lived branch, left of every working lane', () => {
    const layout = layoutLanes(sampleGraphs['twoLongLived'] as ProjectGraph)
    expect(layout.longLivedLanes).toEqual([
      { name: 'origin/main', lane: 0 },
      { name: 'origin/develop', lane: 1 }
    ])
    expect(nodeOf(layout, '9b0c1d2')).toMatchObject({ lane: 1, line: 'origin/develop' })
    expect(nodeOf(layout, '9b0c1d1')).toMatchObject({ lane: 0, line: 'origin/main' })
    // An undecorated fork point takes the line of the boundary commit it descends from.
    expect(nodeOf(layout, '9b0c1d0')).toMatchObject({ lane: 0, line: 'origin/main' })
    for (const id of ['8a9b0c3', '8a9b0c2', '8a9b0c1', '8a9b0c9']) {
      expect(nodeOf(layout, id).lane).toBeGreaterThanOrEqual(2)
    }
    // Only fork points of one line are joined by a dashed line.
    const dashed = layout.edges.filter((edge) => edge.kind === 'dashed')
    expect(dashed).toHaveLength(1)
    expect(dashed[0]).toMatchObject({ from: h('9b0c1d1'), to: h('9b0c1d0'), fromLane: 0 })
  })

  it('lays out a detached worktree tip like any other tip', () => {
    const layout = layoutLanes(sampleGraphs['detachedWorktree'] as ProjectGraph)
    expect(layout.laneCount).toBe(2)
    expect(nodeOf(layout, '0c1d2e2').lane).toBe(1)
  })

  it('does not crash when the tip is a boundary commit', () => {
    const layout = layoutLanes(sampleGraphs['tipIsBoundary'] as ProjectGraph)
    expect(layout.nodes).toHaveLength(1)
    expect(layout.nodes[0]).toMatchObject({ lane: 0, boundary: true })
    expect(layout.laneCount).toBe(1)
  })

  it('fades out a parent that is not in the set', () => {
    const layout = layoutLanes(sampleGraphs['truncated'] as ProjectGraph)
    expect(layout.laneCount).toBe(1)
    expect(layout.nodes.map((node) => node.lane)).toEqual([0, 0, 0, 0])
    const fades = layout.edges.filter((edge) => edge.kind === 'fade')
    expect(fades).toHaveLength(1)
    expect(fades[0]).toMatchObject({ from: h('3f4a5b0'), fromLane: 0 })
  })

  it('survives a parent listed above its child and a repeated parent', () => {
    const base = sampleGraphs['oneBranch'] as ProjectGraph
    const [first, second, ...rest] = base.commits
    if (!first || !second) throw new Error('fixture too small')
    const graph: ProjectGraph = {
      ...base,
      commits: [
        { ...first, parents: [second.hash, second.hash] },
        { ...second, parents: [first.hash] },
        ...rest
      ]
    }
    const layout = layoutLanes(graph)
    expect(layout.nodes).toHaveLength(base.commits.length)
    expect(layout.edges.filter((edge) => edge.from === second.hash)).toMatchObject([{ kind: 'fade' }])
  })
})

describe('layoutLanes on a large graph', () => {
  it('lays out 2000 commits quickly', () => {
    const large = sampleGraphs['large2000']
    if (!large) throw new Error('fixture missing')
    expect(large.commits).toHaveLength(2000)
    layoutLanes(large) // warm up
    let best = Infinity
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      layoutLanes(large)
      best = Math.min(best, performance.now() - started)
    }
    // The target is well under 100 ms; the bound is loose so a busy machine does not fail it.
    expect(best).toBeLessThan(500)
  })

  it('needs few lanes once the boundary commits are moved up', () => {
    const large = sampleGraphs['large2000']
    if (!large) throw new Error('fixture missing')
    const moved = compactBoundaries(large)
    const started = performance.now()
    const layout = layoutLanes(moved)
    expect(performance.now() - started).toBeLessThan(500)
    expect(layout.laneCount).toBeLessThan(40)
    checkInvariants(moved, layout, false)
  })
})

describe('compactBoundaries', () => {
  const rowsOf = (graph: ProjectGraph): string[] => graph.commits.map((c) => c.hash.slice(0, 7))

  it('moves a fork point under its last child and keeps the order topological', () => {
    const moved = compactBoundaries(sampleGraphs['twoBranches'] as ProjectGraph)
    expect(rowsOf(moved)).toEqual(['c2c2c20', 'c1c1c10', 'aa22bb3', 'd2d2d20', 'd1d1d10', 'aa11bb2'])
    const reordered = compactBoundaries(sampleGraphs['twoBranchesInterleaved'] as ProjectGraph)
    expect(rowsOf(reordered)).toEqual(['e2e2e20', 'f2f2f20', 'e1e1e10', 'ab22bb3', 'f1f1f10', 'ab11bb2'])
  })

  it('returns the same graph when nothing is a boundary or nothing moves a commit', () => {
    const none: ProjectGraph = { ...(sampleGraphs['oneBranch'] as ProjectGraph) }
    none.commits = none.commits.filter((c) => !c.boundary)
    expect(compactBoundaries(none)).toBe(none)
    const same = sampleGraphs['tipIsBoundary'] as ProjectGraph
    expect(rowsOf(compactBoundaries(same))).toEqual(rowsOf(same))
  })

  it('is idempotent on an already compacted list', () => {
    for (const graph of Object.values(sampleGraphs)) {
      const once = compactBoundaries(graph)
      expect(compactBoundaries(once).commits.map((c) => c.hash)).toEqual(once.commits.map((c) => c.hash))
    }
  })

  it('keeps every parent below its child for every fixture', () => {
    for (const graph of Object.values(sampleGraphs)) {
      const moved = compactBoundaries(graph)
      expect(moved.commits).toHaveLength(graph.commits.length)
      const rowOf = new Map(moved.commits.map((c, row) => [c.hash, row]))
      moved.commits.forEach((commit, row) => {
        for (const parent of commit.parents) {
          const parentRow = rowOf.get(parent)
          if (parentRow !== undefined) expect(parentRow).toBeGreaterThan(row)
        }
      })
    }
  })
})

describe('layoutLanes with longLivedIn', () => {
  const commit = (id: string, parents: string[], boundary: boolean, longLivedIn?: string[]): ProjectGraph['commits'][number] => ({
    hash: h(id),
    parents: parents.map(h),
    refs: [],
    authorName: 'A',
    authorDate: 0,
    committerDate: 0,
    subject: id,
    boundary,
    ...(longLivedIn ? { longLivedIn } : {})
  })
  const graph: ProjectGraph = {
    projectId: '/p',
    commits: [
      commit('t1', ['f1'], false),
      commit('f1', [], true, ['origin/develop']),
      commit('t2', ['f2'], false),
      commit('f2', [], true, ['origin/main', 'origin/develop']),
      commit('t3', ['f3'], false),
      commit('f3', [], true, ['origin/gone', 'origin/develop'])
    ],
    tips: [],
    longLived: [
      { name: 'origin/main', sha: h('9') },
      { name: 'origin/develop', sha: h('8') }
    ],
    truncated: false,
    readAt: 0
  }

  it('puts undecorated fork points on the reserved lane of their branch', () => {
    const layout = layoutLanes(graph)
    expect(layout.longLivedLanes).toEqual([
      { name: 'origin/main', lane: 0 },
      { name: 'origin/develop', lane: 1 }
    ])
    expect(nodeOf(layout, 'f1')).toMatchObject({ lane: 1, line: 'origin/develop' })
    expect(nodeOf(layout, 'f2')).toMatchObject({ lane: 0, line: 'origin/main' })
    // the first entry that is a known long-lived branch decides
    expect(nodeOf(layout, 'f3')).toMatchObject({ lane: 1, line: 'origin/develop' })
  })
})
