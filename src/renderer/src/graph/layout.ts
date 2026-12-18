// Lane layout of a partial commit graph. Pure: no DOM, no React.
//
// Input rows are taken as given (children before parents). The layout walks them top to bottom
// and keeps, per lane, the commit the lane is waiting for (like `git log --graph` and the
// "straight branches" family: a branch keeps its lane, a lane is freed when its line ends).
//
// - Boundary commits (fork points on long-lived branches) never take a working lane: they sit in
//   the reserved lanes on the left, one per long-lived line that has a boundary commit.
// - A commit takes the lane of the leftmost line waiting for it, or a new lane when it is a tip.
// - The first parent continues in the commit's lane. Every other parent gets its own line (or
//   shares the line already waiting for it) that leaves the commit at once and runs down in that
//   "mid lane". Lines that end in a commit placed in another lane bend into it in the last row gap.
// - A parent outside the set (or above its child, which a topological order never gives) becomes
//   a short edge that fades out below the commit.

import type { ProjectGraph } from '@shared/model'

export const PALETTE_SIZE = 8

export type EdgeKind =
  /** First-parent line of a commit, drawn in the commit's lane. */
  | 'line'
  /** Line to a second or later parent; it leaves the commit at once and runs in the mid lane. */
  | 'merge'
  /** History between two fork points of one long-lived line; not shown commit by commit. */
  | 'dashed'
  /** The parent is outside the set: a stub that fades out below the commit. */
  | 'fade'

export interface LaneNode {
  hash: string
  row: number
  lane: number
  boundary: boolean
  /** Index into the palette of the lane the dot sits in. */
  colorIndex: number
  /** Boundary commits only: the long-lived line the fork point is on. */
  line: string | null
}

export interface LaneEdge {
  kind: EdgeKind
  from: string
  fromRow: number
  fromLane: number
  /** Null for a `fade` edge. */
  to: string | null
  toRow: number | null
  toLane: number | null
  /** Lane the edge travels in between its two ends. */
  midLane: number
  colorIndex: number
}

export interface LongLivedLane {
  name: string
  lane: number
}

export interface LaneLayout {
  /** One node per commit, in row order. */
  nodes: LaneNode[]
  edges: LaneEdge[]
  laneCount: number
  /** The reserved lanes, left to right. */
  longLivedLanes: LongLivedLane[]
  /** Number of reserved lanes; every boundary commit is in a lane below this number. */
  reservedLanes: number
  rowOf: ReadonlyMap<string, number>
}

/** Lane an edge occupies at `row`, or undefined when the row is not strictly between its ends. */
export function edgeLaneAt(edge: LaneEdge, row: number): number | undefined {
  if (row <= edge.fromRow) return undefined
  if (edge.toRow === null) return undefined
  if (row >= edge.toRow) return undefined
  return edge.midLane
}

interface MutableEdge extends LaneEdge {
  toRow: number | null
  toLane: number | null
  to: string | null
}

interface Waiting {
  hash: string
  edges: MutableEdge[]
}

const NO_LINE = ''

/** Long-lived line of each boundary commit: by `longLivedIn`, ref or tip sha, else inherited from a child, else the first line. */
function boundaryLines(graph: ProjectGraph, rowOf: Map<string, number>): Map<number, string> {
  const names = graph.longLived.map((l) => l.name)
  const known = new Set(names)
  const result = new Map<number, string>()
  const { commits } = graph
  commits.forEach((commit, row) => {
    if (!commit.boundary) return
    const declared = commit.longLivedIn?.find((name) => known.has(name))
    if (declared !== undefined) {
      result.set(row, declared)
      return
    }
    const byRef = commit.refs.find((ref) => known.has(ref))
    if (byRef !== undefined) {
      result.set(row, byRef)
      return
    }
    const byTip = graph.longLived.find((l) => l.sha === commit.hash)
    if (byTip) result.set(row, byTip.name)
  })
  // A boundary commit that is an ancestor (in the set) of another one is on the same line.
  commits.forEach((commit, row) => {
    const line = result.get(row)
    if (!commit.boundary || line === undefined) return
    for (const parent of commit.parents) {
      const parentRow = rowOf.get(parent)
      if (parentRow === undefined || parentRow <= row) continue
      if (commits[parentRow]?.boundary && !result.has(parentRow)) result.set(parentRow, line)
    }
  })
  const fallback = names[0] ?? NO_LINE
  commits.forEach((commit, row) => {
    if (commit.boundary && !result.has(row)) result.set(row, fallback)
  })
  return result
}

