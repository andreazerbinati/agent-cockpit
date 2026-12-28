import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Project } from '@shared/model'

/** 2: every branch has `longLivedIn` and `longLivedMerges`. 3: every branch has `reference`. */
const SNAPSHOT_VERSION = 3
/** Readable by the owner only: the file holds paths, branch names and remotes. */
const FILE_MODE = 0o600

/** The projects of the previous run. Sessions are not saved: their titles are conversation text. */
export interface SnapshotStore {
  /** Null when the file is absent, corrupt or has an unknown version. */
  load(): Promise<Project[] | null>
  save(projects: Project[]): Promise<void>
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProject(value: unknown): value is Project {
  if (!isObject(value)) return false
  return (
    typeof value['id'] === 'string' &&
    typeof value['path'] === 'string' &&
    typeof value['name'] === 'string' &&
    isObject(value['mainCheckout']) &&
    Array.isArray(value['worktrees']) &&
    Array.isArray(value['branches']) &&
    Array.isArray(value['stashes']) &&
    Array.isArray(value['notes']) &&
    Array.isArray(value['longLivedBranches']) &&
    isObject(value['local']) &&
    isObject(value['network'])
  )
}

/** One JSON file, written atomically (temporary file, then rename). */
export function createSnapshotStore(file: string): SnapshotStore {
  return {
    async load() {
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(text)
        if (!isObject(parsed) || parsed['version'] !== SNAPSHOT_VERSION) return null
        const projects = parsed['projects']
        if (!Array.isArray(projects) || !projects.every(isProject)) return null
        return projects
      } catch {
        return null
      }
    },

    async save(projects) {
      await mkdir(dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      try {
        await writeFile(temp, JSON.stringify({ version: SNAPSHOT_VERSION, projects }), { encoding: 'utf8', mode: FILE_MODE })
        await rename(temp, file)
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
    }
  }
}
