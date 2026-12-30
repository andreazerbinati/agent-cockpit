import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { Millis } from '@shared/model'
import type { SkillToUpdate, SkillUpdate, SkillUpdateOutcome, SkillUpdatesRead } from '@shared/skill-updates'
import type { Skill } from '@shared/skills'
import { sanitizeMessage } from '../scan/network/glab'
import { isAsInstalled, readFiles, trashCopy } from './files'
import { cloneLatest, runCheck, runUpdate, skillsEnvironment, type SkillsOutput } from './runner'

export interface SkillUpdateCheckerOptions {
  /** The git the cockpit uses; the package looks for it on the `PATH`. */
  gitPath: string | null
  home?: string
  now?: () => Millis
  env?: NodeJS.ProcessEnv
  /** Runs the check of the `skills` package; replaced in tests. */
  run?: (env: NodeJS.ProcessEnv) => Promise<SkillsOutput>
}

export interface SkillUpdateChecker {
  /** As `CockpitApi.checkSkillUpdates`. */
  check(): Promise<SkillUpdatesRead>
}

/** The reason the package gives when the repository no longer has a skill. */
const GONE = 'Deleted upstream'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? sanitizeMessage(value) : null
}

function parseEntries({ stdout, stderr, timedOut }: SkillsOutput): Record<string, unknown>[] {
  if (timedOut) throw new Error('the repositories took too long to answer')
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    parsed = null
  }
  if (!Array.isArray(parsed)) throw new Error(text(stderr) ?? 'the skills package gave no result')
  const entries = parsed.filter(isObject)
  // An entry with no name is about the whole check.
  const failure = entries.find((entry) => typeof entry.name !== 'string')
  if (failure !== undefined) throw new Error(text(failure.error) ?? 'the skills package failed')
  return entries
}

function stateOf(entry: Record<string, unknown>): Pick<SkillUpdate, 'state' | 'reason'> {
  if (entry.status === 'outdated') return { state: 'available', reason: null }
  if (entry.status === 'up_to_date') return { state: 'current', reason: null }
  if (entry.status === 'skipped' && entry.reason === GONE) return { state: 'gone', reason: null }
  return { state: 'unknown', reason: text(entry.error) ?? text(entry.reason) }
}

/** What the lock file says of one skill. */
interface LockedSkill {
  /** Hash of the installed files; empty when there is none. */
  hash: string
  /** Null for a skill that did not come from a git repository outside GitHub. */
  git: GitSource | null
}

interface GitSource {
  url: string
  ref: string | null
  /** Folder of the skill in the repository. */
  dir: string
}

async function readLock(home: string): Promise<Map<string, LockedSkill>> {
  const result = new Map<string, LockedSkill>()
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(join(home, '.agents', '.skill-lock.json'), 'utf8'))
  } catch {
    return result
  }
  for (const [name, entry] of Object.entries(isObject(raw) && isObject(raw.skills) ? raw.skills : {})) {
    if (!isObject(entry)) continue
    const { skillFolderHash, sourceType, sourceUrl, skillPath, ref } = entry
    result.set(name, {
      hash: typeof skillFolderHash === 'string' ? skillFolderHash : '',
      git:
        sourceType === 'git' && typeof sourceUrl === 'string' && typeof skillPath === 'string'
          ? { url: sourceUrl, ref: typeof ref === 'string' ? ref : null, dir: dirname(skillPath) }
          : null
    })
  }
  return result
}

async function haveSameFiles(a: string, b: string): Promise<boolean> {
  try {
    const [left, right] = await Promise.all([readFiles(a), readFiles(b)])
    return left.size === right.size && [...left].every(([path, content]) => right.get(path)?.equals(content) === true)
  } catch {
    return false
  }
}

/**
 * The skills of `candidates` whose installed files are those of their repository. For a repository
 * outside GitHub the package compares a hash of the files that its versions compute in different ways,
 * so a skill installed by an earlier one always looks outdated.
 */
