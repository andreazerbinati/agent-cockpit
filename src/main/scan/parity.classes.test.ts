// Compares the class of every branch, extra worktree and stash with a scan made by
// `tidy.py scan --no-fetch --no-mr`. Skipped unless COCKPIT_TIDY_SCAN holds the path of such a file.
// Read-only: the git runner allowlist guarantees it. The output gives counts by kind and by
// `tidy class -> cockpit class`; COCKPIT_PARITY_VERBOSE=1 adds the names (they name repositories).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { classifyProject } from './classify'
import { createGit, findTool, readProjectFacts } from './git'
import { mapLimit } from './git/concurrency'

interface ScanItem {
  kind: 'branch' | 'worktree' | 'stash'
  name?: string
  path?: string
  sha?: string
  class: string
}

interface ScanRepo {
  path: string
  items: ScanItem[]
}

const scanPath = process.env['COCKPIT_TIDY_SCAN']
const verbose = process.env['COCKPIT_PARITY_VERBOSE'] === '1'

describe.skipIf(!scanPath)('parity of the classes with tidy.py', () => {
  it('gives every item the class the scan gives it', { timeout: 600_000 }, async () => {
    const scan = JSON.parse(readFileSync(scanPath as string, 'utf8')) as { generated_at: number; repos: ScanRepo[] }
    const now = Math.round(scan.generated_at * 1000)
    const git = createGit((await findTool('git')) as string)

    const all = await mapLimit(scan.repos, 6, async (repo) => ({
      repo,
      project: classifyProject(await readProjectFacts(git, repo.path, null, now), now)
    }))

    // "kind: tidy -> cockpit" counts, and "kind: only in tidy / only in cockpit" counts.
    const differences = new Map<string, number>()
    const note = (kind: string, change: string, detail: string): void => {
      const key = `${kind}: ${change}`
      differences.set(key, (differences.get(key) ?? 0) + 1)
      if (verbose) console.log(`DIFF ${key} ${detail}`)
    }
    const totals = { branch: 0, worktree: 0, stash: 0 }

    for (const { repo, project } of all) {
      const mine = {
        branch: new Map(project.branches.map((b) => [b.name, b.verdict] as const)),
        worktree: new Map(project.worktrees.map((w) => [w.path, w.verdict] as const)),
        stash: new Map(project.stashes.map((s) => [s.sha, s.verdict] as const))
      }
      const seen = { branch: new Set<string>(), worktree: new Set<string>(), stash: new Set<string>() }

      for (const item of repo.items) {
        const key = (item.kind === 'branch' ? item.name : item.kind === 'worktree' ? item.path : item.sha) as string
        seen[item.kind].add(key)
        totals[item.kind] += 1
        const verdict = mine[item.kind].get(key)
        if (verdict === undefined) {
          note(item.kind, 'only in tidy', `${repo.path} ${key}`)
        } else if (verdict.class !== item.class) {
          note(item.kind, `${item.class} -> ${verdict.class} (${verdict.reason})`, `${repo.path} ${key}`)
        }
      }
      for (const kind of ['branch', 'worktree', 'stash'] as const) {
        for (const key of mine[kind].keys()) {
          if (!seen[kind].has(key)) note(kind, 'only in cockpit', `${repo.path} ${key}`)
        }
      }
    }

    const summary = {
      projects: all.length,
      compared: totals,
      differences: Object.fromEntries([...differences].sort())
    }
    console.log(`PARITY-CLASSES ${JSON.stringify(summary, null, 1)}`)
    expect(Object.fromEntries(differences)).toEqual({})
  })
})
