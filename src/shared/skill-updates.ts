// Whether the installed skills are behind the repositories they came from, and updating them. Pure.
import type { Millis } from './model'
import type { Skill } from './skills'

/**
 * - `available`: the repository has another version of the skill.
 * - `current`: the installed version is the one of the repository.
 * - `gone`: the repository no longer has the skill.
 * - `unknown`: it could not be compared; the reason says why.
 */
export type SkillUpdateState = 'available' | 'current' | 'gone' | 'unknown'

export interface SkillUpdate {
  /** Real path of the skill folder, as `Skill.folder`. */
  folder: string
  state: SkillUpdateState
  /** Why the state is `unknown`, when it is known; null otherwise. */
  reason: string | null
  /**
   * True when the files are not those that were installed, or when that cannot be told: an update
   * would overwrite the changes.
   */
  changedLocally: boolean
  /** When this was true; a skill whose files changed later has no known state. */
  asOf: Millis
}

/** Skills one call may name. */
export const MAX_SKILL_UPDATES = 1000

/** An update as the developer confirmed it. */
export interface SkillToUpdate {
  folder: string
  /** True when the developer was told that the changes of their own would be overwritten. */
  overwrite: boolean
}

/** What became of one skill the developer asked to update. */
export interface SkillUpdateOutcome {
  folder: string
  /** Why the skill was not updated, in a sentence the interface can show; null when it was. */
  refusal: string | null
  /** True when a copy of the folder as it was before is in the Trash. */
  copyInTrash: boolean
}

export interface SkillUpdatesRead {
  /** One per skill of the skills lock file. */
  updates: SkillUpdate[]
  checkedAt: Millis
}

/** The updates that still hold for `skills`, by folder: a skill changed since is left out. */
export function updatesInForce(
  skills: readonly Pick<Skill, 'folder' | 'installedFrom' | 'updatedAt'>[],
  { updates }: Pick<SkillUpdatesRead, 'updates'>
): Map<string, SkillUpdate> {
  const byFolder = new Map(updates.map((update) => [update.folder, update]))
  const result = new Map<string, SkillUpdate>()
  for (const { folder, installedFrom, updatedAt } of skills) {
    const update = byFolder.get(folder)
    if (update !== undefined && installedFrom !== null && updatedAt <= update.asOf) result.set(folder, update)
  }
  return result
}
