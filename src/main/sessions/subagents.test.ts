import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Subagent } from '@shared/model'
import { createSessionReader } from './index'
import { createSubagentReader, orderSubagents, transcriptFolderName } from './subagents'

const CWD = '/work/my.project'
const SESSION = 'cli-uuid-10'

let home: string
let projects: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cockpit-subagents-'))
  projects = join(home, '.claude', 'projects')
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

/** The transcript of a session, in the folder named after `cwd` unless `folder` names another. */
async function transcript(session = SESSION, folder = transcriptFolderName(CWD)): Promise<string> {
  const dir = join(projects, folder)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${session}.jsonl`), '{"secret":"conversation text"}\n')
  return join(dir, session, 'subagents')
}

/** A subagent's meta file and transcript; `meta: null` writes no meta file. */
async function agent(
  dir: string,
  id: string,
  meta: unknown = {},
  options: { transcript?: boolean } = {}
): Promise<string> {
  await mkdir(dir, { recursive: true })
  if (meta !== null) {
    const defaults = { agentType: 'Explore', description: `Task ${id}`, spawnDepth: 1, requestShape: 'background' }
    const body = typeof meta === 'string' ? meta : JSON.stringify({ ...defaults, ...(meta as object) })
    await writeFile(join(dir, `agent-${id}.meta.json`), body)
  }
  const path = join(dir, `agent-${id}.jsonl`)
  if (options.transcript !== false) await writeFile(path, '{"secret":"conversation text"}\n')
  return path
}

function read(overrides: { cwds?: string[]; processStartedAt?: number | null; session?: string } = {}) {
  const warnings: string[] = []
  const reader = createSubagentReader(home)
  const request = {
    cliSessionId: overrides.session ?? SESSION,
    cwds: overrides.cwds ?? [CWD],
    processStartedAt: overrides.processStartedAt ?? null
  }
  return reader.read(request, warnings).then((subagents) => ({ subagents, warnings }))
}

function subagent(id: string, startedAt: number, parentId: string | null = null): Subagent {
  return {
    id,
    type: 'Explore',
    description: null,
    parentId,
    depth: parentId === null ? 1 : 2,
    background: true,
    worktreePath: null,
    worktreeBranch: null,
    startedAt,
    lastActivityAt: startedAt
  }
}

describe('transcriptFolderName', () => {
  it('replaces everything but letters and digits with a dash', () => {
    expect(transcriptFolderName('/Users/alex/dev/00 - new/my.project_x')).toBe('-Users-alex-dev-00---new-my-project-x')
  })
})

describe('orderSubagents', () => {
  it('puts each subagent after the one that started it, siblings oldest first', () => {
    const ordered = orderSubagents([
      subagent('child-late', 40, 'root-old'),
      subagent('root-new', 30),
      subagent('grandchild', 50, 'child-early'),
      subagent('child-early', 20, 'root-old'),
      subagent('root-old', 10)
    ])
    expect(ordered.map((s) => s.id)).toEqual(['root-old', 'child-early', 'grandchild', 'child-late', 'root-new'])
  })

  it('keeps a subagent whose starter is not running, among the first level', () => {
    const ordered = orderSubagents([subagent('orphan', 20, 'finished-parent'), subagent('root', 10)])
    expect(ordered.map((s) => s.id)).toEqual(['root', 'orphan'])
  })

  it('keeps subagents that name each other as starter', () => {
    const ordered = orderSubagents([subagent('a', 10, 'b'), subagent('b', 20, 'a')])
    expect(ordered.map((s) => s.id).sort()).toEqual(['a', 'b'])
  })
})

describe('subagent reader', () => {
  it('returns the subagents that are not finished, with what the meta file says', async () => {
    const dir = await transcript()
    await agent(dir, 'aaa', {
      agentType: 'implementer',
      description: 'Build the reader',
      spawnDepth: 1,
      requestShape: 'foreground',
      worktreePath: '/work/my.project/.claude/worktrees/agent-aaa',
      worktreeBranch: 'worktree-agent-aaa',
      model: 'must-not-leak'
    })
    await agent(dir, 'bbb', { finished: true })
    const { subagents, warnings } = await read()
    expect(warnings).toEqual([])
    expect(subagents).toHaveLength(1)
    expect(subagents[0]).toMatchObject({
      id: 'aaa',
      type: 'implementer',
      description: 'Build the reader',
      parentId: null,
      depth: 1,
      background: false,
      worktreePath: '/work/my.project/.claude/worktrees/agent-aaa',
      worktreeBranch: 'worktree-agent-aaa'
    })
    expect(JSON.stringify(subagents)).not.toContain('must-not-leak')
    expect(JSON.stringify(subagents)).not.toContain('conversation text')
  })

  it('takes the start from the creation of the transcript and the activity from its last write', async () => {
    const dir = await transcript()
    const path = await agent(dir, 'aaa')
    const later = new Date(Date.now() + 90_000)
    await utimes(path, later, later)
    const info = await stat(path)
    const [only] = (await read()).subagents
    expect(only?.lastActivityAt).toBe(Math.round(info.mtimeMs))
    expect(only?.startedAt).toBe(Math.round(info.birthtimeMs))
    expect(only!.lastActivityAt - only!.startedAt).toBeGreaterThan(60_000)
  })

  it('reads the starter and the depth of a nested subagent, and lists it after its starter', async () => {
    const dir = await transcript()
    await agent(dir, 'child', { parentAgentId: 'parent', spawnDepth: 2 })
    await agent(dir, 'parent')
    const { subagents } = await read()
    expect(subagents.map((s) => [s.id, s.parentId, s.depth])).toEqual([
      ['parent', null, 1],
      ['child', 'parent', 2]
    ])
  })

  it('skips a subagent left unfinished by an earlier process of the session', async () => {
    const dir = await transcript()
    await agent(dir, 'aaa')
    expect((await read({ processStartedAt: Date.now() + 60_000 })).subagents).toEqual([])
    expect((await read({ processStartedAt: Date.now() - 60_000 })).subagents.map((s) => s.id)).toEqual(['aaa'])
  })

  it('skips a meta file with no transcript and a transcript with no meta file', async () => {
    const dir = await transcript()
    await agent(dir, 'no-transcript', {}, { transcript: false })
    await agent(dir, 'no-meta', null)
    expect((await read()).subagents).toEqual([])
  })

  it('tolerates a meta file with no optional field', async () => {
    const dir = await transcript()
    await agent(dir, 'aaa', '{}')
    expect((await read()).subagents[0]).toMatchObject({
      type: null,
      description: null,
      parentId: null,
      depth: 1,
      background: false,
      worktreePath: null,
      worktreeBranch: null
    })
  })

  it('skips a meta file that is not JSON silently and one that is not an object with a warning code', async () => {
    const dir = await transcript()
    await agent(dir, 'half-written', '{"agentType": "Expl')
    await agent(dir, 'array', '[]')
    await agent(dir, 'ok')
    const { subagents, warnings } = await read()
    expect(subagents.map((s) => s.id)).toEqual(['ok'])
    expect(warnings).toEqual(['unknown-subagent-shape'])
  })

  it('finds the transcript in a folder that is not named after a working directory', async () => {
    const dir = await transcript(SESSION, 'some-other-folder')
    await agent(dir, 'aaa')
    expect((await read({ cwds: ['/elsewhere'] })).subagents.map((s) => s.id)).toEqual(['aaa'])
  })

  it('returns nothing for a session with no transcript, no subagent, or an id that is not a file name', async () => {
    expect((await read()).subagents).toEqual([])
    await transcript()
    expect((await read()).subagents).toEqual([])
    expect((await read({ session: '../escape' })).subagents).toEqual([])
  })

  it('sees a subagent finish between two reads', async () => {
    const dir = await transcript()
    await agent(dir, 'aaa')
    const reader = createSubagentReader(home)
    const request = { cliSessionId: SESSION, cwds: [CWD], processStartedAt: null }
    expect(await reader.read(request, [])).toHaveLength(1)
    reader.endRead()
    await writeFile(join(dir, 'agent-aaa.meta.json'), JSON.stringify({ agentType: 'Explore', finished: true }))
    expect(await reader.read(request, [])).toEqual([])
  })
})

describe('session reader with subagents', () => {
  let storeDir: string
  let pidDir: string

  beforeEach(async () => {
    storeDir = join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acc', 'org')
    pidDir = join(home, '.claude', 'sessions')
    await mkdir(storeDir, { recursive: true })
    await mkdir(pidDir, { recursive: true })
  })

  async function record(id: string, fields: Record<string, unknown> = {}): Promise<void> {
    const defaults = { sessionId: id, cliSessionId: SESSION, cwd: CWD, title: 'A title', lastActivityAt: 1000 }
    await writeFile(join(storeDir, `${id}.json`), JSON.stringify({ ...defaults, ...fields }))
  }

  async function pidFile(pid: number, fields: Record<string, unknown> = {}): Promise<void> {
    await writeFile(
      join(pidDir, `${pid}.json`),
      JSON.stringify({ pid, sessionId: SESSION, cwd: CWD, status: 'busy', startedAt: Date.now() - 60_000, ...fields })
    )
  }

  it('gives a desktop session the subagents of its running process', async () => {
    await agent(await transcript(), 'aaa')
    await record('local_a')
    await pidFile(10, { hostSessionId: 'local_a' })
    const { sessions } = await createSessionReader({ home, isAlive: () => true }).read()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.subagents.map((s) => s.id)).toEqual(['aaa'])
  })

  it('finds the transcript through the folder the session started in', async () => {
    await agent(await transcript(SESSION, transcriptFolderName('/work/origin')), 'aaa')
    await record('local_a', { cwd: '/work/moved', originCwd: '/work/origin' })
    await pidFile(10, { hostSessionId: 'local_a', cwd: '/work/moved' })
    const { sessions } = await createSessionReader({ home, isAlive: () => true }).read()
    expect(sessions[0]?.subagents.map((s) => s.id)).toEqual(['aaa'])
  })

  it('gives a CLI session the subagents of its process', async () => {
    await agent(await transcript(), 'aaa')
    await pidFile(10)
    const { sessions } = await createSessionReader({ home, isAlive: () => true }).read()
    expect(sessions[0]).toMatchObject({ id: `cli_${SESSION}`, source: 'cli' })
    expect(sessions[0]?.subagents.map((s) => s.id)).toEqual(['aaa'])
  })

  it('gives no subagent to a session with no running process', async () => {
    await agent(await transcript(), 'aaa')
    await record('local_a')
    await pidFile(10, { hostSessionId: 'local_a' })
    const { sessions } = await createSessionReader({ home, isAlive: () => false }).read()
    expect(sessions[0]?.subagents).toEqual([])
  })

  it('skips the subagents of an earlier process of the session', async () => {
    await agent(await transcript(), 'aaa')
    await record('local_a')
    await pidFile(10, { hostSessionId: 'local_a', startedAt: Date.now() + 60_000 })
    const { sessions } = await createSessionReader({ home, isAlive: () => true }).read()
    expect(sessions[0]?.subagents).toEqual([])
  })
})
