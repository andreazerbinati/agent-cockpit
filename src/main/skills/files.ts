// The files of a skill folder: what they are, whether they are still those that were installed, and a
// copy of them in the Trash.
import { createHash } from 'node:crypto'
import { cp, lstat, mkdtemp, readdir, readFile, readlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

/** Left by git, Python and the Finder: neither installed nor written by the developer. */
const IGNORED: ReadonlySet<string> = new Set(['.git', '__pycache__', '__pypackages__', '.DS_Store'])

/** The files of a skill folder by relative path, without those the `skills` package does not install. */
export async function readFiles(root: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name).slice(root.length + 1)
    if (entry.isDirectory() || path === 'metadata.json' || path.split('/').some((part) => IGNORED.has(part))) continue
    files.set(path, await readFile(join(root, path)))
  }
  return files
}

function gitObject(type: 'blob' | 'tree', content: Buffer): Buffer {
  return createHash('sha1').update(`${type} ${content.length}\0`).update(content).digest()
}

/** The id git gives to the folder: the lock file has it for the skills of GitHub. */
async function gitTree(dir: string): Promise<Buffer> {
  const entries = await Promise.all(
    (await readdir(dir, { withFileTypes: true }))
      .filter(({ name }) => !IGNORED.has(name))
      .map(async (entry) => {
        const path = join(dir, entry.name)
        // Git orders a folder as if its name ended with a slash.
        if (entry.isDirectory()) return { name: entry.name, key: `${entry.name}/`, mode: '40000', id: await gitTree(path) }
        const link = entry.isSymbolicLink()
        const content = link ? Buffer.from(await readlink(path)) : await readFile(path)
        const mode = link ? '120000' : (await lstat(path)).mode & 0o100 ? '100755' : '100644'
        return { name: entry.name, key: entry.name, mode, id: gitObject('blob', content) }
      })
  )
  entries.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)))
  return gitObject('tree', Buffer.concat(entries.flatMap(({ mode, name, id }) => [Buffer.from(`${mode} ${name}\0`), id])))
}

/** The hash of the versions of the package that write version 3 of the lock file without a `commit`. */
export function earlierContentHash(files: ReadonlyMap<string, Buffer>): string {
  const hash = createHash('sha256')
  for (const [path, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) hash.update(path).update(content)
  return hash.digest('hex')
}

/** The hash the package documents under "Lock File Content Hash". */
export function contentHash(files: ReadonlyMap<string, Buffer>): string {
  const hash = createHash('sha256')
  for (const [path, raw] of [...files].sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    const content = raw.includes(0) ? raw : Buffer.from(raw.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
    hash.update(`${path}\0${content.length}\0`).update(content)
  }
  return hash.digest('hex')
}

/**
 * True when the files of the folder are those the hash of the lock file was computed from. False when
 * they are not and when it cannot be told.
 */
export async function isAsInstalled(folder: string, lockedHash: string): Promise<boolean> {
  try {
    if (/^[0-9a-f]{40}$/.test(lockedHash)) return (await gitTree(folder)).toString('hex') === lockedHash
    const files = await readFiles(folder)
    return contentHash(files) === lockedHash || earlierContentHash(files) === lockedHash
  } catch {
    return false
  }
}

/** Puts a copy of the folder in the Trash, under the name of the folder, and leaves the folder where it is. */
export async function trashCopy(folder: string, trash: (path: string) => Promise<void>): Promise<void> {
  const temporary = await mkdtemp(join(tmpdir(), 'cockpit-skill-'))
  try {
    const copy = join(temporary, basename(folder))
    await cp(folder, copy, { recursive: true, verbatimSymlinks: true })
    await trash(copy)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
