import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createReferenceStore } from './references'

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cockpit-references-'))
  file = join(dir, 'references.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const TIP = 'a'.repeat(40)
const OTHER_TIP = 'b'.repeat(64)

const entry = (branch: string, overrides: Record<string, unknown> = {}) => ({
  project: '/dev/a',
  branch,
  tip: TIP,
  note: '',
  ...overrides
})

const write = (content: unknown) => writeFile(file, JSON.stringify(content))
const read = async () => JSON.parse(await readFile(file, 'utf8'))
const marksOf = async (project: string) => [...(await createReferenceStore(file).load(project))]

describe('reading the marks', () => {
  it('gives the marks of the asked project only, by branch name', async () => {
    await write({
      version: 1,
      references: [entry('spike', { note: 'Canvas or SVG' }), entry('other', { project: '/dev/b', tip: OTHER_TIP })]
    })
    expect(await marksOf('/dev/a')).toEqual([['spike', { tip: TIP, note: 'Canvas or SVG' }]])
    expect(await marksOf('/dev/b')).toEqual([['other', { tip: OTHER_TIP, note: '' }]])
    expect(await marksOf('/dev/c')).toEqual([])
  })

  it.each([
    ['is not JSON', '{"version": 1, "references": ['],
    ['is not an object', '[]'],
    ['is null', 'null'],
    ['has another version', JSON.stringify({ version: 2, references: [entry('spike')] })],
    ['has no list', JSON.stringify({ version: 1, references: {} })]
  ])('is empty when the file %s', async (_name, text) => {
    await writeFile(file, text)
    expect(await marksOf('/dev/a')).toEqual([])
  })

  it('is empty when the file is missing or cannot be read', async () => {
    expect(await marksOf('/dev/a')).toEqual([])
    await mkdir(file)
    expect(await marksOf('/dev/a')).toEqual([])
  })

  it.each([
    ['is not an object', 'spike'],
    ['is null', null],
    ['has no branch', entry('spike', { branch: undefined })],
    ['has an empty branch', entry('')],
    ['has no note', entry('spike', { note: undefined })],
    ['has a short tip', entry('spike', { tip: 'abc1234' })],
    ['has an upper-case tip', entry('spike', { tip: 'A'.repeat(40) })],
    ['has a tip of 50 digits', entry('spike', { tip: 'a'.repeat(50) })],
    ['has a tip that is not a string', entry('spike', { tip: 1 })]
  ])('ignores an entry that %s', async (_name, value) => {
    await write({ version: 1, references: [value, entry('good')] })
    expect((await marksOf('/dev/a')).map(([branch]) => branch)).toEqual(['good'])
  })

  it('treats a branch named like a property of every object as any other', async () => {
    const store = createReferenceStore(file)
    await store.set('/dev/a', '__proto__', { tip: TIP, note: 'one' })
    await store.set('/dev/a', 'constructor', { tip: TIP, note: 'two' })
    const marks = await store.load('/dev/a')
    expect(marks.get('__proto__')).toEqual({ tip: TIP, note: 'one' })
    expect(marks.get('constructor')).toEqual({ tip: TIP, note: 'two' })
    expect(marks.get('toString')).toBeUndefined()
  })
})

describe('changing the marks', () => {
  it('writes the documented format, pretty printed, readable by the owner only', async () => {
    const nested = join(dir, 'nested', 'references.json')
    await createReferenceStore(nested).set('/dev/a', 'spike', { tip: TIP, note: 'Canvas or SVG' })
    expect(await readFile(nested, 'utf8')).toBe(
      `${JSON.stringify({ version: 1, references: [entry('spike', { note: 'Canvas or SVG' })] }, null, 2)}\n`
    )
    expect((await stat(nested)).mode & 0o777).toBe(0o600)
    expect(await readdir(join(dir, 'nested'))).toEqual(['references.json'])
  })

  it('narrows the rights of a file that had wider ones', async () => {
    await write({ version: 1, references: [] })
    await chmod(file, 0o644)
    await createReferenceStore(file).set('/dev/a', 'spike', { tip: TIP, note: '' })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('replaces the entry of the same project and branch only', async () => {
    await write({
      version: 1,
      references: [entry('spike', { note: 'old' }), entry('spike', { project: '/dev/b' }), entry('other')]
    })
    await createReferenceStore(file).set('/dev/a', 'spike', { tip: OTHER_TIP, note: 'new' })
    expect((await read()).references).toEqual([
      entry('spike', { project: '/dev/b' }),
      entry('other'),
      entry('spike', { tip: OTHER_TIP, note: 'new' })
    ])
  })

  it('removes the entry of the project and branch', async () => {
    await write({ version: 1, references: [entry('spike'), entry('spike', { project: '/dev/b' }), entry('other')] })
    await createReferenceStore(file).remove('/dev/a', 'spike')
    expect((await read()).references).toEqual([entry('spike', { project: '/dev/b' }), entry('other')])
  })

  it('writes nothing to remove an entry that is not there', async () => {
    const store = createReferenceStore(file)
    await store.remove('/dev/a', 'spike')
    expect(await readdir(dir)).toEqual([])
    const text = JSON.stringify({ version: 1, references: [entry('other')] })
    await writeFile(file, text)
    await store.remove('/dev/a', 'spike')
    expect(await readFile(file, 'utf8')).toBe(text)
  })

  it('keeps the entries it does not understand, and what else the file holds', async () => {
    const unknown = [entry('spike', { tip: 'short' }), 'a string', { branch: 'spike' }]
    await write({ version: 1, comment: 'mine', references: [...unknown, entry('known', { extra: 1 })] })
    const store = createReferenceStore(file)
    await store.set('/dev/a', 'spike', { tip: TIP, note: '' })
    await store.remove('/dev/a', 'spike')
    expect(await read()).toEqual({
      version: 1,
      comment: 'mine',
      references: [...unknown, entry('known', { extra: 1 })]
    })
  })

  it.each([
    ['is not JSON', 'not json', /not valid JSON/],
    ['is not an object', '[]', /another version|list of references/],
    ['has no list', JSON.stringify({ version: 1 }), /list of references/],
    ['has another version', JSON.stringify({ version: 2, references: [] }), /another version/]
  ])('rejects a change and leaves the file when it %s', async (_name, text, message) => {
    await writeFile(file, text)
    const store = createReferenceStore(file)
    await expect(store.set('/dev/a', 'spike', { tip: TIP, note: '' })).rejects.toThrow(message)
    await expect(store.remove('/dev/a', 'spike')).rejects.toThrow(message)
    expect(await readFile(file, 'utf8')).toBe(text)
    expect(await readdir(dir)).toEqual(['references.json'])
  })

  it('rejects a change when the file cannot be read, and works again once it can', async () => {
    await mkdir(file)
    const store = createReferenceStore(file)
    await expect(store.set('/dev/a', 'spike', { tip: TIP, note: '' })).rejects.toThrow(/cannot be read/)
    await rm(file, { recursive: true })
    await store.set('/dev/a', 'spike', { tip: TIP, note: '' })
    expect((await read()).references).toEqual([entry('spike')])
  })

  it('applies changes asked at the same time one after the other, so none is lost', async () => {
    const store = createReferenceStore(file)
    const names = Array.from({ length: 20 }, (_, i) => `spike-${i}`)
    await Promise.all(names.map((name) => store.set('/dev/a', name, { tip: TIP, note: '' })))
    await Promise.all([store.remove('/dev/a', 'spike-0'), store.set('/dev/a', 'last', { tip: TIP, note: '' })])
    expect([...(await store.load('/dev/a')).keys()]).toEqual([...names.slice(1), 'last'])
  })
})
