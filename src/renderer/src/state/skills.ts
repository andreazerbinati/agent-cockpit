// Pure functions over a skills read: labels, counts and filtering for the skill inspector.
import type { Millis } from '@shared/model'
import type { SkillUpdateState } from '@shared/skill-updates'
import {
  SKILL_AGENTS,
  type Skill,
  type SkillAgent,
  type SkillInvocation,
  type SkillsRead,
  type SkillWarning
} from '@shared/skills'

export type AgentFilter = SkillAgent | 'all'

/** `auto` keeps every skill the agent may start by itself; `manual` those only the developer starts. */
export type InvocationFilter = 'all' | 'auto' | 'manual'

/**
 * Where a skill comes from, as the Source column says it: the scope, with the personal skills
 * split into those the developer wrote or copied by hand (`personal`) and those the skills lock
 * file says were installed from a repository (`installed`).
 */
export type SkillSource = 'personal' | 'installed' | 'project' | 'account' | 'plugin' | 'built-in'

export const SKILL_SOURCES: readonly SkillSource[] = ['personal', 'installed', 'project', 'account', 'plugin', 'built-in']

export const SOURCE_LABEL: Record<SkillSource, string> = {
  personal: 'Personal',
  installed: 'Installed',
  project: 'Project',
  account: 'Claude account',
  plugin: 'Plugin',
  'built-in': 'Built-in'
}

export const SOURCE_HINT: Record<SkillSource, string> = {
  personal: "Skills in an agent's personal folder that you wrote or copied by hand",
  installed: 'Personal skills that the skills lock file says were installed from a repository',
  project: 'Skills in a folder of a project',
  account: 'Skills synced from your Claude account',
  plugin: 'Skills that are part of a Claude Code plugin',
  'built-in': 'Skills shipped and managed by the agent'
}

export type SourceFilter = SkillSource | 'all'

export interface SkillFilters {
  text: string
  agent: AgentFilter
  invocation: InvocationFilter
  source: SourceFilter
}

export const NO_SKILL_FILTERS: SkillFilters = { text: '', agent: 'all', invocation: 'all', source: 'all' }

export function sourceOf(skill: Skill): SkillSource {
  if (skill.scope !== 'personal') return skill.scope
  return skill.installedFrom === null ? 'personal' : 'installed'
}

export const INVOCATION_LABEL: Record<SkillInvocation, string> = {
  auto: 'Automatic',
  manual: 'Manual',
  'agent-only': 'Agent only'
}

export const INVOCATION_HINT: Record<SkillInvocation, string> = {
  auto: 'The agent may start it by itself when the description fits the task; you can also name it',
  manual: 'It starts only when you name it',
  'agent-only': 'Only the agent starts it; you cannot name it'
}

export const UPDATE_LABEL: Record<SkillUpdateState, string> = {
  available: 'Update available',
  current: 'Up to date',
  gone: 'No longer in its repository',
  unknown: 'Not checked'
}

export const UPDATE_HINT: Record<SkillUpdateState, string> = {
  available: 'The repository has another version of this skill',
  current: 'The installed version is the one of the repository',
  gone: 'The repository no longer has this skill: it cannot be updated',
  unknown: 'This skill could not be compared with its repository'
}

const DAY = 24 * 3_600_000

/** The brackets of the last use, nearest first; `days` is the longest time since then, included. */
const LAST_USE_BRACKETS = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: '1–3 months ago' },
  { days: Infinity, label: 'Over 3 months ago' }
] as const

export type LastUseBracket = (typeof LAST_USE_BRACKETS)[number]['label']

/** Glossary "Last use": the bracket that the time since the last use falls in. */
export function lastUseBracket(lastUsedAt: Millis, now: Millis): LastUseBracket {
  const days = (now - lastUsedAt) / DAY
  return LAST_USE_BRACKETS.find((bracket) => days <= bracket.days)?.label ?? 'Over 3 months ago'
}

const WARNING_TEXT: Record<SkillWarning['code'], { one: string; many: string }> = {
  'broken-link': { one: 'A link to a skill folder that is gone', many: 'links to skill folders that are gone' },
  'no-skill-file': { one: 'A folder with no SKILL.md', many: 'folders with no SKILL.md' },
  'unreadable-file': { one: 'SKILL.md could not be read', many: 'skills whose SKILL.md could not be read' },
  'no-description': { one: 'SKILL.md has no description', many: 'skills whose SKILL.md has no description' }
}

