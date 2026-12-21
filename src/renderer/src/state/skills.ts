// Pure functions over a skills read: labels, counts and filtering for the skill inspector.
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

export interface SkillFilters {
  text: string
  agent: AgentFilter
  invocation: InvocationFilter
}

export const NO_SKILL_FILTERS: SkillFilters = { text: '', agent: 'all', invocation: 'all' }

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

export const WARNING_TEXT: Record<SkillWarning['code'], string> = {
  'broken-link': 'A link to a skill folder that is gone',
  'no-skill-file': 'A folder with no SKILL.md',
  'unreadable-file': 'SKILL.md could not be read',
  'no-description': 'SKILL.md has no description'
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
  switch (skill.scope) {
    case 'personal':
      return skill.installedFrom === null ? 'Personal' : `Installed from ${shortRepository(skill.installedFrom)}`
    case 'project':
      return `Project ${skill.project ?? ''}`.trim()
    case 'account':
      return 'Claude account'
    case 'plugin':
      return `Plugin ${skill.plugin ?? ''}`.trim()
    case 'built-in':
      return 'Built-in'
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
  /** How many skills the agent has before the text and invocation filters. */
  total: number
}

export interface SkillsView {
  /** One group per agent that has a skill passing the filters. */
  groups: SkillGroup[]
  /** Skills per agent, and in all, before any filter. */
  counts: Record<AgentFilter, number>
  /** Of all the skills, those the agent may start by itself. */
  automatic: number
  /** Skills that pass every filter. */
  shown: number
  /** True when the text or the invocation filter is set. */
  filtered: boolean
}

function matchesText(skill: Skill, words: string[]): boolean {
  if (words.length === 0) return true
  const haystack = [skill.name, skill.description ?? '', sourceLabel(skill), skill.path].join('\n').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

export function buildSkillsView(read: SkillsRead, filters: SkillFilters): SkillsView {
  const words = filters.text.toLowerCase().split(/\s+/).filter(Boolean)
  const filtered = words.length > 0 || filters.invocation !== 'all'
  const counts: Record<AgentFilter, number> = { all: read.skills.length, claude: 0, cursor: 0, codex: 0 }
  for (const skill of read.skills) counts[skill.agent] += 1

  const groups: SkillGroup[] = []
  let shown = 0
  for (const agent of SKILL_AGENTS) {
    if (filters.agent !== 'all' && filters.agent !== agent) continue
    const skills = read.skills.filter(
      (skill) =>
        skill.agent === agent &&
        (filters.invocation === 'all' || (filters.invocation === 'auto') === startsByItself(skill)) &&
        matchesText(skill, words)
    )
    shown += skills.length
    if (skills.length > 0) groups.push({ agent, skills, total: counts[agent] })
  }

  return { groups, counts, automatic: read.skills.filter(startsByItself).length, shown, filtered }
}
