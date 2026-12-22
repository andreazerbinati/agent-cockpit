import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_SCAN_DEPTH, DEFAULT_SCAN_EXCLUDE } from '@shared/settings'

export interface DiscoverOptions {
  maxDepth?: number
  exclude?: string[]
}

export interface PerimeterDiscovery {
  /** Paths of the git repositories found, without duplicates, sorted. */
  projects: string[]
  /** One entry per folder asked for, in the same order. `found` is false when it is not an existing directory. */
  folders: { path: string; found: boolean }[]
}

/** The path with a leading `~` replaced by the home folder. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === '~') return home
  if (path.startsWith('~/')) return join(home, path.slice(2))
  return path
}

/** True for an existing directory or a symbolic link to one; any error means false. */
export function isDirectory(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isDirectory(), () => false)
}

/**
 * Git repositories under `root`, as `discover` in `tidy.py`: a folder with a `.git` directory is a
 * project and is not descended; a folder with a `.git` file (linked worktree, submodule) is skipped
 * and not descended; dot folders and `exclude` names are not entered; folders deeper than
 * `maxDepth` are not read. Symbolic links to folders are not followed. Sorted.
 */
export async function discoverProjects(root: string, options: DiscoverOptions = {}): Promise<string[]> {
  const maxDepth = options.maxDepth ?? DEFAULT_SCAN_DEPTH
  const exclude = new Set(options.exclude ?? DEFAULT_SCAN_EXCLUDE)
  const found: string[] = []

  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const gitEntry = entries.find((e) => e.name === '.git')
    if (gitEntry) {
      const isProject =
        gitEntry.isDirectory() || (gitEntry.isSymbolicLink() && (await isDirectory(join(dir, '.git'))))
      if (isProject) found.push(dir)
      return
    }
    if (depth >= maxDepth) return
    const children = entries.filter(
      (e) => e.isDirectory() && !e.name.startsWith('.') && !exclude.has(e.name)
    )
    await Promise.all(children.map((e) => walk(join(dir, e.name), depth + 1)))
  }

  await walk(resolve(expandHome(root)), 0)
  return found.sort()
}

/**
 * Git repositories under every folder, each found as `discoverProjects` does. A repository reached
 * from two folders (one inside the other, or the same one twice) is listed once. A missing folder
 * gives no repository.
 */
export async function discoverPerimeter(
  folders: readonly string[],
  options: DiscoverOptions = {}
): Promise<PerimeterDiscovery> {
  const reads = await Promise.all(
    folders.map(async (path) => {
      const found = await isDirectory(resolve(expandHome(path)))
      return { path, found, projects: found ? await discoverProjects(path, options) : [] }
    })
  )
  return {
    projects: [...new Set(reads.flatMap((read) => read.projects))].sort(),
    folders: reads.map(({ path, found }) => ({ path, found }))
  }
}