/** `A folder with no SKILL.md` for one, `22 folders with no SKILL.md` for more. */
export function warningText(code: SkillWarning['code'], count: number): string {
  return count === 1 ? WARNING_TEXT[code].one : `${count} ${WARNING_TEXT[code].many}`
}

/** The warnings of one kind about the entries of one skills folder. */
export interface WarningGroup {
  code: SkillWarning['code']
  agent: SkillAgent
  /** The skills folder that holds the entries. */
  dir: string
  /** Names of the skill folders or links the warnings are about, in the order of the read. */
  names: string[]
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '/' : path.slice(0, cut)
}

/**
 * One group per kind, agent and skills folder, so that a folder full of leftovers is one line.
 * A warning about a `SKILL.md` counts for the skill folder that holds the file.
 */
export function groupWarnings(warnings: readonly SkillWarning[]): WarningGroup[] {
  const groups = new Map<string, WarningGroup>()
  for (const warning of warnings) {
    const aboutFile = warning.code === 'unreadable-file' || warning.code === 'no-description'
    const entry = aboutFile ? parentOf(warning.path) : warning.path
    const dir = parentOf(entry)
    const key = `${warning.code}\n${warning.agent}\n${dir}`
    const group = groups.get(key) ?? { code: warning.code, agent: warning.agent, dir, names: [] }
    group.names.push(entry.slice(dir.length + 1))
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** `mattpocock/skills` stays; a clone URL loses its host and its `.git`. */
export function shortRepository(source: string): string {
  return source
    .replace(/^[a-z+]+:\/\/[^/]+\//i, '')
    .replace(/^[^@/\s]+@[^:/\s]+:/, '')
    .replace(/\.git$/, '')
}

/** Where the skill comes from, in a few words. */
export function sourceLabel(skill: Skill): string {
  const source = sourceOf(skill)
  switch (source) {
    case 'installed':
      return `Installed from ${shortRepository(skill.installedFrom ?? '')}`
    case 'project':
      return `Project ${skill.project ?? ''}`.trim()
    case 'plugin':
      return `Plugin ${skill.plugin ?? ''}`.trim()
    default:
      return SOURCE_LABEL[source]
  }
}

/** True when the agent may start the skill by itself. */
export function startsByItself(skill: Skill): boolean {
  return skill.invocation !== 'manual'
}

export interface SkillGroup {
  agent: SkillAgent
  /** The skills of the agent that pass the filters, in the order of the read. */
  skills: Skill[]
  /** How many skills the agent has before the text, invocation and source filters. */
  total: number
}

export interface SkillsView {
  /** One group per agent that has a skill passing the filters. */
  groups: SkillGroup[]
  /** Skills per agent, and in all, before any filter. */
  counts: Record<AgentFilter, number>
  /** Skills per source, over every agent and before any filter. */
  sources: Record<SkillSource, number>
  /** Of all the skills, those the agent may start by itself. */
  automatic: number
  /** Skills that pass every filter. */
  shown: number
  /** True when the text, the invocation or the source filter is set. */
  filtered: boolean
}

function matchesText(skill: Skill, words: string[]): boolean {
  if (words.length === 0) return true
  const haystack = [skill.name, skill.description ?? '', sourceLabel(skill), skill.path].join('\n').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

export function buildSkillsView(read: SkillsRead, filters: SkillFilters): SkillsView {
  const words = filters.text.toLowerCase().split(/\s+/).filter(Boolean)
  const filtered = words.length > 0 || filters.invocation !== 'all' || filters.source !== 'all'
  const counts: Record<AgentFilter, number> = { all: read.skills.length, claude: 0, cursor: 0, codex: 0 }
  const sources: Record<SkillSource, number> = { personal: 0, installed: 0, project: 0, account: 0, plugin: 0, 'built-in': 0 }
  for (const skill of read.skills) {
    counts[skill.agent] += 1
    sources[sourceOf(skill)] += 1
  }

  const groups: SkillGroup[] = []
  let shown = 0
  for (const agent of SKILL_AGENTS) {
    if (filters.agent !== 'all' && filters.agent !== agent) continue
    const skills = read.skills.filter(
      (skill) =>
        skill.agent === agent &&
        (filters.invocation === 'all' || (filters.invocation === 'auto') === startsByItself(skill)) &&
        (filters.source === 'all' || filters.source === sourceOf(skill)) &&
        matchesText(skill, words)
    )
    shown += skills.length
    if (skills.length > 0) groups.push({ agent, skills, total: counts[agent] })
  }

  return { groups, counts, sources, automatic: read.skills.filter(startsByItself).length, shown, filtered }
}
