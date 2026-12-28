import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Project } from '@shared/model'
import { createSnapshotStore } from './snapshot-store'
import { makeProject } from './testing'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cockpit-snapshot-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function savedProject(path: string): Project {
  return {
    ...makeProject(path),
    id: path,
    active: false,
    sessionIds: [],
    issues: null,
    local: { state: 'idle', error: null },
    network: { state: 'idle', fetchedAt: null, fetchError: null, mergeRequestsError: null, issuesError: null }
  }
}

describe('snapshot store', () => {
  it('writes the file readable by the owner only, also over an older file with wider rights', async () => {
    const file = join(dir, 'snapshot.json')
    const store = createSnapshotStore(file)
    await store.save([savedProject('/dev/a')])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    await chmod(file, 0o644)
    await store.save([savedProject('/dev/b')])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('returns null when the file is absent', async () => {
    expect(await createSnapshotStore(join(dir, 'snapshot.json')).load()).toBeNull()
  })

  it('saves and loads the projects, creating the folder and leaving no temporary file', async () => {
    const file = join(dir, 'nested', 'snapshot.json')
    const store = createSnapshotStore(file)
    await store.save([savedProject('/dev/a'), savedProject('/dev/b')])
    const loaded = await store.load()
    expect(loaded?.map((p) => p.path)).toEqual(['/dev/a', '/dev/b'])
    expect(await readdir(join(dir, 'nested'))).toEqual(['snapshot.json'])
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(3)
  })

  it('ignores a corrupt file', async () => {
    const file = join(dir, 'snapshot.json')
    await writeFile(file, '{"version": 3, "projects": [')
    expect(await createSnapshotStore(file).load()).toBeNull()
  })

  it('ignores a copy saved before the branches had a reference', async () => {
    const file = join(dir, 'snapshot.json')
    await writeFile(file, JSON.stringify({ version: 2, projects: [savedProject('/dev/a')] }))
    expect(await createSnapshotStore(file).load()).toBeNull()
  })

  it('ignores an unknown version', async () => {
    const file = join(dir, 'snapshot.json')
    await writeFile(file, JSON.stringify({ version: 99, projects: [savedProject('/dev/a')] }))
    expect(await createSnapshotStore(file).load()).toBeNull()
  })

  it('ignores a file whose projects have the wrong shape', async () => {
    const file = join(dir, 'snapshot.json')
    await writeFile(file, JSON.stringify({ version: 3, projects: [{ id: 'x' }] }))
    expect(await createSnapshotStore(file).load()).toBeNull()
  })
})
