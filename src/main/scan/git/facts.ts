import { access, stat } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import type {
  BranchFacts,
  BranchMergeRequest,
  GitOperation,
  MainCheckout,
  Millis,
  MergeRequest,
  MergeRequestData,
  ProjectFacts,
  StashFacts,
  TreeState,
  WorktreeFacts,
  WorktreeOrigin
} from '@shared/model'
import { DEFAULT_LONG_LIVED_NAMES, DEFAULT_LONG_LIVED_PREFIXES, type BranchRules } from '@shared/settings'
import { mapLimit } from './concurrency'
import type { GitReader, GitResult } from './runner'

const BRANCH_CONCURRENCY = 8
const APP_POOL = /^[a-z]+-[a-z]+-[0-9a-f]{6}$/
const OPS: readonly (readonly [string, GitOperation])[] = [
  ['MERGE_HEAD', 'merge'],
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
  ['BISECT_LOG', 'bisect']
]
const TMP_PREFIXES = ['/tmp/', '/private/tmp/', '/var/folders/', '/private/var/folders/']
const MAX_STASH_MESSAGE = 120
const MAX_LOCK_REASON = 120
const FULL_OR_ABBREVIATED_SHA = /^[0-9a-f]{4,64}$/i

// ---------------------------------------------------------------- small helpers

/**
 * `text` without leading and trailing newlines. Other whitespace is kept: a line of
 * `status --porcelain` can begin with a space.
 */
function stripNewlines(text: string): string {
  return text.replace(/^\n+/, '').replace(/\n+$/, '')
}

interface Out {
  ok: boolean
  text: string
}

async function run(git: GitReader, repo: string, args: string[]): Promise<Out> {
  const result: GitResult = await git.read(repo, args)
  return { ok: result.code === 0, text: stripNewlines(result.stdout) }
}

function count(out: Out): number | null {
  return out.ok && /^\d+$/.test(out.text) ? Number(out.text) : null
}

/**
 * The time of the entry that `reflog show -1 --date=unix --format=%gd` prints as
 * `<branch>@{<unix seconds>}`. The date placeholders, such as `%ct`, give the dates of the commit the
 * entry points to instead. Null without an entry: git then prints nothing and succeeds.
 */
function reflogEntryTime(out: Out): Millis | null {
  const seconds = out.ok ? /@\{(\d+)\}$/.exec(out.text)?.[1] : undefined
  return seconds === undefined ? null : Number(seconds) * 1000
}

/**
 * Commits reachable from `to` and not from `from`, as `rev-list --count <to> --not <from>`. Null
 * when git fails (for example `from` is not in the repository), when the call is not allowed, or
 * when git warns that a revision is ambiguous (an abbreviated hash that is also a ref name: git
 * takes the ref and exits 0, so the count would be of something else). It never throws for a bad
 * revision. Git runs with `LC_ALL=C`, so the warning text is stable.
 */
export async function countCommitsBetween(
  git: GitReader,
  projectPath: string,
  from: string,
  to: string
): Promise<number | null> {
  try {
    const result = await git.read(projectPath, ['rev-list', '--count', to, '--not', from])
    if (result.stderr.includes('is ambiguous')) return null
    return count({ ok: result.code === 0, text: stripNewlines(result.stdout) })
  } catch {
    return null
  }
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).filter((l) => l !== '')
}

/**
 * The remote URL without credentials: the userinfo of a `scheme://user:secret@host/path` URL is
 * removed (`http(s)`, `ssh`, any URL with `://`). `git@host:path` is kept: `git` is not a secret.
 */
export function stripUserinfo(url: string): string {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/s.exec(url)
  if (match === null) return url
  const authority = match[2] ?? ''
  const at = authority.lastIndexOf('@')
  return at === -1 ? url : `${match[1] ?? ''}${authority.slice(at + 1)}${match[3] ?? ''}`
}

export function worktreeOrigin(path: string): WorktreeOrigin {
  const parts = path.split(sep)
  if (parts.includes('.claude') && parts.includes('worktrees')) {
    return APP_POOL.test(basename(path)) ? 'claude-app' : 'claude'
  }
  if (parts.includes('.cursor')) return 'cursor'
  if (TMP_PREFIXES.some((p) => path.startsWith(p))) return 'tmp'
  return 'other'
}

/** Which branch names are long-lived in every project, besides its default branch. */
export type LongLivedRules = Pick<BranchRules, 'longLivedNames' | 'longLivedPrefixes'>

const DEFAULT_LONG_LIVED_RULES: LongLivedRules = {
  longLivedNames: [...DEFAULT_LONG_LIVED_NAMES],
  longLivedPrefixes: [...DEFAULT_LONG_LIVED_PREFIXES]
}

