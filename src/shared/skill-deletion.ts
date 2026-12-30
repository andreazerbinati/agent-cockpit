// Deleting personal skills from the skill inspector: the types and the rule the main process and the
// renderer share. Pure.
import type { Skill } from './skills'

/** Folders one call may name. */
export const MAX_SKILL_DELETIONS = 1000

/**
 * What one deletion removes: every personal skill that is the same folder on disk, so that no agent
 * is left with a link to a folder that is gone.
 */
export interface DeletableSkill {
  /** Real path of the folder; it identifies the deletion. */
  folder: string
  /** At least one, in the order of the read. */
  skills: Skill[]
  /**
   * - `installed`: the folder is in the skills lock file: it goes for every agent, with its entry.
   * - `folder`: the developer's own folder, with the links to it.
   * - `links`: only the links; the folder they lead to is not in a personal skills folder and stays.
   */
  removal: 'installed' | 'folder' | 'links'
}

/** A deletion as the developer confirmed it. */
export interface SkillFolder {
  folder: string
  /** Ids of the skills that were shown to go with it. */
  ids: string[]
}

/** What became of one folder the developer asked to delete. */
export interface SkillDeletion {
  folder: string
  /** Why the skill is still there, in a sentence the interface can show; null when it was deleted. */
  refusal: string | null
}

/**
 * Only personal skills: a project's belong to its repository, and the others are managed by the
 * Claude account, a plugin or the agent.
 */
export function canDeleteSkill(skill: Pick<Skill, 'scope'>): boolean {
  return skill.scope === 'personal'
}

function removalOf(skills: readonly Skill[]): DeletableSkill['removal'] {
  if (skills.some((skill) => skill.installedFrom !== null)) return 'installed'
  return skills.every((skill) => skill.isLink) ? 'links' : 'folder'
}

/** The deletions that `skills` allow, by folder. */
export function deletableSkills(skills: readonly Skill[]): Map<string, DeletableSkill> {
  const byFolder = new Map<string, Skill[]>()
  for (const skill of skills) {
    if (canDeleteSkill(skill)) byFolder.set(skill.folder, [...(byFolder.get(skill.folder) ?? []), skill])
  }
  return new Map([...byFolder].map(([folder, same]) => [folder, { folder, skills: same, removal: removalOf(same) }]))
}
