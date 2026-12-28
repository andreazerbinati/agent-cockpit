// Finds the transcripts of Claude Code, `~/.claude/projects/<folder>/<session id>.jsonl`, and reads
// from the end of one the folder and the branch the session was last on. Nothing else of a
// transcript is kept: never log or return any of its text.
import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SessionPlace } from '@shared/model'
import { isObject, listDir, str } from './files'

/** Session and agent ids become file names: letters, digits, `_` and `-` only. */
export const ID_PATTERN = /^[\w-]+$/

/** How much of the end of a transcript is read first; four times as much each time nothing is found. */
const FIRST_TAIL_BYTES = 64 * 1024
/** Never read more than this: transcripts reach tens of MB. */
const MAX_TAIL_BYTES = 4 * 1024 * 1024

/** The name Claude Code gives the folder that holds the transcripts of a working directory. */
export function transcriptFolderName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

export interface TranscriptLocator {
  /**
   * The folder that holds the transcript of a session, without its `.jsonl` name; null when there is
   * none. The folders named after `cwds` are tried first, then all the others.
   */
  locate(cliSessionId: string, cwds: readonly string[]): Promise<string | null>
  /** Looks for the transcript again next time, when it is no longer where it was found. */
  recheck(cliSessionId: string): Promise<void>
  /** Forgets the sessions not located since the previous call. */
  endRead(): void
}

export function createTranscriptLocator(home: string): TranscriptLocator {
  const projectsRoot = join(home, '.claude', 'projects')
  /** Transcript folder of each session, once found. */
  const located = new Map<string, string>()
  let seen = new Set<string>()

  const holds = (dir: string, cliSessionId: string): Promise<boolean> => exists(join(dir, `${cliSessionId}.jsonl`))

  async function search(cliSessionId: string, cwds: readonly string[]): Promise<string | null> {
    const candidates = [...new Set(cwds.map(transcriptFolderName))]
    for (const folder of candidates) {
      const dir = join(projectsRoot, folder)
      if (await holds(dir, cliSessionId)) return dir
    }
    for (const folder of (await listDir(projectsRoot)) ?? []) {
      const dir = join(projectsRoot, folder)
      if (!candidates.includes(folder) && (await holds(dir, cliSessionId))) return dir
    }
    return null
  }

  return {
    async locate(cliSessionId, cwds) {
      if (!ID_PATTERN.test(cliSessionId)) return null
      seen.add(cliSessionId)
      const known = located.get(cliSessionId)
      if (known !== undefined) return known
      const dir = await search(cliSessionId, cwds)
      if (dir !== null) located.set(cliSessionId, dir)
      return dir
    },
    async recheck(cliSessionId) {
      const dir = located.get(cliSessionId)
      if (dir !== undefined && !(await holds(dir, cliSessionId))) located.delete(cliSessionId)
    },
    endRead() {
      for (const id of located.keys()) if (!seen.has(id)) located.delete(id)
      seen = new Set()
    }
  }
}

/** The place the last entry that has one names; null when no complete line does. */
function lastPlaceIn(text: string): SessionPlace | null {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i] ?? ''
    if (!line.includes('"gitBranch"')) continue
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      // Cut by the start of the tail, or still being written.
      continue
    }
    // An entry of a subagent says where the subagent was.
    if (!isObject(raw) || raw.isSidechain === true) continue
    const cwd = str(raw.cwd)
    const branch = str(raw.gitBranch)
    // A detached HEAD is recorded as the branch `HEAD`.
    if (cwd !== null) return { cwd, branch: branch === 'HEAD' ? null : branch }
  }
  return null
}

async function readLastPlace(path: string, size: number): Promise<SessionPlace | null> {
  const file = await open(path, 'r')
  try {
    for (let wanted = FIRST_TAIL_BYTES; ; wanted *= 4) {
      const length = Math.min(wanted, MAX_TAIL_BYTES, size)
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await file.read(buffer, 0, length, size - length)
      const place = lastPlaceIn(buffer.toString('utf8', 0, bytesRead))
      if (place !== null || length === size || length === MAX_TAIL_BYTES) return place
    }
  } finally {
    await file.close()
  }
}

export interface PlaceRequest {
  cliSessionId: string
  /** Working directories the session has had. */
  cwds: readonly string[]
  /** Changes when the session is used: a transcript that was not found is looked for again only then. */
  activity: number
}

export interface PlaceReader {
  /** Where the session last was; null when its transcript is missing or does not say. */
  read(request: PlaceRequest): Promise<SessionPlace | null>
  /** Forgets the sessions not read since the previous call. */
  endRead(): void
}

export function createPlaceReader(locator: TranscriptLocator): PlaceReader {
  const cache = new Map<string, { mtimeMs: number; size: number; place: SessionPlace | null }>()
  /** Sessions without a transcript, with the `activity` they were looked for at. */
  const notFound = new Map<string, number>()
  let seen = new Set<string>()

  return {
    async read({ cliSessionId, cwds, activity }) {
      seen.add(cliSessionId)
      if (notFound.get(cliSessionId) === activity) return null
      const dir = await locator.locate(cliSessionId, cwds)
      if (dir === null) {
        notFound.set(cliSessionId, activity)
        return null
      }
      notFound.delete(cliSessionId)
      const path = join(dir, `${cliSessionId}.jsonl`)
      const cached = cache.get(cliSessionId)
      try {
        const info = await stat(path)
        if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.place
        // Entries without a place can fill the tail: what an earlier read found still holds.
        const place = (await readLastPlace(path, info.size)) ?? cached?.place ?? null
        cache.set(cliSessionId, { mtimeMs: info.mtimeMs, size: info.size, place })
        return place
      } catch {
        await locator.recheck(cliSessionId)
        return cached?.place ?? null
      }
    },
    endRead() {
      for (const id of cache.keys()) if (!seen.has(id)) cache.delete(id)
      for (const id of notFound.keys()) if (!seen.has(id)) notFound.delete(id)
      seen = new Set()
    }
  }
}
