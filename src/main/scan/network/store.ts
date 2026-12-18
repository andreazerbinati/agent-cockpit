import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { MergeRequestData } from '@shared/model'

const STORE_VERSION = 1
/** Readable by the owner only. */
const FILE_MODE = 0o600

export interface MergeRequestStore {
  load(projectPath: string): Promise<MergeRequestData | null>
  save(projectPath: string, data: MergeRequestData): Promise<void>
}

function isData(value: unknown): value is MergeRequestData {
  if (typeof value !== 'object' || value === null) return false
  const d = value as Record<string, unknown>
  return (
    typeof d.readAt === 'number' && typeof d.partial === 'boolean' && Array.isArray(d.mergeRequests)
  )
}

export function createMergeRequestStore(directory: string): MergeRequestStore {
  const fileOf = (projectPath: string): string =>
    join(directory, `${createHash('sha256').update(projectPath).digest('hex')}.json`)

  return {
    async load(projectPath) {
      let text: string
      try {
        text = await readFile(fileOf(projectPath), 'utf8')
      } catch {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(text)
        if (typeof parsed !== 'object' || parsed === null) return null
        const file = parsed as Record<string, unknown>
        if (file.version !== STORE_VERSION || !isData(file.data)) return null
        return file.data
      } catch {
        return null
      }
    },

    async save(projectPath, data) {
      await mkdir(directory, { recursive: true })
      const target = fileOf(projectPath)
      const temp = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      try {
        await writeFile(temp, JSON.stringify({ version: STORE_VERSION, data }), { encoding: 'utf8', mode: FILE_MODE })
        await rename(temp, target)
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
    },
  }
}
