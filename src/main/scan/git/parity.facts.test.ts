// Compares the local facts with a scan made by `tidy.py scan --no-fetch --no-mr`.
// Skipped unless COCKPIT_TIDY_SCAN holds the path of such a file. Read-only: the runner allowlist
// guarantees it. Set COCKPIT_PARITY_VERBOSE=1 to print each difference (it names repositories).
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { discoverProjects } from './discover'
import { readProjectFacts } from './facts'
import { mapLimit } from './concurrency'
import { createGit, findTool } from './runner'

interface ScanItem {
  kind: 'branch' | 'worktree' | 'stash'
  name?: string
  sha?: string
  upstream?: string | null
  gone?: boolean
  ahead?: number
  unique?: number | null
  merged_into?: string | null
  worktree?: string | null
  path?: string
  branch?: string | null
  detached?: boolean
  locked?: boolean
  origin_kind?: string
  modified?: number
  untracked?: number
  missing?: boolean
}

interface ScanRepo {
  path: string
  default: string | null
  checkout: { branch: string | null; status_ok: boolean; modified: number; untracked: number }
  items: ScanItem[]
}

const scanPath = process.env['COCKPIT_TIDY_SCAN']
const verbose = process.env['COCKPIT_PARITY_VERBOSE'] === '1'

describe.skipIf(!scanPath)('parity of the local facts with tidy.py', () => {
  it('reads the same facts as the scan file', { timeout: 600_000 }, async () => {
    const scan = JSON.parse(readFileSync(scanPath as string, 'utf8')) as { repos: ScanRepo[] }
    const git = createGit((await findTool('git')) as string)

    const paths = await discoverProjects(join(homedir(), 'dev'))
    const mismatches = new Map<string, number>()
    const note = (field: string, detail: string): void => {
      mismatches.set(field, (mismatches.get(field) ?? 0) + 1)
      if (verbose) console.log(`MISMATCH ${field}: ${detail}`)
    }
    const compare = (field: string, where: string, mine: unknown, theirs: unknown): void => {
      if (mine !== theirs) note(field, `${where} mine=${String(mine)} tidy=${String(theirs)}`)
    }

    const scanPaths = scan.repos.map((r) => r.path).sort()
    const missingFromScan = paths.filter((p) => !scanPaths.includes(p))
    const missingFromRead = scanPaths.filter((p) => !paths.includes(p))
    missingFromScan.forEach((p) => note('project-only-in-cockpit', p))
    missingFromRead.forEach((p) => note('project-only-in-scan', p))

    const started = Date.now()
    const now = Date.now()
    const all = await mapLimit(paths, 6, async (path) => ({ path, facts: await readProjectFacts(git, path, null, now) }))
    const wallMs = Date.now() - started

    let branchCount = 0
    let worktreeCount = 0
    let stashCount = 0
    let notes = 0
    for (const { path, facts } of all) {
      const repo = scan.repos.find((r) => r.path === path)
      if (!repo) continue
      notes += facts.notes.length
      compare('default', path, facts.defaultBranch, repo.default)
      compare('checkout.branch', path, facts.mainCheckout.branch, repo.checkout.branch)
      compare('checkout.statusOk', path, facts.mainCheckout.tree.statusOk, repo.checkout.status_ok)
      compare('checkout.modified', path, facts.mainCheckout.tree.modified, repo.checkout.modified)
      compare('checkout.untracked', path, facts.mainCheckout.tree.untracked, repo.checkout.untracked)

      const theirBranches = repo.items.filter((i) => i.kind === 'branch')
      const mineByName = new Map(facts.branches.map((b) => [b.name, b]))
      for (const t of theirBranches) {
        const b = mineByName.get(t.name as string)
        const where = `${path} ${t.name}`
        if (!b) {
          note('branch-missing-in-cockpit', where)
          continue
        }
        branchCount += 1
        compare('branch.sha', where, b.sha, t.sha)
        compare('branch.upstream', where, b.upstream, t.upstream)
        compare('branch.gone', where, b.upstreamGone, t.gone)
        compare('branch.ahead', where, b.ahead, t.ahead)
        compare('branch.unique', where, b.localOnlyCommits, t.unique)
        compare('branch.merged_into', where, b.mergedInto, t.merged_into)
        compare('branch.worktree', where, b.worktreePath, t.worktree)
      }
      for (const b of facts.branches) {
        if (!theirBranches.some((t) => t.name === b.name)) note('branch-only-in-cockpit', `${path} ${b.name}`)
      }

      const theirTrees = repo.items.filter((i) => i.kind === 'worktree')
      for (const t of theirTrees) {
        const w = facts.worktrees.find((x) => x.path === t.path)
        const where = `${path} ${t.path}`
        if (!w) {
          note('worktree-missing-in-cockpit', where)
          continue
        }
        worktreeCount += 1
        compare('worktree.branch', where, w.branch, t.branch)
        compare('worktree.detached', where, w.detached, t.detached)
        compare('worktree.locked', where, w.locked, t.locked)
        compare('worktree.origin_kind', where, w.origin, t.origin_kind)
        compare('worktree.missing', where, w.missing, t.missing ?? false)
        if (!t.missing && w.tree) {
          compare('worktree.modified', where, w.tree.modified, t.modified)
          compare('worktree.untracked', where, w.tree.untracked, t.untracked)
        }
      }
      for (const w of facts.worktrees) {
        if (!theirTrees.some((t) => t.path === w.path)) note('worktree-only-in-cockpit', `${path} ${w.path}`)
      }

      const theirStashes = repo.items.filter((i) => i.kind === 'stash').length
      stashCount += facts.stashes.length
      compare('stash.count', path, facts.stashes.length, theirStashes)
    }

    const summary = {
      projectsRead: all.length,
      projectsInScan: scan.repos.length,
      branchesCompared: branchCount,
      worktreesCompared: worktreeCount,
      stashes: stashCount,
      projectNotes: notes,
      wallMs,
      mismatchesByField: Object.fromEntries(mismatches)
    }
    console.log(`PARITY ${JSON.stringify(summary)}`)
    expect(Object.fromEntries(mismatches)).toEqual({})
  })
})
