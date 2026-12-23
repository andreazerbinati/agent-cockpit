// Reads the subagents running in a Claude Code process. Claude Code keeps, for each subagent of a
// session, a transcript and a meta file in `~/.claude/projects/<folder>/<session id>/subagents/`:
// `agent-<id>.jsonl` and `agent-<id>.meta.json`. Only the meta file is parsed; of the transcript
// only the creation time and the time of the last write are read.
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Millis, Subagent } from '@shared/model'
import { isObject, listDir, loadCached, num, pruneCache, str, type FileCache, type Parsed } from './files'

export const UNKNOWN_SUBAGENT_SHAPE = 'unknown-subagent-shape'

/** Session and agent ids become file names: letters, digits, `_` and `-` only. */
const ID_PATTERN = /^[\w-]+$/
const META_FILE = /^agent-([\w-]+)\.meta\.json$/

/** Only the fields the reader uses are kept from a meta file. */
interface MetaSlim {
  type: string | null
  description: string | null
  parentId: string | null
  depth: number
  background: boolean
  worktreePath: string | null
  worktreeBranch: string | null
  finished: boolean
}

export interface SubagentRequest {
  /** Id of the transcript of the running process. */
  cliSessionId: string
  /** Working directories the session has had; the transcript folder is named after one of them. */
  cwds: readonly string[]
  /** When the process started; a subagent whose transcript is older belongs to an earlier process. */
  processStartedAt: Millis | null
}

export interface SubagentReader {
  /** The running subagents of one process, each after the one that started it, else oldest first. */
  read(request: SubagentRequest, warnings: string[]): Promise<Subagent[]>
  /** Forgets what was cached for files and sessions not read since the previous call. */
  endRead(): void
}

/** The name Claude Code gives the folder that holds the transcripts of a working directory. */
export function transcriptFolderName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

function parseMeta(text: string): Parsed<MetaSlim> | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // Probably being written; the next read sees it whole.
    return null
  }
  if (!isObject(raw)) return { ok: false, code: UNKNOWN_SUBAGENT_SHAPE }
  const parentId = str(raw.parentAgentId)
  const depth = num(raw.spawnDepth)
  return {
    ok: true,
    value: {
      type: str(raw.agentType),
      description: str(raw.description),
      parentId: parentId !== null && ID_PATTERN.test(parentId) ? parentId : null,
      depth: depth !== null && Number.isInteger(depth) && depth >= 1 ? depth : 1,
      background: raw.requestShape === 'background',
      worktreePath: str(raw.worktreePath),
      worktreeBranch: str(raw.worktreeBranch),
      finished: raw.finished === true
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Each subagent after the one that started it; siblings, and those whose starter is not running, oldest first. */
export function orderSubagents(subagents: readonly Subagent[]): Subagent[] {
  const byAge = [...subagents].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
  const ids = new Set(byAge.map((subagent) => subagent.id))
  const children = new Map<string | null, Subagent[]>()
  for (const subagent of byAge) {
    const key = subagent.parentId !== null && ids.has(subagent.parentId) ? subagent.parentId : null
    children.set(key, [...(children.get(key) ?? []), subagent])
  }
  const ordered: Subagent[] = []
  const placed = new Set<string>()
  const place = (subagent: Subagent): void => {
    if (placed.has(subagent.id)) return
    placed.add(subagent.id)
    ordered.push(subagent)
    for (const child of children.get(subagent.id) ?? []) place(child)
  }
  for (const root of children.get(null) ?? []) place(root)
  // Subagents that name each other as starter have no root: they go last, oldest first.
  for (const subagent of byAge) place(subagent)
  return ordered
}

export function createSubagentReader(home: string): SubagentReader {
  const projectsRoot = join(home, '.claude', 'projects')
  const metaCache: FileCache<MetaSlim | null> = new Map()
  /** Transcript folder of each session, once found. */
  const located = new Map<string, string>()
  let seenMetaPaths = new Set<string>()
  let seenSessions = new Set<string>()

  function holdsSession(folder: string, cliSessionId: string): Promise<boolean> {
    return exists(join(projectsRoot, folder, `${cliSessionId}.jsonl`))
  }

  /** The folder that holds the transcript of a session: the one named after a working directory, else any. */
  async function locate(cliSessionId: string, cwds: readonly string[]): Promise<string | null> {
    const known = located.get(cliSessionId)
    if (known !== undefined) return known
    const candidates = [...new Set(cwds.map(transcriptFolderName))]
    for (const folder of candidates) {
      if (await holdsSession(folder, cliSessionId)) return folder
    }
    for (const folder of (await listDir(projectsRoot)) ?? []) {
      if (!candidates.includes(folder) && (await holdsSession(folder, cliSessionId))) return folder
    }
    return null
  }

  async function read(request: SubagentRequest, warnings: string[]): Promise<Subagent[]> {
    const { cliSessionId, cwds, processStartedAt } = request
    if (!ID_PATTERN.test(cliSessionId)) return []
    seenSessions.add(cliSessionId)
    const folder = await locate(cliSessionId, cwds)
    if (folder === null) return []
    located.set(cliSessionId, folder)

    const dir = join(projectsRoot, folder, cliSessionId, 'subagents')
    const files = await listDir(dir)
    if (files === null) {
      // No subagent yet, or the transcript moved: look for it again when it is gone.
      if (!(await holdsSession(folder, cliSessionId))) located.delete(cliSessionId)
      return []
    }

    const running: Subagent[] = []
    for (const file of files) {
      const id = META_FILE.exec(file)?.[1]
      if (id === undefined) continue
      const metaPath = join(dir, file)
      seenMetaPaths.add(metaPath)
      const parsed = await loadCached(metaPath, metaCache, (text) => parseMeta(text) ?? { ok: true, value: null })
      if (parsed === null) continue
      if (!parsed.ok) {
        warnings.push(parsed.code)
        continue
      }
      const meta = parsed.value
      if (meta === null || meta.finished) continue
      let startedAt: Millis
      let lastActivityAt: Millis
      try {
        const info = await stat(join(dir, `agent-${id}.jsonl`))
        startedAt = Math.round(info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs)
        lastActivityAt = Math.round(info.mtimeMs)
      } catch {
        // No transcript: it did not start, or it was removed.
        continue
      }
      // Left unfinished by an earlier process of the same session.
      if (processStartedAt !== null && startedAt < processStartedAt) continue
      running.push({
        id,
        type: meta.type,
        description: meta.description,
        parentId: meta.parentId,
        depth: meta.depth,
        background: meta.background,
        worktreePath: meta.worktreePath,
        worktreeBranch: meta.worktreeBranch,
        startedAt,
        lastActivityAt
      })
    }
    return orderSubagents(running)
  }

  function endRead(): void {
    pruneCache(metaCache, seenMetaPaths)
    for (const cliSessionId of located.keys()) if (!seenSessions.has(cliSessionId)) located.delete(cliSessionId)
    seenMetaPaths = new Set()
    seenSessions = new Set()
  }

  return { read, endRead }
}
