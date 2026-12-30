import { unlink } from 'node:fs/promises'
import { basename } from 'node:path'
import { deletableSkills, type DeletableSkill, type SkillDeletion, type SkillFolder } from '@shared/skill-deletion'
import type { Skill } from '@shared/skills'
import { trashCopy } from './files'
import type { SkillInstaller } from './installer'

export interface SkillDeleterDeps {
  /** Reads the skills from the disk, now. */
  readSkills(): Promise<readonly Skill[]>
  /** Moves a file or folder to the Trash. */
  trash(path: string): Promise<void>
  installer: SkillInstaller
}

export interface SkillDeleter {
  /** As `CockpitApi.deleteSkills`. */
  deleteSkills(targets: readonly SkillFolder[]): Promise<SkillDeletion[]>
}

/**
 * The installer deletes for good, and only it knows every agent the skill was linked for. So a copy
 * goes to the Trash first: when that fails, nothing has been deleted.
 */
async function deleteInstalled(folder: string, { trash, installer }: SkillDeleterDeps): Promise<string | null> {
  const name = basename(folder)
  const namesake = await installer.findNamesake(name, folder)
  if (namesake !== null) return `${namesake} has the same name and would be deleted with it`

  await trashCopy(folder, trash)
  return installer.remove(name)
}

async function deleteOne({ folder, skills, removal }: DeletableSkill, deps: SkillDeleterDeps): Promise<string | null> {
  if (removal === 'installed') return deleteInstalled(folder, deps)
  const own = skills.find((skill) => !skill.isLink)
  if (own !== undefined) await deps.trash(own.path)
  // `unlink` never removes a folder, even if one has taken the place of the link.
  for (const skill of skills) if (skill.isLink) await unlink(skill.path)
  return null
}

export function createSkillDeleter(deps: SkillDeleterDeps): SkillDeleter {
  async function deleteTarget(target: SkillFolder, found: DeletableSkill | undefined): Promise<string | null> {
    if (found === undefined) return 'it is no longer among the personal skills'
    if (found.skills.some(({ id }) => !target.ids.includes(id))) return 'another agent has started to use it since it was shown'
    try {
      return await deleteOne(found, deps)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  return {
    async deleteSkills(targets) {
      const deletable = deletableSkills(await deps.readSkills())
      // The developer's own first: one of them may be the namesake that keeps an installed skill.
      const isInstalled = ({ folder }: SkillFolder): boolean => deletable.get(folder)?.removal === 'installed'
      const ordered = [...targets.filter((target) => !isInstalled(target)), ...targets.filter(isInstalled)]
      const refusals = new Map<string, string | null>()
      // One by one: every installed skill is an entry of the same lock file.
      for (const target of ordered) {
        if (refusals.has(target.folder)) continue
        refusals.set(target.folder, await deleteTarget(target, deletable.get(target.folder)))
      }
      return targets.map(({ folder }) => ({ folder, refusal: refusals.get(folder) ?? null }))
    }
  }
}
