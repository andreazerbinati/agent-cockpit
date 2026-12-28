import type { GraphCommit, GraphTip, Millis, Project, ProjectGraph } from '@shared/model'
import { countsAsUnmerged } from '@shared/references'
import { fakeSha } from './factories'

const HOUR = 3_600_000

const SUBJECTS = [
  'Add failing test for the edge case',
  'Extract the shared helper',
  'Handle the empty response',
  'Wire the new option through the client',
  'Rename internals for clarity',
  'Address review comments',
  'Fix off-by-one in pagination',
  'Document the new behaviour',
  'Remove the temporary logging',
  'Tighten the types'
]

/** An invented graph: one fork point per long-lived branch and a short chain per unmerged tip. */
export function createMockGraph(project: Project, now: Millis, withKept = false): ProjectGraph {
  const longLived = project.longLivedBranches.map((name) => ({ name, sha: fakeSha(`${project.id}:${name}`) }))
  const base = longLived[0]
  const commits: GraphCommit[] = []
  const tips: GraphTip[] = []

  const baseCommit: GraphCommit | null = base
    ? {
        hash: base.sha,
        parents: [],
        refs: longLived.map((l) => l.name),
        authorName: 'Priya Raman',
        authorDate: now - 30 * HOUR,
        committerDate: now - 30 * HOUR,
        subject: 'Merge branch release into main',
        boundary: true
      }
    : null

  const authors = ['Alex Moreau', 'Priya Raman', 'Tomas Weiss']
  const chain = (label: string, count: number, startAge: number, refs: string[], tipSha?: string): string => {
    let parent = baseCommit?.hash ?? ''
    let tip = parent
    for (let i = 0; i < count; i++) {
      const hash = (i === count - 1 ? tipSha : undefined) ?? fakeSha(`${project.id}:${label}:${i}`)
      const age = Math.max(HOUR, startAge - (count - i) * 3 * HOUR)
      commits.push({
        hash,
        parents: parent ? [parent] : [],
        refs: i === count - 1 ? refs : [],
        authorName: authors[(label.length + i) % authors.length] ?? 'Alex Moreau',
        authorDate: now - age,
        committerDate: now - age,
        subject: SUBJECTS[(label.length * 3 + i) % SUBJECTS.length] ?? 'Update',
        boundary: false
      })
      parent = hash
      tip = hash
    }
    return tip
  }

  // As the real graph: the branches kept as reference come last.
  const inFlight = project.branches.filter(countsAsUnmerged)
  const kept = withKept ? project.branches.filter((b) => b.unmerged && !countsAsUnmerged(b)) : []
  for (const b of [...inFlight, ...kept]) {
    const count = Math.max(1, Math.min(6, b.ahead + (b.localOnlyCommits ?? 0) || 2))
    const refs = [b.name, ...(b.upstream && !b.upstreamGone ? [b.upstream] : [])]
    const sha = chain(b.name, project.name === 'lumen-web' ? count * 6 : count, Math.max(HOUR, now - b.tipDate), refs, b.sha)
    tips.push({ label: b.name, kind: 'branch', sha, class: b.verdict.class })
  }
  for (const w of project.worktrees.filter((x) => x.branch === null && x.unmerged)) {
    const sha = chain(w.path, w.localOnlyCommits ?? 2, 8 * HOUR, ['HEAD'])
    tips.push({ label: w.path, kind: 'detached-worktree', sha, class: w.verdict.class })
  }

  commits.sort((a, b) => b.committerDate - a.committerDate)
  if (baseCommit && commits.length > 0) commits.push(baseCommit)

  return {
    projectId: project.id,
    commits,
    tips,
    longLived,
    truncated: project.name === 'lumen-web',
    readAt: now
  }
}
