// Reads and writes `references.json`, the branches the developer keeps as reference. The format is in
// the README, section "Branches kept as reference": other tools read the file too.
import type { ReferenceMark, ReferenceMarks } from '@shared/references'
import { createListFile, isObject } from './list-file'

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export interface ReferenceStore {
  /** The marks of one project; empty when the file cannot be understood. Never rejects. */
  load(projectPath: string): Promise<ReferenceMarks>
  /** Replaces the mark of the branch. Rejects when the file cannot be changed without losing it. */
  set(projectPath: string, branch: string, mark: ReferenceMark): Promise<void>
  /** Writes nothing when the branch has no mark. Rejects as `set` does. */
  remove(projectPath: string, branch: string): Promise<void>
}

interface Entry extends ReferenceMark {
  project: string
  branch: string
}

function isEntry(value: unknown): value is Entry {
  if (!isObject(value)) return false
  const { project, branch, tip, note } = value
  return (
    typeof project === 'string' &&
    typeof branch === 'string' &&
    branch !== '' &&
    typeof tip === 'string' &&
    FULL_HASH.test(tip) &&
    typeof note === 'string'
  )
}

function isEntryOf(value: unknown, projectPath: string, branch: string): boolean {
  return isEntry(value) && value.project === projectPath && value.branch === branch
}

export function createReferenceStore(file: string): ReferenceStore {
  const list = createListFile(file, 'references')

  return {
    async load(projectPath) {
      const marks = new Map<string, ReferenceMark>()
      try {
        for (const value of await list.read()) {
          if (isEntry(value) && value.project === projectPath) {
            marks.set(value.branch, { tip: value.tip, note: value.note })
          }
        }
      } catch {
        // No marks: the branches are classed as if none had one.
      }
      return marks
    },

    set(projectPath, branch, { tip, note }) {
      return list.change((entries) => [
        ...entries.filter((value) => !isEntryOf(value, projectPath, branch)),
        { project: projectPath, branch, tip, note }
      ])
    },

    remove(projectPath, branch) {
      return list.change((entries) => {
        const others = entries.filter((value) => !isEntryOf(value, projectPath, branch))
        return others.length < entries.length ? others : entries
      })
    }
  }
}
