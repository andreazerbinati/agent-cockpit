import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface DiscoverOptions {
  maxDepth?: number
  exclude?: string[]
}

export const DEFAULT_MAX_DEPTH = 5
export const DEFAULT_EXCLUDE: readonly string[] = ['archive', 'node_modules']

function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

/**
 * Git repositories under `root`, as `discover` in `tidy.py`: a folder with a `.git` directory is a
 * project and is not descended; a folder with a `.git` file (linked worktree, submodule) is skipped
 * and not descended; dot folders and `exclude` names are not entered; folders deeper than
 * `maxDepth` are not read. Symbolic links to folders are not followed. Sorted.
 */
export async function discoverProjects(root: string, options: DiscoverOptions = {}): Promise<string[]> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const exclude = new Set(options.exclude ?? DEFAULT_EXCLUDE)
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
      let isDirectory = gitEntry.isDirectory()
      if (!isDirectory && gitEntry.isSymbolicLink()) {
        isDirectory = await stat(join(dir, '.git')).then((s) => s.isDirectory(), () => false)
      }
      if (isDirectory) found.push(dir)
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
