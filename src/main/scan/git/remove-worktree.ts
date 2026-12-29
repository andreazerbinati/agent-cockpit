import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { GitOperation } from '@shared/model'
import type { NameList } from '@shared/worktree-deletion'
import { mapLimit } from './concurrency'
import { gitReason } from './delete-branch'
import { isDirectory, parseWorktreeList, readOperations, type ListedWorktree } from './facts'
import type { Git, GitReader } from './runner'

const MAX_NAMES = 20
const STAT_CONCURRENCY = 32
const NO_COMMIT = /^0+$/

/** Overrides what the configuration may hide: `git worktree remove` would delete it all the same. */
const STATUS_ARGS = ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none']

/** What is in an extra worktree now. Nothing but the record when its folder is gone. */
export interface WorktreeState {
  /** Null before the first commit of its branch. */
  head: string | null
  modified: number
  untracked: number
  ops: GitOperation[]
  ignoredFiles: NameList
  ignoredFolders: NameList
  /** Changes when any of this does, or when a changed file is written again. */
  state: string
}

export type WorktreeStateRead = ({ ok: true } & WorktreeState) | { ok: false; refusal: string }

function nameList(names: readonly string[]): NameList {
  return { names: names.slice(0, MAX_NAMES), total: names.length }
}

/** `status --porcelain -z`: `XY path` per entry; a rename or a copy has the old path as one more field. */
export function parseStatus(text: string): { code: string; path: string }[] {
  const fields = text.split('\0')
  const entries: { code: string; path: string }[] = []
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? ''
    if (field === '') continue
    const code = field.slice(0, 2)
    entries.push({ code, path: field.slice(3) })
    if (/[RC]/.test(code)) i += 1
  }
  return entries
}

async function listWorktrees(git: GitReader, projectPath: string): Promise<ListedWorktree[] | null> {
  const listed = await git.read(projectPath, ['worktree', 'list', '--porcelain'])
  return listed.code === 0 ? parseWorktreeList(listed.stdout) : null
}

/** Size and time of a changed file, so that one more edit to it counts as a change. */
async function stamp(path: string): Promise<string> {
  try {
    const { size, mtimeMs } = await lstat(path)
    return `${size}:${mtimeMs}`
  } catch {
    return 'gone'
  }
}

/** Reads an extra worktree, or says why it cannot be deleted: git does not list it, or what is in it is not known. */
export async function readWorktreeState(git: GitReader, projectPath: string, path: string): Promise<WorktreeStateRead> {
  const listed = await listWorktrees(git, projectPath)
  if (listed === null) return { ok: false, refusal: 'git could not list the worktrees' }
  // The first one is the main checkout.
  const found = listed.slice(1).find((worktree) => worktree.path === path)
  if (found === undefined) return { ok: false, refusal: 'it is no longer a worktree of this project' }
  const head = found.head === null || NO_COMMIT.test(found.head) ? null : found.head
  const seal = (parts: unknown[]): string =>
    createHash('sha256').update(JSON.stringify([head, found.branch, ...parts])).digest('hex')

  if (!(await isDirectory(path))) {
    const none = nameList([])
    return { ok: true, head, modified: 0, untracked: 0, ops: [], ignoredFiles: none, ignoredFolders: none, state: seal(['gone']) }
  }
  // Without its link to the repository, git would read the state of whatever repository is around it.
  if (found.prunable) return { ok: false, refusal: 'its folder is there, but git does not recognise it as a worktree any more' }

  const [status, ops] = await Promise.all([git.read(path, STATUS_ARGS), readOperations(git, path)])
  if (status.code !== 0 || ops === null) return { ok: false, refusal: 'git cannot tell the state of its files' }
  const entries = parseStatus(status.stdout)
  const ignored = entries.filter(({ code }) => code === '!!').map((entry) => entry.path)
  const changed = entries.filter(({ code }) => code !== '!!')
  const untracked = changed.filter(({ code }) => code === '??').length
  const stamps = await mapLimit(changed, STAT_CONCURRENCY, (entry) => stamp(join(path, entry.path)))
  return {
    ok: true,
    head,
    modified: changed.length - untracked,
    untracked,
    ops,
    ignoredFiles: nameList(ignored.filter((name) => !name.endsWith('/'))),
    ignoredFolders: nameList(ignored.filter((name) => name.endsWith('/')).map((name) => name.slice(0, -1))),
    state: seal([ops, ignored, changed, stamps])
  }
}

/**
 * Removes the extra worktree at `path` when it still is what `state` stands for: its folder with
 * everything in it, and git's record of it. Its branch stays. Forced only when it has changes, which
 * are then those of `state`: otherwise git checks once more that it is clean. `refusal` is null when it
 * was removed.
 */
export async function removeWorktreeAt(
  git: Pick<Git, 'read' | 'removeWorktree'>,
  projectPath: string,
  path: string,
  state: string
): Promise<{ refusal: string | null; head: string | null }> {
  const now = await readWorktreeState(git, projectPath, path)
  if (!now.ok) return { refusal: now.refusal, head: null }
  if (now.state !== state) {
    return { refusal: 'it has changed since: look at it again before deleting it', head: null }
  }
  const removed = await git.removeWorktree(projectPath, path, now.modified + now.untracked > 0)
  if (removed.code === 0) return { refusal: null, head: now.head }
  return { refusal: gitReason(removed.stderr) || `git worktree exited with ${removed.code}`, head: null }
}

/**
 * The commits reachable from `tip` that nothing would hold once the worktrees and the branches of
 * `gone` are deleted: no other branch, remote-tracking branch, tag, stash, or `HEAD` of a worktree that
 * stays. Null when git fails.
 */
export async function countCommitsLostWith(
  git: GitReader,
  projectPath: string,
  tip: string,
  gone: { worktrees: readonly string[]; branches: readonly string[] }
): Promise<number | null> {
  const listed = await listWorktrees(git, projectPath)
  if (listed === null) return null
  const heads = listed
    .filter(({ path, head }) => head !== null && !NO_COMMIT.test(head) && !gone.worktrees.includes(path))
    .map(({ head }) => head as string)
  const excluded = gone.branches.map((name) => `--exclude=refs/heads/${name}`)
  // `--all` alone would take the `HEAD` of every worktree, those of `gone` included.
  const args = ['rev-list', '--count', tip, '--not', ...new Set(heads), '--single-worktree', ...excluded, '--all']
  const result = await git.read(projectPath, args)
  const count = result.stdout.trim()
  return result.code === 0 && /^\d+$/.test(count) ? Number(count) : null
}
