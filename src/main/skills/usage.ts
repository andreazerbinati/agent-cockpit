import { basename } from 'node:path'
import type { Skill, SkillUsage } from '@shared/skills'

/** The prefix Claude Code gives to the skills synced from the developer's account. */
const ACCOUNT_PREFIX = 'anthropic-skills'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** The uses Claude Code records in `~/.claude.json`, by the name it starts the skill with. */
export function readUsage(config: unknown): Map<string, SkillUsage> {
  const result = new Map<string, SkillUsage>()
  if (!isObject(config) || !isObject(config.skillUsage)) return result
  for (const [name, entry] of Object.entries(config.skillUsage)) {
    if (!isObject(entry) || !isPositive(entry.usageCount) || !isPositive(entry.lastUsedAt)) continue
    result.set(name, { count: entry.usageCount, lastUsedAt: entry.lastUsedAt })
  }
  return result
}

/**
 * The recorded uses of a skill; null when there are none, and for the agents that are not Claude Code.
 * The record knows names, not folders: a personal and a project skill of the same name share it.
 */
export function usageOf(
  skill: Pick<Skill, 'agent' | 'scope' | 'name' | 'path' | 'plugin'>,
  usage: ReadonlyMap<string, SkillUsage>
): SkillUsage | null {
  if (skill.agent !== 'claude') return null
  const prefix = skill.scope === 'account' ? `${ACCOUNT_PREFIX}:` : skill.scope === 'plugin' ? `${skill.plugin ?? ''}:` : ''
  // Claude Code names a skill after its folder; a plugin that is one skill has only its front matter name.
  return usage.get(prefix + basename(skill.path)) ?? usage.get(prefix + skill.name) ?? null
}
