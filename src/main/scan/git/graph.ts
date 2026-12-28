import type { ClassifiedProject, GraphCommit, GraphTip, Millis, ProjectGraph } from '@shared/model'
import { countsAsUnmerged } from '@shared/references'
import { mapLimit } from './concurrency'
import type { GitReader } from './runner'

export const DEFAULT_MAX_COMMITS = 2000
/** Processes in flight while asking which long-lived branches contain the fork points. */
const CONTAINS_CONCURRENCY = 4

const FIELD = '\x1f'
/** Marker, hash, parents, decorations, author name, author date, committer date, subject. */
const LOG_FORMAT = ['%m', '%H', '%P', '%D', '%an', '%at', '%ct', '%s'].join('%x1f')

/** Splits `HEAD -> main, origin/main, tag: v1` into `HEAD`, `main`, `origin/main`, `tag: v1`. */
function parseDecorations(text: string): string[] {
  if (text === '') return []
  return text
    .split(', ')
    .flatMap((part) => (part.includes(' -> ') ? part.split(' -> ') : [part]))
    .filter((r) => r !== '')
}

/**
 * Parses the output of `git log --boundary -z --format=<LOG_FORMAT>`: commits end with NUL, fields
 * are separated by 0x1f, so subjects with tabs, pipes or quotes are safe.
 */
export function parseGitLog(output: string): GraphCommit[] {
  const commits: GraphCommit[] = []
  for (const record of output.split('\0')) {
    if (record === '') continue
    const f = record.split(FIELD)
    if (f.length < 8) continue
    commits.push({
      boundary: f[0] === '-',
      hash: f[1] ?? '',
      parents: (f[2] ?? '').split(' ').filter((p) => p !== ''),
      refs: parseDecorations(f[3] ?? ''),
      authorName: f[4] ?? '',
      authorDate: Number(f[5] || 0) * 1000,
      committerDate: Number(f[6] || 0) * 1000,
      subject: f.slice(7).join(FIELD)
    })
  }
  return commits
}

/**
 * Cuts the commit list at `maxCommits` real commits. `git log -n` marks the parents of the cut as
 * boundary commits, so after a cut only boundary commits that are parents of a kept commit stay.
 */
export function cutCommits(commits: GraphCommit[], maxCommits: number): { commits: GraphCommit[]; truncated: boolean } {
  const real = commits.filter((c) => !c.boundary)
  if (real.length <= maxCommits) return { commits, truncated: false }
  const kept = new Set(real.slice(0, maxCommits).map((c) => c.hash))
  const parentsOfKept = new Set(real.slice(0, maxCommits).flatMap((c) => c.parents))
  return {
    commits: commits.filter((c) => (c.boundary ? parentsOfKept.has(c.hash) : kept.has(c.hash))),
    truncated: true
  }
}

async function longLivedTips(git: GitReader, repo: string, names: readonly string[]): Promise<{ name: string; sha: string }[]> {
  if (names.length === 0) return []
  const refs = names.map((n) => `refs/remotes/${n}`)
  const result = await git.read(repo, ['for-each-ref', '--format=%(refname)%00%(objectname)', ...refs])
  if (result.code !== 0) return []
  const byRef = new Map<string, string>()
  for (const line of result.stdout.split('\n')) {
    const [ref, sha] = line.split('\0')
    if (ref && sha) byRef.set(ref, sha)
  }
  return names.flatMap((name) => {
    const sha = byRef.get(`refs/remotes/${name}`)
    return sha ? [{ name, sha }] : []
  })
}

/**
 * Sets `longLivedIn` on every boundary commit: the long-lived branches that contain it, in the
 * order of `longLived`. One `for-each-ref --contains` per boundary commit; none when at most one
 * line exists. A failed call leaves the field absent.
 */
async function markLongLivedIn(git: GitReader, repo: string, commits: GraphCommit[], names: readonly string[]): Promise<GraphCommit[]> {
  if (names.length === 0) return commits
  if (names.length === 1) return commits.map((c) => (c.boundary ? { ...c, longLivedIn: [...names] } : c))
  const refs = names.map((n) => `refs/remotes/${n}`)
  const boundaries = commits.filter((c) => c.boundary)
  const found = await mapLimit(boundaries, CONTAINS_CONCURRENCY, async (c): Promise<string[] | undefined> => {
    const result = await git.read(repo, ['for-each-ref', `--contains=${c.hash}`, '--format=%(refname)', ...refs])
    if (result.code !== 0) return undefined
    const containing = new Set(result.stdout.split('\n').filter((l) => l !== ''))
    return names.filter((n) => containing.has(`refs/remotes/${n}`))
  })
  const byHash = new Map<string, string[]>()
  boundaries.forEach((c, i) => {
    const list = found[i]
    if (list !== undefined) byHash.set(c.hash, list)
  })
  return commits.map((c) => {
    const list = byHash.get(c.hash)
    return list === undefined ? c : { ...c, longLivedIn: list }
  })
}

/**
 * The commits of the unmerged branches and detached worktrees of a project: everything reachable
 * from their tips and from no long-lived remote branch, plus the fork points on those branches.
 * A branch kept as reference is left out unless `withKept`; without it, its commits are in only when
 * another tip reaches them.
 */
export async function readProjectGraph(
  git: GitReader,
  project: ClassifiedProject,
  now: Millis,
  options: { maxCommits?: number; withKept?: boolean } = {}
): Promise<ProjectGraph> {
  const maxCommits = options.maxCommits ?? DEFAULT_MAX_COMMITS
  const tips: GraphTip[] = [
    ...project.branches
      .filter((b) => (options.withKept ? b.unmerged : countsAsUnmerged(b)))
      // The branches kept as reference last: a commit two branches are on belongs to the one in flight.
      .sort((a, b) => Number(countsAsUnmerged(b)) - Number(countsAsUnmerged(a)))
      .map((b): GraphTip => ({ label: b.name, kind: 'branch', sha: b.sha, class: b.verdict.class })),
    ...project.worktrees.flatMap((w): GraphTip[] =>
      w.unmerged && w.detached && w.sha !== null
        ? [{ label: w.path, kind: 'detached-worktree', sha: w.sha, class: w.verdict.class }]
        : []
    )
  ]
  const longLived = await longLivedTips(git, project.path, project.longLivedBranches)
  const base = { projectId: project.path, tips, longLived, readAt: now }
  if (tips.length === 0) return { ...base, commits: [], truncated: false }

  const positive = [...new Set(tips.map((t) => t.sha))]
  const bounds = [...new Set(longLived.map((l) => l.sha))].map((sha) => `^${sha}`)
  const result = await git.read(project.path, [
    'log',
    '--topo-order',
    '--boundary',
    '-z',
    '--no-show-signature',
    `-n${maxCommits + 1}`,
    `--format=${LOG_FORMAT}`,
    ...positive,
    ...bounds,
    '--'
  ])
  if (result.code !== 0) throw new Error(`git log failed: ${result.stderr.trim().slice(0, 200)}`)
  const { commits, truncated } = cutCommits(parseGitLog(result.stdout), maxCommits)
  const marked = await markLongLivedIn(git, project.path, commits, longLived.map((l) => l.name))
  return { ...base, commits: marked, truncated }
}
