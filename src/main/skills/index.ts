import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { Millis } from '@shared/model'
import {
  SKILL_AGENTS,
  SKILL_SCOPES,
  type Skill,
  type SkillAgent,
  type SkillInvocation,
  type SkillScope,
  type SkillUsage,
  type SkillsRead,
  type SkillWarning
} from '@shared/skills'
import { allowsImplicitInvocation, isFalse, isTrue, readFrontMatter } from './front-matter'
import { readUsage, usageOf } from './usage'

/** A project of the perimeter whose skill folders are read. */
export interface SkillProject {
  id: string
  name: string
  /** Absolute path of the main checkout. */
  path: string
}

export interface SkillReaderOptions {
  home?: string
  now?: () => Millis
}

export interface SkillReader {
  /** Reads every skill folder of the three agents, and those of the given projects. */
  read(projects: readonly SkillProject[]): Promise<SkillsRead>
}

const SKILL_FILE = 'SKILL.md'

/** A folder whose subfolders are skills. */
interface Root {
  agent: SkillAgent
  scope: SkillScope
  dir: string
  project?: SkillProject
  plugin?: string
  /** A subfolder with no `SKILL.md` is reported: true where only skills are expected. */
  strict: boolean
}

interface Context {
  skills: Skill[]
  warnings: SkillWarning[]
  /** Real path of the shared store `~/.agents/skills`, and the source of each of its folders. */
  storeDir: string
  installedFrom: Map<string, string>
  /** Recorded uses, by the name Claude Code starts the skill with. */
  usage: Map<string, SkillUsage>
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** Names of the visible entries of a folder; empty when it does not exist. */
async function list(dir: string): Promise<string[]> {
  try {
    const names = await readdir(dir)
    return names.filter((name) => !name.startsWith('.')).sort()
  } catch {
    return []
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** True for a folder, false for anything else, null for a symbolic link whose target is gone. */
async function isFolder(path: string): Promise<boolean | null> {
  try {
    return (await stat(path)).isDirectory()
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : false
  }
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Folder name in `~/.agents/skills` to the repository the lock file says it was installed from. */
async function readLock(path: string): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const raw = await readJson(path)
  const skills = isObject(raw) && isObject(raw.skills) ? raw.skills : {}
  for (const [name, entry] of Object.entries(skills)) {
    const source = isObject(entry) ? str(entry.source) : null
    if (source !== null) result.set(name, source)
  }
  return result
}

async function invocationOf(
  agent: SkillAgent,
  folder: string,
  frontMatter: Map<string, string> | null
): Promise<SkillInvocation> {
  if (agent === 'codex') {
    // Codex keeps the policy beside the skill, not in the front matter.
    try {
      const yaml = await readFile(join(folder, 'agents', 'openai.yaml'), 'utf8')
      return allowsImplicitInvocation(yaml) ? 'auto' : 'manual'
    } catch {
      return 'auto'
    }
  }
  if (isTrue(frontMatter?.get('disable-model-invocation'))) return 'manual'
  if (agent === 'claude' && isFalse(frontMatter?.get('user-invocable'))) return 'agent-only'
  return 'auto'
}

async function readSkillFolder(root: Root, folder: string, context: Context): Promise<void> {
  const file = join(folder, SKILL_FILE)
  let text: string
  let updatedAt: Millis
  try {
    updatedAt = (await stat(file)).mtimeMs
    text = await readFile(file, 'utf8')
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    if (!missing) context.warnings.push({ code: 'unreadable-file', agent: root.agent, path: file })
    else if (root.strict) context.warnings.push({ code: 'no-skill-file', agent: root.agent, path: folder })
    return
  }

  const frontMatter = readFrontMatter(text)
  const description = frontMatter?.get('description') || null
  if (description === null) context.warnings.push({ code: 'no-description', agent: root.agent, path: file })

  let isLink: boolean
  let real: string
  try {
    isLink = (await lstat(folder)).isSymbolicLink()
    real = await realpath(folder)
  } catch {
    // Removed since it was read.
    return
  }
  const installedFrom = dirname(real) === context.storeDir ? (context.installedFrom.get(basename(real)) ?? null) : null

  const identity = {
    agent: root.agent,
    scope: root.scope,
    name: frontMatter?.get('name') || basename(folder),
    path: folder,
    plugin: root.plugin ?? null
  }
  context.skills.push({
    ...identity,
    id: `${root.agent}:${folder}`,
    isLink,
    folder: real,
    description,
    invocation: await invocationOf(root.agent, folder, frontMatter),
    project: root.project?.name ?? null,
    projectId: root.project?.id ?? null,
    installedFrom,
    updatedAt,
    usage: usageOf(identity, context.usage)
  })
}

async function readRoot(root: Root, context: Context): Promise<void> {
  const names = await list(root.dir)
  await Promise.all(
    names.map(async (name) => {
      const folder = join(root.dir, name)
      const kind = await isFolder(folder)
      if (kind === null) context.warnings.push({ code: 'broken-link', agent: root.agent, path: folder })
      else if (kind) await readSkillFolder(root, folder, context)
    })
  )
}

/** The non-hidden subfolders of a folder, as absolute paths. */
async function subfolders(dir: string): Promise<string[]> {
  const result: string[] = []
  for (const name of await list(dir)) {
    const path = join(dir, name)
    if ((await isFolder(path)) === true) result.push(path)
  }
  return result
}

/**
 * The skills of one Claude Code plugin: the default `skills/` folder, plus the folders the manifest
 * lists under `skills`, each either a folder of skill folders or one skill folder. A plugin with
 * neither and a `SKILL.md` at its root is one skill.
 */
async function readPlugin(pluginDir: string, context: Context): Promise<void> {
  const manifest = await readJson(join(pluginDir, '.claude-plugin', 'plugin.json'))
  if (!isObject(manifest)) return
  const plugin = str(manifest.name) ?? basename(pluginDir)
  const base = { agent: 'claude', scope: 'plugin', plugin, strict: false } as const

  const declared = (Array.isArray(manifest.skills) ? manifest.skills : [manifest.skills])
    .map(str)
    .filter((entry): entry is string => entry !== null)
    .map((entry) => resolve(pluginDir, entry))
    // A path that leaves the plugin is not followed.
    .filter((dir) => dir === pluginDir || dir.startsWith(pluginDir + sep))

  const defaultDir = join(pluginDir, 'skills')
  if (declared.length === 0 && (await isFolder(defaultDir)) !== true) {
    if (await isFile(join(pluginDir, SKILL_FILE))) {
      await readSkillFolder({ ...base, dir: dirname(pluginDir) }, pluginDir, context)
    }
    return
  }

  const folders = new Set<string>()
  for (const dir of new Set([defaultDir, ...declared])) {
    if (await isFile(join(dir, SKILL_FILE))) folders.add(dir)
    else for (const folder of await subfolders(dir)) folders.add(folder)
  }
  await Promise.all([...folders].map((folder) => readSkillFolder({ ...base, dir: dirname(folder) }, folder, context)))
}

export function createSkillReader(options: SkillReaderOptions = {}): SkillReader {
  const home = options.home ?? homedir()
  const now = options.now ?? Date.now
  const store = join(home, '.agents', 'skills')

  async function read(projects: readonly SkillProject[]): Promise<SkillsRead> {
    const context: Context = {
      skills: [],
      warnings: [],
      storeDir: await realpath(store).catch(() => store),
      installedFrom: await readLock(join(home, '.agents', '.skill-lock.json')),
      usage: readUsage(await readJson(join(home, '.claude.json')))
    }

    const claudeSkills = join(home, '.claude', 'skills')
    const roots: Root[] = [
      { agent: 'claude', scope: 'personal', dir: claudeSkills, strict: true },
      { agent: 'cursor', scope: 'personal', dir: join(home, '.cursor', 'skills'), strict: true },
      { agent: 'cursor', scope: 'built-in', dir: join(home, '.cursor', 'skills-cursor'), strict: false },
      { agent: 'codex', scope: 'personal', dir: join(home, '.codex', 'skills'), strict: true },
      { agent: 'codex', scope: 'personal', dir: store, strict: true },
      { agent: 'codex', scope: 'built-in', dir: join(home, '.codex', 'skills', '.system'), strict: false }
    ]
    // Skills synced from the Claude account: one folder per account and organization.
    for (const bucket of await subfolders(join(claudeSkills, 'synced'))) {
      roots.push({ agent: 'claude', scope: 'account', dir: bucket, strict: false })
    }
    for (const project of projects) {
      roots.push(
        { agent: 'claude', scope: 'project', dir: join(project.path, '.claude', 'skills'), project, strict: true },
        { agent: 'cursor', scope: 'project', dir: join(project.path, '.cursor', 'skills'), project, strict: true },
        { agent: 'codex', scope: 'project', dir: join(project.path, '.agents', 'skills'), project, strict: true }
      )
    }

    const plugins: string[] = []
    for (const bucket of await subfolders(join(home, '.claude', 'plugins', 'synced'))) {
      plugins.push(...(await subfolders(bucket)))
    }

    await Promise.all([
      ...roots.map((root) => readRoot(root, context)),
      ...plugins.map((dir) => readPlugin(dir, context))
    ])

    // `synced` in the personal folder holds the account's skills, read above: it is not a skill.
    const syncedDir = join(claudeSkills, 'synced')
    const warnings = context.warnings
      .filter((warning) => warning.path !== syncedDir)
      .sort((a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code))

    const skills = context.skills.sort(
      (a, b) =>
        SKILL_AGENTS.indexOf(a.agent) - SKILL_AGENTS.indexOf(b.agent) ||
        SKILL_SCOPES.indexOf(a.scope) - SKILL_SCOPES.indexOf(b.scope) ||
        a.name.localeCompare(b.name) ||
        a.path.localeCompare(b.path)
    )
    return { skills, readAt: now(), warnings }
  }

  return { read }
}
