import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPlaceReader, createTranscriptLocator, transcriptFolderName } from './transcripts'

const CWD = '/work/my.project'
const SESSION = 'cli-uuid-1'

let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cockpit-transcripts-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const entry = (gitBranch: string, cwd = CWD, more: object = {}): string =>
  `${JSON.stringify({ type: 'user', message: 'conversation text', cwd, gitBranch, ...more })}\n`

async function transcript(text: string, folder = transcriptFolderName(CWD)): Promise<string> {
  const dir = join(home, '.claude', 'projects', folder)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${SESSION}.jsonl`)
  await writeFile(path, text)
  return path
}

const newReader = () => createPlaceReader(createTranscriptLocator(home))
const request = { cliSessionId: SESSION, cwds: [CWD], activity: 1 }

describe('transcriptFolderName', () => {
  it('replaces everything but letters and digits with a dash', () => {
    expect(transcriptFolderName('/Users/alex/dev/00 - new/my.project_x')).toBe('-Users-alex-dev-00---new-my-project-x')
  })
})

describe('place reader', () => {
  it('returns the folder and branch of the last entry, and nothing else', async () => {
    await transcript(entry('main') + entry('feat/x', `${CWD}/src`))
    expect(await newReader().read(request)).toEqual({ cwd: `${CWD}/src`, branch: 'feat/x' })
  })

  it('skips entries without a place, those of subagents and a line still being written', async () => {
    await transcript(
      entry('feat/x') +
        entry('worktree-agent', '/elsewhere', { isSidechain: true }) +
        '{"type":"summary","text":"about \\"gitBranch\\""}\n' +
        '{"cwd":"/half","gitBranch":"ha'
    )
    expect(await newReader().read(request)).toEqual({ cwd: CWD, branch: 'feat/x' })
  })

  it('has no branch for a detached HEAD', async () => {
    await transcript(entry('HEAD'))
    expect(await newReader().read(request)).toEqual({ cwd: CWD, branch: null })
  })

  it('looks further back when the end of the transcript has no place', async () => {
    const noise = `${JSON.stringify({ type: 'attachment', data: 'x'.repeat(300_000) })}\n`
    await transcript(entry('old').repeat(3) + entry('feat/x') + noise)
    expect((await newReader().read(request))?.branch).toBe('feat/x')
  })

  it('keeps what it found when the transcript grows by more than it reads', async () => {
    const path = await transcript(entry('feat/x'))
    const reader = newReader()
    await reader.read(request)
    await appendFile(path, `${JSON.stringify({ data: 'x'.repeat(5 * 1024 * 1024) })}\n`)
    expect((await reader.read(request))?.branch).toBe('feat/x')
    expect(await newReader().read(request)).toBeNull()
  })

  it('follows a transcript that grows', async () => {
    const path = await transcript(entry('main'))
    const reader = newReader()
    expect((await reader.read(request))?.branch).toBe('main')
    await appendFile(path, entry('feat/y'))
    expect((await reader.read(request))?.branch).toBe('feat/y')
  })

  it('finds a transcript in a folder named after another working directory', async () => {
    await transcript(entry('feat/x'), '-some-other-folder')
    expect((await newReader().read(request))?.branch).toBe('feat/x')
  })

  it('looks again for a missing transcript only once the session was used', async () => {
    const reader = newReader()
    expect(await reader.read(request)).toBeNull()
    await transcript(entry('feat/x'))
    expect(await reader.read(request)).toBeNull()
    expect((await reader.read({ ...request, activity: 2 }))?.branch).toBe('feat/x')
  })

  it('never builds a path from an id that is not one', async () => {
    expect(await newReader().read({ ...request, cliSessionId: '../../secret' })).toBeNull()
  })
})