export function layoutLanes(graph: ProjectGraph): LaneLayout {
  const { commits } = graph
  const rowOf = new Map<string, number>()
  commits.forEach((commit, row) => {
    if (!rowOf.has(commit.hash)) rowOf.set(commit.hash, row)
  })

  // Reserved lanes, in the order of `graph.longLived`; a line without boundary commit gets none.
  const lineOfRow = boundaryLines(graph, rowOf)
  const usedLines = new Set(lineOfRow.values())
  const order = graph.longLived.map((l) => l.name)
  const lines = [...usedLines].sort((a, b) => {
    const ia = order.indexOf(a)
    const ib = order.indexOf(b)
    return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib)
  })
  const laneOfLine = new Map<string, number>(lines.map((name, lane) => [name, lane]))
  const reserved = lines.length

  const active: (Waiting | null)[] = new Array<Waiting | null>(reserved).fill(null)
  const nodes: LaneNode[] = []
  const edges: MutableEdge[] = []
  let maxLane = reserved - 1

  const freeLane = (): number => {
    for (let lane = reserved; lane < active.length; lane++) if (active[lane] === null) return lane
    active.push(null)
    return active.length - 1
  }
  const colorOf = (lane: number): number => lane % PALETTE_SIZE
  const touch = (lane: number): void => {
    if (lane > maxLane) maxLane = lane
  }

  commits.forEach((commit, row) => {
    const waitingLanes: number[] = []
    for (let lane = reserved; lane < active.length; lane++) {
      if (active[lane]?.hash === commit.hash) waitingLanes.push(lane)
    }

    let lane: number
    let line: string | null = null
    if (commit.boundary) {
      line = lineOfRow.get(row) ?? NO_LINE
      lane = laneOfLine.get(line) ?? 0
    } else {
      lane = waitingLanes[0] ?? freeLane()
    }
    touch(lane)
    nodes.push({
      hash: commit.hash,
      row,
      lane,
      boundary: commit.boundary,
      colorIndex: colorOf(lane),
      line
    })

    // Lines waiting for this commit end here.
    for (const waiting of waitingLanes) {
      const entry = active[waiting]
      if (!entry) continue
      for (const edge of entry.edges) {
        edge.to = commit.hash
        edge.toRow = row
        edge.toLane = lane
        if (edge.kind === 'merge') edge.colorIndex = colorOf(lane)
      }
      active[waiting] = null
    }

    if (commit.boundary) return

    let faded = false
    const parents = [...new Set(commit.parents)]
    parents.forEach((parent, index) => {
      const parentRow = rowOf.get(parent)
      const inSet = parentRow !== undefined && parentRow > row
      if (!inSet) {
        if (!faded && index === 0) {
          faded = true
          edges.push({
            kind: 'fade',
            from: commit.hash,
            fromRow: row,
            fromLane: lane,
            to: null,
            toRow: null,
            toLane: null,
            midLane: lane,
            colorIndex: colorOf(lane)
          })
        }
        return
      }
      if (index === 0) {
        const edge: MutableEdge = {
          kind: 'line',
          from: commit.hash,
          fromRow: row,
          fromLane: lane,
          to: null,
          toRow: null,
          toLane: null,
          midLane: lane,
          colorIndex: colorOf(lane)
        }
        edges.push(edge)
        active[lane] = { hash: parent, edges: [edge] }
        return
      }
      // A second or later parent: share the line already waiting for it, else open a new one.
      const edge: MutableEdge = {
        kind: 'merge',
        from: commit.hash,
        fromRow: row,
        fromLane: lane,
        to: null,
        toRow: null,
        toLane: null,
        midLane: lane,
        colorIndex: colorOf(lane)
      }
      let shared = -1
      for (let candidate = reserved; candidate < active.length; candidate++) {
        if (active[candidate]?.hash === parent) {
          shared = candidate
          break
        }
      }
      const entry = shared >= 0 ? active[shared] : null
      if (entry) {
        edge.midLane = shared
        entry.edges.push(edge)
      } else {
        const mid = freeLane()
        edge.midLane = mid
        active[mid] = { hash: parent, edges: [edge] }
      }
      touch(edge.midLane)
      edges.push(edge)
    })
  })

  // Fork points of one long-lived line are joined by a dashed line; the last one fades out.
  const lastOnLine = new Map<string, number>()
  for (let row = 0; row < commits.length; row++) {
    const line = lineOfRow.get(row)
    if (line === undefined) continue
    const previous = lastOnLine.get(line)
    const node = nodes[row]
    if (previous !== undefined && node) {
      const upper = nodes[previous]
      if (upper) {
        edges.push({
          kind: 'dashed',
          from: upper.hash,
          fromRow: previous,
          fromLane: upper.lane,
          to: node.hash,
          toRow: row,
          toLane: node.lane,
          midLane: upper.lane,
          colorIndex: upper.colorIndex
        })
      }
    }
    lastOnLine.set(line, row)
  }
  for (const row of lastOnLine.values()) {
    const node = nodes[row]
    if (!node) continue
    edges.push({
      kind: 'fade',
      from: node.hash,
      fromRow: row,
      fromLane: node.lane,
      to: null,
      toRow: null,
      toLane: null,
      midLane: node.lane,
      colorIndex: node.colorIndex
    })
  }

  return {
    nodes,
    edges,
    laneCount: commits.length === 0 ? 0 : maxLane + 1,
    longLivedLanes: lines.map((name, lane) => ({ name, lane })),
    reservedLanes: reserved,
    rowOf
  }
}
