import { execFile } from 'node:child_process'
import { access, constants, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join, sep } from 'node:path'

/** Folders searched after those of the `PATH`: an app started from the Finder may get a minimal one. */
export const TOOL_FOLDERS: readonly string[] = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']

export interface FindToolOptions {
  /** Environment whose `PATH` is searched; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv
  /** Folders searched after the `PATH`; defaults to `TOOL_FOLDERS`. */
  fallbackFolders?: readonly string[]
}

/**
 * The folders of a `PATH` value that may supply a tool. The binary must be one the developer
 * chose: a relative entry depends on the folder the app runs in, and `npm` puts the
 * `node_modules/.bin` folders in front of the `PATH`, where any dependency can add a program.
 */
function pathFolders(path: string): string[] {
  return path.split(delimiter).filter((folder) => isAbsolute(folder) && !folder.split(sep).includes('node_modules'))
}

/**
 * The absolute path of the first executable file called `name` in the folders of the `PATH`, in
 * their order, then in the fallback folders; null when there is none. Nothing is started.
 */
export async function findTool(name: 'git' | 'glab' | 'gh', options: FindToolOptions = {}): Promise<string | null> {
  const { env = process.env, fallbackFolders = TOOL_FOLDERS } = options
  for (const folder of [...pathFolders(env['PATH'] ?? ''), ...fallbackFolders]) {
    const candidate = join(folder, name)
    try {
      const info = await stat(candidate)
      if (!info.isFile()) continue
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // not here, try the next folder
    }
  }
  return null
}

export interface GitResult {
  /** Exit code of the process; 124 on timeout, 127 when it could not be started. */
  code: number
  stdout: string
  stderr: string
}

export interface ReadOptions {
  timeoutMs?: number
}

export interface Git {
  /**
   * Runs `git <hardening options> -C <repoPath> <args>`. Rejects (without starting a process) when
   * the arguments are not a read-only subcommand of the allowlist. A git failure is a result with a
   * non-zero code, never a rejection.
   */
  read(repoPath: string, args: readonly string[], options?: ReadOptions): Promise<GitResult>
  /**
   * Fetches `refs/heads/*` of `origin` into `refs/remotes/origin/*` and prunes the ones that are
   * gone. Nothing else is written: no local branch, no tag, no `FETCH_HEAD`, no garbage collection.
   * With `deleteBranch` and `removeWorktree`, the only writing operations.
   */
  fetchPrune(repoPath: string): Promise<GitResult>
  /**
   * Deletes one local branch, merged or not: every check but git's own is up to the caller. Git
   * refuses a branch that is checked out in any worktree. Rejects, without starting a process, a name
   * git could read as anything but that branch.
   */
  deleteBranch(repoPath: string, name: string): Promise<GitResult>
  /**
   * Removes one extra worktree, given by its absolute path: its folder, ignored files included, and
   * git's record of it. Without `force`, git refuses one with modified or untracked files; every other
   * check is up to the caller. Git refuses the main checkout and a locked worktree in any case.
   */
  removeWorktree(repoPath: string, worktreePath: string, force: boolean): Promise<GitResult>
}

/** What the readers of facts and graphs need: they cannot reach the writing operations. */
export type GitReader = Pick<Git, 'read'>

export interface CreateGitOptions {
  /** Environment the process inherits; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv
  /** Default timeout of `read`. */
  timeoutMs?: number
  /** Processes allowed to run at the same time. */
  maxConcurrent?: number
}

export class GitNotAllowedError extends Error {
  constructor(reason: string, args: readonly string[]) {
    super(`git ${args.join(' ')}: ${reason}`)
    this.name = 'GitNotAllowedError'
  }
}

/** Subcommands that are read-only only with one verb: the verb must be the second argument. */
export const ALLOWED_VERBS: Readonly<Record<string, string>> = {
  worktree: 'list',
  stash: 'list',
  reflog: 'show',
  remote: 'get-url'
}

// ---------------------------------------------------------------- option level allowlist