export function isLongLivedName(name: string, defaultBranch: string | null, rules: LongLivedRules): boolean {
  return (
    name === defaultBranch ||
    rules.longLivedNames.includes(name) ||
    rules.longLivedPrefixes.some((prefix) => name.startsWith(prefix))
  )
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- tree state

/** The operations in progress of the checkout whose git dir is `gitDir`. */
async function operationsIn(gitDir: string): Promise<GitOperation[]> {
  const found = new Set<GitOperation>()
  await Promise.all(
    OPS.map(async ([file, op]) => {
      if (await exists(join(gitDir, file))) found.add(op)
    })
  )
  return [...found].sort()
}

/** The operations in progress of a checkout; null when git does not say where its git dir is. */
export async function readOperations(git: GitReader, path: string): Promise<GitOperation[] | null> {
  const gitDir = await run(git, path, ['rev-parse', '--absolute-git-dir'])
  return gitDir.ok ? operationsIn(gitDir.text) : null
}

export async function readTreeState(git: GitReader, path: string): Promise<TreeState> {
  const [status, gitDir] = await Promise.all([
    run(git, path, ['status', '--porcelain']),
    run(git, path, ['rev-parse', '--absolute-git-dir'])
  ])
  const statusLines = lines(status.text)
  const ops: GitOperation[] = []
  let activityAt = 0
  if (gitDir.ok) {
    ops.push(...(await operationsIn(gitDir.text)))
    const times = await Promise.all(
      ['index', 'HEAD', join('logs', 'HEAD')].map((f) =>
        stat(join(gitDir.text, f)).then(
          (s) => Math.floor(s.mtimeMs),
          () => 0
        )
      )
    )
    activityAt = Math.max(0, ...times)
  }
  return {
    statusOk: status.ok,
    modified: status.ok ? statusLines.filter((l) => !l.startsWith('??') && !l.startsWith('!!')).length : 0,
    untracked: status.ok ? statusLines.filter((l) => l.startsWith('??')).length : 0,
    ops,
    activityAt
  }
}

// ---------------------------------------------------------------- worktree list

export interface ListedWorktree {
  path: string
  head: string | null
  branch: string | null
  detached: boolean
  locked: boolean
  lockReason: string | null
  prunable: boolean
}

export function parseWorktreeList(text: string): ListedWorktree[] {
  const trees: ListedWorktree[] = []
  let current: ListedWorktree | null = null
  for (const line of [...text.split('\n'), '']) {
    if (line === '') {
      if (current) trees.push(current)
      current = null
      continue
    }
    const space = line.indexOf(' ')
    const key = space === -1 ? line : line.slice(0, space)
    const value = space === -1 ? '' : line.slice(space + 1)
    if (key === 'worktree') {
      current = {
        path: value,
        head: null,
        branch: null,
        detached: false,
        locked: false,
        lockReason: null,
        prunable: false
      }
    } else if (current === null) {
      continue
    } else if (key === 'HEAD') {
      current.head = value
    } else if (key === 'branch') {
      current.branch = value.replace('refs/heads/', '')
    } else if (key === 'detached' || key === 'locked' || key === 'prunable') {
      current[key] = true
      if (key === 'locked' && value !== '') current.lockReason = [...value].slice(0, MAX_LOCK_REASON).join('')
    }
  }
  return trees
}

// ---------------------------------------------------------------- merge requests

/** `tipCovered` and `commitsAfter` of one merge request of a branch. */
async function tipCoverage(
  git: GitReader,
  repo: string,
  tip: string,
  m: MergeRequest
): Promise<Pick<BranchMergeRequest, 'tipCovered' | 'commitsAfter'>> {
  if (m.state !== 'merged' || m.sha === null) return { tipCovered: null, commitsAfter: null }
  const sha = m.sha
  if (sha === tip) return { tipCovered: true, commitsAfter: 0 }
  if (!FULL_OR_ABBREVIATED_SHA.test(sha)) return { tipCovered: false, commitsAfter: null }
  const ancestor = await git.read(repo, ['merge-base', '--is-ancestor', tip, sha])
  // 0: the tip is in the MR's sha; 1: it is not; anything else: the sha is not in this repository.
  if (ancestor.code === 0) return { tipCovered: true, commitsAfter: 0 }
  if (ancestor.code !== 1) return { tipCovered: false, commitsAfter: null }
  const after = count(await run(git, repo, ['rev-list', '--count', `${sha}..${tip}`]))
  return { tipCovered: false, commitsAfter: after }
}

/**
 * The long-lived remote branches that contain `sha`, in the order of `longLived`. Null when `sha`
 * is not a hash or git fails, which is what it does for a commit that is not in the repository.
 */
async function longLivedContaining(
  git: GitReader,
  repo: string,
  sha: string,
  longLived: readonly string[]
): Promise<string[] | null> {
  if (!FULL_OR_ABBREVIATED_SHA.test(sha)) return null
  if (longLived.length === 0) return []
  const refs = longLived.map((n) => `refs/remotes/${n}`)
  const result = await git.read(repo, ['for-each-ref', `--contains=${sha}`, '--format=%(refname)', ...refs])
  if (result.code !== 0) return null
  const containing = new Set(lines(result.stdout))
  return longLived.filter((n) => containing.has(`refs/remotes/${n}`))
}

async function branchMergeRequests(
  git: GitReader,
  repo: string,
  branch: string,
  tip: string,
  all: readonly MergeRequest[],
  longLived: readonly string[]
): Promise<BranchMergeRequest[]> {
  const mine = all.filter((m) => m.sourceBranch === branch)
  return Promise.all(
    mine.map(async (m): Promise<BranchMergeRequest> => {
      const coverage = await tipCoverage(git, repo, tip, m)
      // Saved data from before the field existed has no `squashCommitSha`.
      const squash = typeof m.squashCommitSha === 'string' ? m.squashCommitSha : null
      const squashIn =
        coverage.tipCovered === true && squash !== null ? await longLivedContaining(git, repo, squash, longLived) : null
      return { ...m, squashCommitSha: squash, ...coverage, squashIn }
    })
  )
}

// ---------------------------------------------------------------- the read

const BRANCH_FORMAT = [
  '%(refname:lstrip=2)',
  '%(objectname)',
  '%(upstream:short)',
  '%(upstream:track)',
  '%(committerdate:unix)',
  '%(worktreepath)'
].join('%00')

const STASH_FORMAT = '%gd%x00%H%x00%ct%x00%gs'

function emptyTree(): TreeState {
  return { statusOk: false, modified: 0, untracked: 0, ops: [], activityAt: 0 }
}

/**
 * Reads the local facts of one project from its repository on disk, without fetching; the merge
 * requests are the ones passed in. Never throws: a failing call degrades the facts and may add a
 * note.
 */
export async function readProjectFacts(
  git: GitReader,
  projectPath: string,
  mergeRequests: MergeRequestData | null,
  now: Millis,
  longLived: LongLivedRules = DEFAULT_LONG_LIVED_RULES
): Promise<ProjectFacts> {
  try {
    return await readFacts(git, projectPath, mergeRequests, now, longLived)
  } catch (error) {
    return {
      path: projectPath,
      name: basename(projectPath),
      origin: null,
      defaultBranch: null,
      longLivedBranches: [],
      mainCheckout: { path: projectPath, branch: null, sha: null, tree: emptyTree() },
      worktrees: [],
      branches: [],
      stashes: [],
      mergeRequestData: mergeRequests ? { readAt: mergeRequests.readAt, partial: mergeRequests.partial } : null,
      notes: [{ code: 'read-failed', detail: error instanceof Error ? error.message : String(error) }],
      readAt: now
    }
  }
}

async function readFacts(
  git: GitReader,
  repo: string,
  mergeRequestData: MergeRequestData | null,
  now: Millis,
  longLived: LongLivedRules
): Promise<ProjectFacts> {
  const failures: string[] = []

  const [originOut, headOut, remotesOut, worktreeOut] = await Promise.all([
    run(git, repo, ['remote', 'get-url', 'origin']),
    run(git, repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']),
    run(git, repo, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin']),
    run(git, repo, ['worktree', 'list', '--porcelain'])
  ])
  const origin = originOut.ok ? stripUserinfo(originOut.text) : null

  // default branch and the remote long-lived branches used as merge targets
  const remoteNames = new Set(
    lines(remotesOut.text)
      .filter((x) => x.includes('/'))
      .map((x) => x.slice(x.indexOf('/') + 1))
  )
  let defaultBranch: string | null = headOut.ok && headOut.text.includes('/') ? headOut.text.slice(headOut.text.indexOf('/') + 1) : null
  if (!defaultBranch) defaultBranch = ['main', 'master', 'develop'].find((n) => remoteNames.has(n)) ?? null
  const longLivedBranches = [...remoteNames]
    .filter((n) => isLongLivedName(n, defaultBranch, longLived))
    .sort()
    .map((n) => `origin/${n}`)

  // worktrees: the first listed one is the main checkout
  const trees = parseWorktreeList(worktreeOut.text)
  const mainTree = trees[0] ?? { path: repo, head: null, branch: null }
  if (!worktreeOut.ok) failures.push('worktree list')

  // branches
  const mergedByTrunk = await Promise.all(
    longLivedBranches.map((trunk) =>
      run(git, repo, ['for-each-ref', `--merged=refs/remotes/${trunk}`, '--format=%(refname:short)', 'refs/heads'])
    )
  )
  const longLivedIn = new Map<string, string[]>()
  longLivedBranches.forEach((trunk, i) => {
    for (const name of lines(mergedByTrunk[i]?.text ?? '')) {
      const list = longLivedIn.get(name)
      if (list) list.push(trunk)
      else longLivedIn.set(name, [trunk])
    }
  })

  const branchesOut = await run(git, repo, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads'])
  if (!branchesOut.ok) failures.push('for-each-ref refs/heads')
  const mrs = mergeRequestData?.mergeRequests ?? []
  const rawBranches = lines(branchesOut.text)
    .map((line) => line.split('\0'))
    .filter((f) => f.length >= 6)

  const branches = await mapLimit(rawBranches, BRANCH_CONCURRENCY, async (f): Promise<BranchFacts> => {
    const name = f[0] ?? ''
    const sha = f[1] ?? ''
    const upstream = f[2] || null
    const track = f[3] ?? ''
    const ahead = /ahead (\d+)/.exec(track)
    const containing = longLivedIn.get(name) ?? []
    const merged = containing[0] ?? null
    const [unique, lastReflog, branchMrs] = await Promise.all([
      run(git, repo, ['rev-list', '--count', sha, '--not', '--remotes']),
      merged !== null && upstream === null
        ? run(git, repo, ['reflog', 'show', '-1', '--date=unix', '--format=%gd', `refs/heads/${name}`])
        : Promise.resolve(null),
      branchMergeRequests(git, repo, name, sha, mrs, longLivedBranches)
    ])
    return {
      name,
      sha,
      upstream,
      upstreamGone: track.includes('gone'),
      ahead: ahead ? Number(ahead[1]) : 0,
      tipDate: Number(f[4] || 0) * 1000,
      worktreePath: f[5] || null,
      checkedOutInMain: mainTree.branch === name,
      isLongLived: isLongLivedName(name, defaultBranch, longLived),
      mergedInto: merged,
      longLivedIn: containing,
      localOnlyCommits: count(unique),
      lastReflogAt: lastReflog && reflogEntryTime(lastReflog),
      mergeRequests: branchMrs
    }
  })

  // main checkout and linked worktrees
  const mainCheckout: MainCheckout = {
    path: repo,
    branch: mainTree.branch,
    sha: mainTree.head,
    tree: await readTreeState(git, repo)
  }
  const worktrees = await mapLimit(trees.slice(1), BRANCH_CONCURRENCY, async (t): Promise<WorktreeFacts> => {
    const createdBy = worktreeOrigin(t.path)
    const base = {
      path: t.path,
      branch: t.branch,
      detached: t.detached,
      locked: t.locked,
      lockReason: t.lockReason,
      origin: createdBy,
      // By the name only: the cockpit corrects it when it can read the app's own list.
      appManaged: createdBy === 'claude-app' ? ('name' as const) : null
    }
    if (t.prunable || !(await isDirectory(t.path))) {
      return { ...base, sha: null, missing: true, tree: null, localOnlyCommits: null }
    }
    // A worktree on a listed branch is classified from that branch. Without one (detached HEAD, or a
    // branch missing from the list) its own commits on no remote are counted.
    const branchListed = t.branch !== null && branches.some((b) => b.name === t.branch)
    const [tree, localOnly] = await Promise.all([
      readTreeState(git, t.path),
      t.detached || !branchListed
        ? run(git, t.path, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])
        : Promise.resolve(null)
    ])
    return { ...base, sha: t.head, missing: false, tree, localOnlyCommits: localOnly ? count(localOnly) : null }
  })

  // stashes
  const stashOut = await run(git, repo, ['stash', 'list', `--format=${STASH_FORMAT}`])
  const branchNames = new Set(branches.map((b) => b.name))
  const stashes: StashFacts[] = []
  for (const line of lines(stashOut.text)) {
    const f = line.split('\0')
    if (f.length < 4) continue
    const subject = f.slice(3).join('\0')
    const m = /^(?:WIP on|On) ([^:]+):\s*(.*)/.exec(subject)
    const base = m ? (m[1] ?? null) : null
    stashes.push({
      ref: f[0] ?? '',
      sha: f[1] ?? '',
      date: Number(f[2] || 0) * 1000,
      branch: base,
      message: [...(m ? (m[2] ?? '') : subject)].slice(0, MAX_STASH_MESSAGE).join(''),
      branchExists: base ? branchNames.has(base) : null
    })
  }

  return {
    path: repo,
    name: basename(repo),
    origin,
    defaultBranch,
    longLivedBranches,
    mainCheckout,
    worktrees,
    branches,
    stashes,
    mergeRequestData: mergeRequestData ? { readAt: mergeRequestData.readAt, partial: mergeRequestData.partial } : null,
    notes: failures.length ? [{ code: 'read-failed', detail: `git failed: ${failures.join(', ')}` }] : [],
    readAt: now
  }
}
