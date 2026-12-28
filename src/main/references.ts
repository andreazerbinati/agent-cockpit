// Reads and writes `references.json`, the branches the developer keeps as reference. The format is in
// the README, section "Branches kept as reference": other tools read the file too.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ReferenceMark, ReferenceMarks } from '@shared/references'

const STORE_VERSION = 1
/** Readable by the owner only: the file holds paths, branch names and notes. */
const FILE_MODE = 0o600
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export interface ReferenceStore {
  /** The marks of one project; empty when the file cannot be understood. Never rejects. */
  load(projectPath: string): Promise<ReferenceMarks>
  /** Replaces the mark of the branch. Rejects when the file cannot be changed without losing it. */
  set(projectPath: string, branch: string, mark: ReferenceMark): Promise<void>
  /** Writes nothing when the branch has no mark. Rejects as `set` does. */
  remove(projectPath: string, branch: string): Promise<void>
}

interface Content {
  version: typeof STORE_VERSION
  /** As read: an entry this version does not understand is written back as it is. */
  references: unknown[]
}

interface Entry extends ReferenceMark {
  project: string
  branch: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

/** Throws with a message for the developer when the text is not a file of this version. */
function parseContent(text: string): Content {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('references.json is not valid JSON: fix it or delete it')
  }
  if (!isObject(parsed) || parsed['version'] !== STORE_VERSION || !Array.isArray(parsed['references'])) {
    throw new Error('references.json has no list of references or is of another version: fix it or delete it')
  }
  return parsed as unknown as Content
}

export function createReferenceStore(file: string): ReferenceStore {
  /** Settles when the last change asked for is finished; never rejects. */
  let lastChange: Promise<unknown> = Promise.resolve()

  /** The content a change starts from. Rejects when the file exists but cannot be understood, so it is never lost. */
  async function readForChange(): Promise<Content> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: STORE_VERSION, references: [] }
      throw new Error('references.json cannot be read', { cause: error })
    }
    return parseContent(text)
  }

  async function write(content: Content): Promise<void> {
    await mkdir(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temp, `${JSON.stringify(content, null, 2)}\n`, { encoding: 'utf8', mode: FILE_MODE })
      await rename(temp, file)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
  }

  /** Applies the change after the ones already asked for, so that none is lost. */
  function change(apply: () => Promise<void>): Promise<void> {
    const result = lastChange.then(apply)
    lastChange = result.catch(() => undefined)
    return result
  }

  return {
    async load(projectPath) {
      const marks = new Map<string, ReferenceMark>()
      try {
        const { references } = parseContent(await readFile(file, 'utf8'))
        for (const value of references) {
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
      return change(async () => {
        const content = await readForChange()
        const others = content.references.filter((value) => !isEntryOf(value, projectPath, branch))
        await write({ ...content, references: [...others, { project: projectPath, branch, tip, note }] })
      })
    },

    remove(projectPath, branch) {
      return change(async () => {
        const content = await readForChange()
        const others = content.references.filter((value) => !isEntryOf(value, projectPath, branch))
        if (others.length < content.references.length) await write({ ...content, references: others })
      })
    }
  }
}