const HEX_ID = /^[0-9a-f]{4,64}$/i
/** `refs/` followed by name characters git accepts: no control, space, `~^:?*[\`; `..` and `@{` are checked apart. */
// eslint-disable-next-line no-control-regex
const REF_UNDER_REFS = /^refs\/[^\x00-\x20\x7f~^:?*[\\]+$/
const MAX_FORMAT_LENGTH = 2000

const isHexId = (value: string): boolean => HEX_ID.test(value)
const isRefUnderRefs = (value: string): boolean =>
  REF_UNDER_REFS.test(value) && !value.includes('..') && !value.includes('@{') && !value.endsWith('/') && !value.endsWith('.lock')

/** `HEAD` or a ref under `refs/`. */
const isHeadOrRef = (value: string): boolean => value === 'HEAD' || isRefUnderRefs(value)

/** Something a revision argument may name: `HEAD`, a hex object id or a ref under `refs/`. */
const isRevision = (value: string): boolean => value === 'HEAD' || isHexId(value) || isRefUnderRefs(value)

/** `^<hex>` or `<hex>..<hex>`, the exclusion and range forms of the callers. */
const isExclusionOrRange = (value: string): boolean => {
  if (value.startsWith('^')) return isHexId(value.slice(1))
  const parts = value.split('..')
  return parts.length === 2 && isHexId(parts[0] ?? '') && isHexId(parts[1] ?? '')
}

/**
 * A `--format=` value is a template, not a program, except for the placeholders that verify a
 * signature: `%G…` of `log` and `%(signature…)` of `for-each-ref` run `gpg.program`.
 */
export function isSafeFormat(format: string): boolean {
  if (format === '' || format.length > MAX_FORMAT_LENGTH) return false
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(format)) return false
  if (format.includes('%G') || format.includes('%(signature') || format.includes('%(gpg')) return false
  return true
}

interface Rule {
  /** Flags accepted as exact arguments. */
  flags: readonly string[]
  /** Valued options: tested against the whole argument. */
  patterns?: readonly RegExp[]
  /** Accepts `--format=<template>` with a safe template. */
  format?: boolean
  /** Accepts `--merged=`, `--no-merged=` and `--contains=` with a revision. */
  revisionOptions?: boolean
  /**
   * Accepts `--exclude=` with a ref under `refs/` (no wildcard, so it leaves out that ref only) and,
   * right after one or after `--single-worktree`, `--all`.
   */
  allButExcluded?: boolean
  /** Positional arguments the subcommand accepts. */
  positional?: (value: string) => boolean
  /** Accepts the literal `--` as the last argument. */
  separator?: boolean
}

const COUNT_OPTION = /^-\d+$/
const MAX_COUNT_OPTIONS: readonly RegExp[] = [/^-n\d+$/, /^--max-count=\d+$/]
const EXCLUDE_OPTION = '--exclude='
const REVISION_OPTION = /^--(merged|no-merged|contains)=(.+)$/s

/** What each subcommand accepts after its verb, derived from the callers in this folder. */
const RULES: Readonly<Record<string, Rule>> = {
  'symbolic-ref': { flags: ['--short', '-q', '--quiet'], positional: isHeadOrRef },
  'for-each-ref': { flags: [], format: true, revisionOptions: true, positional: isRefUnderRefs },
  worktree: { flags: ['--porcelain'] },
  status: {
    flags: ['--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none']
  },
  'rev-parse': { flags: ['--absolute-git-dir'] },
  'rev-list': {
    flags: ['--count', '--not', '--remotes', '--single-worktree'],
    allButExcluded: true,
    positional: (v) => isRevision(v) || isExclusionOrRange(v)
  },
  'merge-base': { flags: ['--is-ancestor'], positional: isRevision },
  reflog: { flags: ['--date=unix'], patterns: [COUNT_OPTION], format: true, positional: isHeadOrRef },
  stash: { flags: [], format: true },
  remote: { flags: [], positional: (v) => v === 'origin' },
  log: {
    flags: ['--topo-order', '--boundary', '-z', '--no-show-signature'],
    patterns: MAX_COUNT_OPTIONS,
    format: true,
    positional: (v) => isRevision(v) || isExclusionOrRange(v),
    separator: true
  }
}

