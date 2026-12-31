import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'

/** What the deletion needs from the `skills` package, which installed the skills of the lock file. */
export interface SkillInstaller {
  /**
   * Removes an installed skill from the shared store, from every agent and from the lock file, for
   * good. Null when it was removed, otherwise why it was not.
   */
  remove(name: string): Promise<string | null>
  /**
   * The first folder or link that `remove` would delete because of its name alone, though it is not
   * the installed skill in `folder`; null when there is none.
   */
  findNamesake(name: string, folder: string): Promise<string | null>
}

/** Loaded on the first deletion: the package finds the home folder and the agents when it is loaded. */
const load = (): Promise<typeof import('skills')> => import('skills')

/** True when there is something at `path` other than `folder`, a link to it or a link that leads nowhere. */
async function isSomethingElse(path: string, folder: string): Promise<boolean> {
  try {
    await lstat(path)
  } catch {
    return false
  }
  try {
    return (await realpath(path)) !== folder
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

export function createSkillInstaller(): SkillInstaller {
  return {
    async remove(name) {
      const { removeSkills } = await load()
      const { removed, failed } = await removeSkills([name], { scope: 'global', telemetry: false })
      if (removed.includes(name)) return null
      return failed[0]?.message ?? 'the skills lock file does not have it'
    },

    async findNamesake(name, folder) {
      const { getSupportedAgents } = await load()
      const dirs = new Set(getSupportedAgents().flatMap(({ globalSkillsDir }) => globalSkillsDir ?? []))
      for (const dir of dirs) {
        const path = join(dir, name)
        if (await isSomethingElse(path, folder)) return path
      }
      return null
    }
  }
}
