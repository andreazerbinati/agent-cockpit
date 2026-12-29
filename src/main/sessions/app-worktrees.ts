import { homedir } from 'node:os'
import { join } from 'node:path'
import { isObject, loadCached, str, UNKNOWN_SHAPE, UNREADABLE, type FileCache, type Parsed } from './files'

/**
 * The worktrees the Claude app created and still tracks, by path: the id of the session that uses
 * each one, or null for one that no session uses.
 */
export type AppWorktrees = ReadonlyMap<string, string | null>

/** Only the path and the session of each worktree are kept. One entry of another shape makes the whole file unknown. */
function parseRegistry(text: string): Parsed<AppWorktrees> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, code: UNREADABLE }
  }
  if (!isObject(raw) || !isObject(raw.worktrees)) return { ok: false, code: UNKNOWN_SHAPE }
  const worktrees = new Map<string, string | null>()
  for (const entry of Object.values(raw.worktrees)) {
    const path = isObject(entry) ? str(entry.path) : null
    const leasedBy = isObject(entry) ? (entry.leasedBy ?? null) : undefined
    if (path === null || (leasedBy !== null && typeof leasedBy !== 'string')) return { ok: false, code: UNKNOWN_SHAPE }
    worktrees.set(path, leasedBy)
  }
  return { ok: true, value: worktrees }
}

/**
 * Reads `git-worktrees.json` of the Claude app: an internal format, undocumented, see "The Claude
 * app's session records" in README.md. Null when it is missing or not as expected.
 */
export function createAppWorktreeReader(options: { home?: string } = {}): { read(): Promise<AppWorktrees | null> } {
  const file = join(options.home ?? homedir(), 'Library', 'Application Support', 'Claude', 'git-worktrees.json')
  const cache: FileCache<AppWorktrees> = new Map()
  return {
    async read() {
      const parsed = await loadCached(file, cache, parseRegistry)
      return parsed?.ok ? parsed.value : null
    }
  }
}