/** Subcommands `read` accepts. Verb-restricted ones are in `ALLOWED_VERBS`. */
export const ALLOWED_SUBCOMMANDS: readonly string[] = Object.keys(RULES)

function isAllowedOption(rule: Rule, arg: string, previous: string | undefined): boolean {
  if (rule.flags.includes(arg)) return true
  if (rule.patterns?.some((pattern) => pattern.test(arg))) return true
  if (rule.format && arg.startsWith('--format=')) return isSafeFormat(arg.slice('--format='.length))
  if (rule.allButExcluded) {
    if (arg.startsWith(EXCLUDE_OPTION)) return isRefUnderRefs(arg.slice(EXCLUDE_OPTION.length))
    if (arg === '--all') return previous?.startsWith(EXCLUDE_OPTION) === true || previous === '--single-worktree'
  }
  if (rule.revisionOptions) {
    const match = REVISION_OPTION.exec(arg)
    if (match) return isRevision(match[2] ?? '')
  }
  return false
}

/** Throws `GitNotAllowedError` unless `args` (what follows `git`) is an allowed read-only call. */
export function assertReadAllowed(args: readonly string[]): void {
  const subcommand = args[0]
  if (subcommand === undefined) throw new GitNotAllowedError('no subcommand', args)
  const rule = Object.hasOwn(RULES, subcommand) ? RULES[subcommand] : undefined
  if (rule === undefined) {
    throw new GitNotAllowedError(`subcommand "${subcommand}" is not in the read-only allowlist`, args)
  }
  const verb = ALLOWED_VERBS[subcommand]
  if (verb !== undefined && args[1] !== verb) {
    throw new GitNotAllowedError(`"${subcommand}" is allowed only with the verb "${verb}"`, args)
  }
  if (args.some((a) => typeof a !== 'string' || a === '')) {
    throw new GitNotAllowedError('empty or non-text argument', args)
  }
  if (args.some((a) => a === '--output' || a.startsWith('--output='))) {
    throw new GitNotAllowedError('--output writes a file', args)
  }

  const rest = args.slice(verb === undefined ? 1 : 2)
  let positionals = 0
  rest.forEach((arg, index) => {
    if (arg === '--') {
      if (!rule.separator || index !== rest.length - 1) {
        throw new GitNotAllowedError('"--" is not accepted here', args)
      }
    } else if (arg.startsWith('-')) {
      if (!isAllowedOption(rule, arg, rest[index - 1])) {
        throw new GitNotAllowedError(`option "${arg.slice(0, 40)}" is not allowed`, args)
      }
    } else {
      positionals += 1
      if (rule.positional === undefined || !rule.positional(arg)) {
        throw new GitNotAllowedError(`argument "${arg.slice(0, 40)}" is not an allowed ref or object id`, args)
      }
    }
  })
  if (subcommand === 'symbolic-ref' && positionals !== 1) {
    throw new GitNotAllowedError('symbolic-ref accepts exactly one ref name', args)
  }
  if (subcommand === 'remote' && positionals !== 1) {
    throw new GitNotAllowedError('remote get-url accepts exactly one remote name', args)
  }
}

const DEFAULT_TIMEOUT_MS = 60_000
const FETCH_TIMEOUT_MS = 90_000
/** Stopped halfway, a removal leaves half a folder: `node_modules` on a slow disk must have the time to go. */
const REMOVE_TIMEOUT_MS = 15 * 60_000
const MAX_BUFFER = 256 * 1024 * 1024
const DEFAULT_MAX_CONCURRENT = 16

/**
 * Options put before the subcommand of every call, so that the configuration of the repository
 * being read cannot make git start a program: no file system monitor (a script, or a daemon with
 * `true`), no hooks, no pager, no external diff, no `ext::` transport, no signature verification.
 */
export const HARDENING_OPTIONS: readonly string[] = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.pager=cat',
  '-c',
  'diff.external=',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'log.showSignature=false'
]

/**
 * `fetch` of `origin` that writes remote-tracking refs only, whatever the repository configures.
 * Every flag exists on git 2.43 (`git fetch -h`).
 */