async function findIdentical(
  candidates: ReadonlyMap<string, GitSource>,
  store: string,
  gitPath: string,
  env: NodeJS.ProcessEnv
): Promise<Set<string>> {
  const identical = new Set<string>()
  const repositories = new Map<string, [string, GitSource][]>()
  for (const [name, source] of candidates) {
    const key = JSON.stringify([source.url, source.ref])
    repositories.set(key, [...(repositories.get(key) ?? []), [name, source]])
  }
  await Promise.all(
    [...repositories.values()].map(async (skills) => {
      const [first] = skills
      if (first === undefined) return
      const root = await mkdtemp(join(tmpdir(), 'cockpit-skill-source-'))
      try {
        if (!(await cloneLatest(gitPath, first[1], root, env))) return
        for (const [name, { dir }] of skills) {
          const upstream = resolve(root, dir)
          const inside = upstream === root || upstream.startsWith(root + sep)
          if (inside && (await haveSameFiles(upstream, join(store, name)))) identical.add(name)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })
  )
  return identical
}

export function createSkillUpdateChecker(options: SkillUpdateCheckerOptions): SkillUpdateChecker {
  const { gitPath, home = homedir(), now = Date.now, env = process.env, run = runCheck } = options
  return {
    async check() {
      const store = join(home, '.agents', 'skills')
      // Before the check: a skill changed while it runs counts as changed since.
      const checkedAt = now()
      const checkEnv = skillsEnvironment(env, gitPath)
      const entries = parseEntries(await run(checkEnv))
      const realStore = await realpath(store).catch(() => store)
      const lock = await readLock(home)
      const candidates = new Map<string, GitSource>()
      for (const { name, status } of entries) {
        const source = lock.get(String(name))?.git ?? null
        if (status === 'outdated' && source !== null) candidates.set(String(name), source)
      }
      const identical =
        gitPath === null ? new Set<string>() : await findIdentical(candidates, realStore, gitPath, checkEnv)
      const updates = await Promise.all(
        entries.map(async (entry): Promise<SkillUpdate> => {
          const name = String(entry.name)
          const folder = join(realStore, name)
          return {
            folder,
            ...stateOf(entry),
            ...(identical.has(name) ? { state: 'current' as const } : {}),
            changedLocally: !(await isAsInstalled(folder, lock.get(name)?.hash ?? '')),
            asOf: checkedAt
          }
        })
      )
      return { updates, checkedAt }
    }
  }
}

export interface SkillUpdaterOptions {
  gitPath: string | null
  /** Reads the skills from the disk, now. */
  readSkills(): Promise<readonly Skill[]>
  /** Moves a file or folder to the Trash. */
  trash(path: string): Promise<void>
  home?: string
  env?: NodeJS.ProcessEnv
  /** Runs the update of the `skills` package; replaced in tests. */
  run?: (names: readonly string[], env: NodeJS.ProcessEnv) => Promise<SkillsOutput>
}

export interface SkillUpdater {
  /** As `CockpitApi.updateSkills`. */
  updateSkills(targets: readonly SkillToUpdate[]): Promise<SkillUpdateOutcome[]>
}

function refusalOf(entry: Record<string, unknown> | undefined): string | null {
  if (entry?.status === 'updated' || entry?.status === 'up_to_date') return null
  if (entry?.reason === GONE) return 'its repository no longer has it'
  return text(entry?.error) ?? text(entry?.reason) ?? 'the update gave no result'
}

export function createSkillUpdater(options: SkillUpdaterOptions): SkillUpdater {
  const { gitPath, readSkills, trash, home = homedir(), env = process.env, run = runUpdate } = options

  /** Why the skill cannot be updated, or whether a copy of it had to go to the Trash. */
  async function prepare(target: SkillToUpdate, hash: string): Promise<{ refusal: string } | { copyInTrash: boolean }> {
    if (await isAsInstalled(target.folder, hash)) return { copyInTrash: false }
    if (!target.overwrite) return { refusal: 'its files have changed since the check' }
    try {
      await trashCopy(target.folder, trash)
      return { copyInTrash: true }
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : String(error) }
    }
  }

  return {
    async updateSkills(targets) {
      const installed = new Set((await readSkills()).flatMap((s) => (s.installedFrom === null ? [] : [s.folder])))
      const lock = await readLock(home)
      const outcomes = new Map<string, SkillUpdateOutcome>()
      const names = new Map<string, string>()
      for (const target of targets) {
        const { folder } = target
        if (outcomes.has(folder)) continue
        const name = basename(folder)
        const prepared = installed.has(folder)
          ? await prepare(target, lock.get(name)?.hash ?? '')
          : { refusal: 'it is no longer an installed skill' }
        outcomes.set(folder, { folder, refusal: null, copyInTrash: false, ...prepared })
        if (!('refusal' in prepared)) names.set(folder, name)
      }
      if (names.size > 0) {
        // All at once: the package reads each repository once, and writes the lock file by itself.
        const entries = parseEntries(await run([...names.values()], skillsEnvironment(env, gitPath)))
        for (const [folder, name] of names) {
          const refusal = refusalOf(entries.find((entry) => entry.name === name))
          outcomes.set(folder, { folder, copyInTrash: false, ...outcomes.get(folder), refusal })
        }
      }
      return targets.flatMap(({ folder }) => outcomes.get(folder) ?? [])
    }
  }
}
