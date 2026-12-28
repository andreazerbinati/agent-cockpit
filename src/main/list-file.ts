// A JSON file of the cockpit's own that holds one list: `{ "version": 1, "<key>": [...] }`.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

const VERSION = 1
/** Readable by the owner only: such a file holds paths, branch names, notes or session ids. */
const FILE_MODE = 0o600

export interface ListFile {
  /** The entries as they are in the file; empty when there is no file. Rejects when it cannot be understood. */
  read(): Promise<unknown[]>
  /**
   * Replaces the list with what `apply` returns, after the changes already asked for, so that none is
   * lost. Writes nothing when `apply` returns the list it was given. An entry this version does not
   * understand should be returned as it is. Rejects when the file exists but cannot be understood, so
   * that it is never overwritten.
   */
  change(apply: (entries: unknown[]) => unknown[]): Promise<void>
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function createListFile(file: string, key: string): ListFile {
  const name = basename(file)
  /** Settles when the last change asked for is finished; never rejects. */
  let lastChange: Promise<unknown> = Promise.resolve()

  /** Throws with a message for the developer when the text is not a file of this version. */
  function parse(text: string): { content: Record<string, unknown>; entries: unknown[] } {
    let content: unknown
    try {
      content = JSON.parse(text)
    } catch {
      throw new Error(`${name} is not valid JSON: fix it or delete it`)
    }
    const entries = isObject(content) && content['version'] === VERSION ? content[key] : undefined
    if (!isObject(content) || !Array.isArray(entries)) {
      throw new Error(`${name} has no list of ${key} or is of another version: fix it or delete it`)
    }
    return { content, entries }
  }

  async function load(): Promise<{ content: Record<string, unknown>; entries: unknown[] }> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { content: { version: VERSION }, entries: [] }
      throw new Error(`${name} cannot be read`, { cause: error })
    }
    return parse(text)
  }

  async function write(content: Record<string, unknown>): Promise<void> {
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

  return {
    read: async () => (await load()).entries,

    change(apply) {
      const result = lastChange.then(async () => {
        const { content, entries } = await load()
        const next = apply(entries)
        if (next !== entries) await write({ ...content, [key]: next })
      })
      lastChange = result.catch(() => undefined)
      return result
    }
  }
}