export const FETCH_PRUNE_ARGS: readonly string[] = [
  'fetch',
  '--prune',
  '--quiet',
  '--no-auto-gc',
  '--no-auto-maintenance',
  '--no-tags',
  '--no-write-fetch-head',
  '--no-recurse-submodules',
  // Only the refspec below: without this, `remote.*.fetch` of the repository still updates refs
  // opportunistically, local branches included.
  '--refmap=',
  // The default program, so that `remote.origin.uploadpack` cannot name another one.
  '--upload-pack=git-upload-pack',
  'origin',
  '+refs/heads/*:refs/remotes/origin/*'
]

/**
 * The environment of every git call: no prompt for credentials, no optional locks (a read does
 * not rewrite the index), untranslated and uncoloured output. `GIT_*` variables of the parent are
 * dropped, so that a shell exporting `GIT_DIR` or `GIT_CONFIG_*` cannot redirect the reads; only
 * `GIT_SSH_COMMAND` is kept when the parent sets one.
 */
export function gitEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const inherited: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(base)) {
    if (!name.toUpperCase().startsWith('GIT_')) inherited[name] = value
  }
  return {
    ...inherited,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_SSH_COMMAND: base['GIT_SSH_COMMAND'] ?? 'ssh -o BatchMode=yes',
    LC_ALL: 'C',
    NO_COLOR: '1'
  }
}

/** The one place that starts git. */
function spawnGit(
  binaryPath: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = execFile(
      binaryPath,
      [...args],
      { env, timeout: timeoutMs, maxBuffer: MAX_BUFFER, encoding: 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ code: 0, stdout, stderr })
          return
        }
        if (typeof error.code === 'number') {
          resolve({ code: error.code, stdout, stderr })
        } else if (error.killed) {
          resolve({ code: 124, stdout, stderr: 'timeout' })
        } else {
          resolve({ code: 127, stdout, stderr: error.message })
        }
      }
    )
    child.stdin?.end()
  })
}

function createLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  const release = (): void => {
    running -= 1
    waiting.shift()?.()
  }
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((go) => waiting.push(go))
    running += 1
    try {
      return await task()
    } finally {
      release()
    }
  }
}

export function createGit(binaryPath: string, options: CreateGitOptions = {}): Git {
  const env = gitEnvironment(options.env ?? process.env)
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const limit = createLimiter(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)

  return {
    read(repoPath, args, readOptions) {
      try {
        assertReadAllowed(args)
      } catch (error) {
        return Promise.reject(error)
      }
      const timeout = readOptions?.timeoutMs ?? defaultTimeout
      return limit(() => spawnGit(binaryPath, [...HARDENING_OPTIONS, '-C', repoPath, ...args], env, timeout))
    },
    fetchPrune(repoPath) {
      return limit(() =>
        spawnGit(binaryPath, [...HARDENING_OPTIONS, '-C', repoPath, ...FETCH_PRUNE_ARGS], env, FETCH_TIMEOUT_MS)
      )
    },
    deleteBranch(repoPath, name) {
      // `git branch` expands `@`, as in `@{-1}`, to another branch.
      const args = ['branch', '-D', '--', name]
      if (name === '@' || !isRefUnderRefs(`refs/heads/${name}`)) {
        return Promise.reject(new GitNotAllowedError('not the name of a branch', args))
      }
      return limit(() => spawnGit(binaryPath, [...HARDENING_OPTIONS, '-C', repoPath, ...args], env, defaultTimeout))
    },
    removeWorktree(repoPath, worktreePath, force) {
      const args = ['worktree', 'remove', ...(force ? ['--force'] : []), '--', worktreePath]
      // Git also takes the last part of a path for the worktree it ends.
      if (!isAbsolute(worktreePath) || worktreePath.includes('\0')) {
        return Promise.reject(new GitNotAllowedError('not an absolute path', args))
      }
      return limit(() => spawnGit(binaryPath, [...HARDENING_OPTIONS, '-C', repoPath, ...args], env, REMOVE_TIMEOUT_MS))
    }
  }
}
