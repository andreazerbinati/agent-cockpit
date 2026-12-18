import type { GraphCommit, ProjectGraph } from '@shared/model'

/**
 * `git log --boundary` prints the fork points after every other commit, so each branch line would
 * run down to the bottom of the graph and no lane could ever be reused. This moves each boundary
 * commit up to just below its last child in the set, keeping the order topological (children
 * before parents). Boundary commits without a child in the set go to the end. Other commits keep
 * their relative order. Pure; returns the graph itself when nothing moves.
 */
export function compactBoundaries(graph: ProjectGraph): ProjectGraph {
  const { commits } = graph
  if (!commits.some((commit) => commit.boundary)) return graph

  const rowOf = new Map<string, number>()
  commits.forEach((commit, row) => {
    if (!rowOf.has(commit.hash)) rowOf.set(commit.hash, row)
  })

  // Index of each ordinary commit among the ordinary commits.
  const ordinary: GraphCommit[] = []
  const slotOf = new Map<number, number>()
  commits.forEach((commit, row) => {
    if (commit.boundary) return
    slotOf.set(row, ordinary.length)
    ordinary.push(commit)
  })

  // The slot after which each boundary commit goes: that of its last child, children first.
  const slotOfBoundary = new Map<number, number>()
  const lastSlot = ordinary.length - 1
  commits.forEach((commit, row) => {
    for (const parent of new Set(commit.parents)) {
      const parentRow = rowOf.get(parent)
      if (parentRow === undefined || parentRow <= row) continue
      if (!commits[parentRow]?.boundary) continue
      const childSlot = commit.boundary ? slotOfBoundary.get(row) : slotOf.get(row)
      if (childSlot === undefined) continue
      slotOfBoundary.set(parentRow, Math.max(slotOfBoundary.get(parentRow) ?? -1, childSlot))
    }
  })

  const behind = new Map<number, GraphCommit[]>()
  commits.forEach((commit, row) => {
    if (!commit.boundary) return
    const slot = slotOfBoundary.get(row) ?? lastSlot
    behind.set(slot, [...(behind.get(slot) ?? []), commit])
  })

  const result: GraphCommit[] = []
  const place = (slot: number): void => {
    const list = behind.get(slot)
    if (list) result.push(...list)
  }
  ordinary.forEach((commit, slot) => {
    result.push(commit)
    place(slot)
  })
  if (ordinary.length === 0) place(lastSlot)
  return { ...graph, commits: result }
}
