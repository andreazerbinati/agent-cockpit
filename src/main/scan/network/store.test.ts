import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MergeRequestData } from '@shared/model'
import { createMergeRequestStore } from './index'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mr-store-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const data = (readAt: number): MergeRequestData => ({
  readAt,
  partial: false,
  mergeRequests: [
    {
      iid: 1,
      state: 'merged',
      title: 't',
      sourceBranch: 's',
      targetBranch: 'main',
      sha: null,
      squashCommitSha: null,
      draft: false,
      hasConflicts: false,
      mergeStatus: null,
      mergedAt: 5,
      updatedAt: null,
      webUrl: 'u',
    },
  ],
})

describe('MergeRequestStore', () => {
  it('writes the files readable by the owner only, also over an older file with wider rights', async () => {
    const store = createMergeRequestStore(join(dir, 'mr'))
    await store.save('g/p', data(1))
    const [name] = await readdir(join(dir, 'mr'))
    const file = join(dir, 'mr', name as string)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    await chmod(file, 0o644)
    await store.save('g/p', data(2))
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('round trips and creates the directory', async () => {
    const store = createMergeRequestStore(join(dir, 'nested'))
    await store.save('g/p', data(1))
    expect(await store.load('g/p')).toEqual(data(1))
  })
  it('loads null when nothing was saved', async () => {
    expect(await createMergeRequestStore(dir).load('g/p')).toBeNull()
  })
  it('keeps two projects apart and the path out of file names', async () => {
    const store = createMergeRequestStore(dir)
    await store.save('g/a', data(1))
    await store.save('g/b', data(2))
    expect((await store.load('g/a'))?.readAt).toBe(1)
    expect((await store.load('g/b'))?.readAt).toBe(2)
    const files = await readdir(dir)
    expect(files).toHaveLength(2)
    for (const f of files) expect(f).toMatch(/^[0-9a-f]{64}\.json$/)
  })
  it('loads a corrupt file as null', async () => {
    const store = createMergeRequestStore(dir)
    await store.save('g/p', data(1))
    const [file] = await readdir(dir)
    await writeFile(join(dir, file ?? ''), '{not json')
    expect(await store.load('g/p')).toBeNull()
  })
  it('loads an unknown version or wrong shape as null', async () => {
    const store = createMergeRequestStore(dir)
    await store.save('g/p', data(1))
    const [file] = await readdir(dir)
    const path = join(dir, file ?? '')
    const saved = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    await writeFile(path, JSON.stringify({ ...saved, version: 99 }))
    expect(await store.load('g/p')).toBeNull()
    await writeFile(path, JSON.stringify({ version: 1, data: { readAt: 'x' } }))
    expect(await store.load('g/p')).toBeNull()
  })
  it('leaves no temp file after saves, including overwrites', async () => {
    const store = createMergeRequestStore(dir)
    await store.save('g/p', data(1))
    await store.save('g/p', data(2))
    const files = await readdir(dir)
    expect(files).toHaveLength(1)
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false)
    expect((await store.load('g/p'))?.readAt).toBe(2)
  })
})
