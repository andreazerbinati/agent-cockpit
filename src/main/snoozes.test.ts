import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSnoozeStore } from './snoozes'

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cockpit-snoozes-'))
  file = join(dir, 'snoozes.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const write = (snoozes: unknown[]) => writeFile(file, JSON.stringify({ version: 1, snoozes }))
const entries = async () => JSON.parse(await readFile(file, 'utf8')).snoozes

describe('reading the snoozes', () => {
  it('gives them by session, with and without an end', async () => {
    await write([
      { session: 'local_1', at: 5, until: 9 },
      { session: 'cli_2', at: 6, until: null }
    ])
    expect([...(await createSnoozeStore(file).load())]).toEqual([
      ['local_1', { at: 5, until: 9 }],
      ['cli_2', { at: 6, until: null }]
    ])
  })

  it.each([
    ['is null', null],
    ['has no session', { at: 5, until: 9 }],
    ['has an empty session', { session: '', at: 5, until: 9 }],
    ['has no time', { session: 'a', until: 9 }],
    ['has no end, not even null', { session: 'a', at: 5 }],
    ['has an end that is not a number', { session: 'a', at: 5, until: '9' }]
  ])('ignores an entry that %s', async (_name, value) => {
    await write([value, { session: 'good', at: 5, until: 9 }])
    expect([...(await createSnoozeStore(file).load()).keys()]).toEqual(['good'])
  })

  it('is empty when the file is missing, is not valid or cannot be read', async () => {
    const store = createSnoozeStore(file)
    expect((await store.load()).size).toBe(0)
    await writeFile(file, '{')
    expect((await store.load()).size).toBe(0)
    await rm(file)
    await mkdir(file)
    expect((await store.load()).size).toBe(0)
  })
})

describe('changing the snoozes', () => {
  it('writes the documented format, readable by the owner only', async () => {
    await createSnoozeStore(file).set('local_1', { at: 5, until: null })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      version: 1,
      snoozes: [{ session: 'local_1', at: 5, until: null }]
    })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('replaces the snooze of the session and keeps every other entry, also one it does not understand', async () => {
    const unknown = { session: 'later', from: 'a newer version' }
    await write([{ session: 'a', at: 1, until: 2 }, unknown, { session: 'b', at: 1, until: 2 }])
    await createSnoozeStore(file).set('a', { at: 3, until: 4 })
    expect(await entries()).toEqual([unknown, { session: 'b', at: 1, until: 2 }, { session: 'a', at: 3, until: 4 }])
  })

  it('removes several at once, and leaves the file alone when there is none to remove', async () => {
    const store = createSnoozeStore(file)
    await store.remove(['a'])
    await expect(stat(file)).rejects.toThrow()
    await write([
      { session: 'a', at: 1, until: 2 },
      { session: 'b', at: 1, until: 2 },
      { session: 'c', at: 1, until: 2 }
    ])
    await store.remove(['a', 'c', 'gone'])
    expect(await entries()).toEqual([{ session: 'b', at: 1, until: 2 }])
  })

  it('loses no change asked for at the same time', async () => {
    const store = createSnoozeStore(file)
    await Promise.all(['a', 'b', 'c'].map((id) => store.set(id, { at: 1, until: null })))
    expect((await store.load()).size).toBe(3)
  })

  it('rejects, and keeps the file, when it cannot be understood', async () => {
    await writeFile(file, '{"version": 2}')
    await expect(createSnoozeStore(file).set('a', { at: 1, until: 2 })).rejects.toThrow(/snoozes\.json .*another version/)
    expect(await readFile(file, 'utf8')).toBe('{"version": 2}')
  })
})
