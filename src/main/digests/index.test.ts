import { chmod, mkdir, mkdtemp, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDigestReader, parseFrontMatter } from './index'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cockpit-digests-'))
})

afterEach(async () => {
  await chmod(join(root, 'locked'), 0o755).catch(() => undefined)
  await chmod(join(root, 'locked.md'), 0o644).catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

const SESSION_A = 'local_0a1b2c3d-0000-4000-8000-000000000001'
const SESSION_B = 'local_0a1b2c3d-0000-4000-8000-000000000002'

async function digest(relative: string, front: string[], body = ''): Promise<string> {
  const path = join(root, relative)
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, ['---', ...front, '---', body].join('\n'))
  return path
}

function first<T>(items: T[]): T {
  const item = items[0]
  if (item === undefined) throw new Error('expected at least one item')
  return item
}

async function readOne(front: string[]) {
  await digest('one.md', front)
  const result = await createDigestReader().read(root)
  expect(result.digests).toHaveLength(1)
  return first(result.digests)
}

describe('digest reader', () => {
  it('reads every field of a full front matter', async () => {
    const path = await digest('full.md', [
      'title: Relative date filters in the visual engine',
      'project: /Users/alex/dev/analytics-wizard',
      'branch: feat/relative-dates',
      'commit: A1B2C3D',
      `sessions: [${SESSION_A}, ${SESSION_B}]`,
      'artifact: https://claude.ai/artifact/AbCdEf',
      'updated: 2026-12-21',
      'summary: One sentence on what was understood.'
    ])
    const result = await createDigestReader({ now: () => 42 }).read(root)
    expect(result).toEqual({
      digests: [
        {
          path,
          title: 'Relative date filters in the visual engine',
          summary: 'One sentence on what was understood.',
          projectPath: '/Users/alex/dev/analytics-wizard',
          branch: 'feat/relative-dates',
          commit: 'a1b2c3d',
          sessionIds: [SESSION_A, SESSION_B],
          artifactUrl: 'https://claude.ai/artifact/AbCdEf',
          updatedAt: new Date(2026, 11, 21).getTime()
        }
      ],
      readAt: 42,
      folderFound: true,
      warnings: []
    })
  })

  it('falls back to the file name for the title', async () => {
    const d = await readOne(['summary: x'])
    expect(d.title).toBe('one')
  })

  it('falls back to the mtime when updated is absent', async () => {
    const path = await digest('one.md', ['title: T'])
    await utimes(path, 1_700_000_000, 1_700_000_000)
    const result = await createDigestReader().read(root)
    expect(first(result.digests).updatedAt).toBe((await stat(path)).mtimeMs)
  })

  it('falls back to the mtime when updated is not a real date', async () => {
    const path = await digest('one.md', ['updated: 2026-02-31'])
    const result = await createDigestReader().read(root)
    expect(first(result.digests).updatedAt).toBe((await stat(path)).mtimeMs)
  })

  it('falls back to the mtime when updated has another format', async () => {
    const path = await digest('one.md', ['updated: 21/12/2026'])
    const result = await createDigestReader().read(root)
    expect(first(result.digests).updatedAt).toBe((await stat(path)).mtimeMs)
  })

  it('rejects a relative project and strips one trailing slash', async () => {
    expect((await readOne(['project: dev/app'])).projectPath).toBeNull()
    await rm(join(root, 'one.md'))
    expect((await readOne(['project: /dev/app/'])).projectPath).toBe('/dev/app')
    await rm(join(root, 'one.md'))
    expect((await readOne(['project: /'])).projectPath).toBe('/')
  })

  it('rejects a commit that is not 7 to 40 hex digits', async () => {
    expect((await readOne(['commit: xyz1234'])).commit).toBeNull()
    await rm(join(root, 'one.md'))
    expect((await readOne(['commit: abc12'])).commit).toBeNull()
  })

  it('rejects an artifact outside claude.ai', async () => {
    expect((await readOne(['artifact: https://example.com/a'])).artifactUrl).toBeNull()
    await rm(join(root, 'one.md'))
    expect((await readOne(['artifact: https://claude.ai.evil.com/a'])).artifactUrl).toBeNull()
    await rm(join(root, 'one.md'))
    expect((await readOne(['artifact: https://user:pw@claude.ai/a'])).artifactUrl).toBeNull()
    await rm(join(root, 'one.md'))
    expect((await readOne(['artifact: not a url'])).artifactUrl).toBeNull()
  })

  it('stores the normalised href of artifact URLs that parse to claude.ai', async () => {
    const cases: Array<[string, string]> = [
      ['https:\\\\claude.ai\\x', 'https://claude.ai/x'],
      ['https://claude.ai\\@evil.com', 'https://claude.ai/@evil.com'],
      ['https:claude.ai/x', 'https://claude.ai/x'],
      ['https://cla\tude.ai/x', 'https://claude.ai/x']
    ]
    for (const [input, href] of cases) {
      await rm(join(root, 'one.md'), { force: true })
      expect((await readOne([`artifact: ${input}`])).artifactUrl).toBe(href)
    }
  })

  it('rejects an artifact with a port', async () => {
    expect((await readOne(['artifact: https://claude.ai:8443/x'])).artifactUrl).toBeNull()
  })

  it('rejects an http artifact', async () => {
    expect((await readOne(['artifact: http://claude.ai/artifact/x'])).artifactUrl).toBeNull()
  })

  it('keeps only session ids that match', async () => {
    const d = await readOne([`sessions: [${SESSION_A}, local_short, cli-${SESSION_B}, "${SESSION_B}"]`])
    expect(d.sessionIds).toEqual([SESSION_A, SESSION_B])
  })

  it('lists a session id once when the front matter repeats it', async () => {
    const d = await readOne([`sessions: [${SESSION_A}, ${SESSION_B}, ${SESSION_A}]`])
    expect(d.sessionIds).toEqual([SESSION_A, SESSION_B])
  })

  it('reads a single session value without brackets', async () => {
    expect((await readOne([`sessions: ${SESSION_A}`])).sessionIds).toEqual([SESSION_A])
  })

  it('removes one pair of matching quotes and keeps colons in values', async () => {
    const d = await readOne(['title: "Why: a quoted title"', "branch: 'feat/x'", 'summary: "mismatched\''])
    expect(d.title).toBe('Why: a quoted title')
    expect(d.branch).toBe('feat/x')
    expect(d.summary).toBe('"mismatched\'')
  })

  it('matches keys in lower case, ignores unknown keys and lines without a colon, and treats empty as absent', async () => {
    const d = await readOne(['TITLE: Upper', 'unknown: 1', 'no colon here', 'branch:   ', 'summary: s'])
    expect(d.title).toBe('Upper')
    expect(d.branch).toBeNull()
    expect(d.summary).toBe('s')
  })

  it('tolerates a BOM and CRLF line endings', async () => {
    await writeFile(join(root, 'crlf.md'), '﻿---\r\ntitle: Windows\r\nbranch: b\r\n---\r\nbody')
    const result = await createDigestReader().read(root)
    expect(result.warnings).toEqual([])
    expect(first(result.digests)).toMatchObject({ title: 'Windows', branch: 'b' })
  })

  it('lists files at the root and one level down, not two levels down', async () => {
    const a = await digest('a.md', ['title: A'])
    const b = await digest('project/b.md', ['title: B'])
    await digest('project/deep/c.md', ['title: C'])
    const result = await createDigestReader().read(root)
    expect(result.digests.map((d) => d.path).sort()).toEqual([a, b].sort())
  })

  it('skips README.md in any case, dot entries and non-Markdown files', async () => {
    await digest('README.md', ['title: no'])
    await digest('sub/README.MD', ['title: no'])
    await digest('Readme.md', ['title: no'])
    await digest('sub/readme.md', ['title: no'])
    await digest('.hidden.md', ['title: no'])
    await digest('.git/x.md', ['title: no'])
    await writeFile(join(root, 'notes.txt'), '---\ntitle: no\n---\n')
    const kept = await digest('keep.md', ['title: yes'])
    const result = await createDigestReader().read(root)
    expect(result.digests.map((d) => d.path)).toEqual([kept])
    expect(result.warnings).toEqual([])
  })

  it('does not follow symlinks and does not warn about them', async () => {
    const real = await digest('real.md', ['title: Real'])
    await mkdir(join(root, 'target'))
    await writeFile(join(root, 'target', 'inner.md'), '---\ntitle: Inner\n---\n')
    await symlink(real, join(root, 'link.md'))
    await symlink(join(root, 'target'), join(root, 'linked-folder'))
    await symlink(join(root, 'nowhere.md'), join(root, 'dangling.md'))
    const result = await createDigestReader().read(root)
    expect(result.digests.map((d) => d.title).sort()).toEqual(['Inner', 'Real'])
    expect(result.digests.map((d) => d.path)).not.toContain(join(root, 'link.md'))
    expect(result.digests.map((d) => d.path)).not.toContain(join(root, 'linked-folder', 'inner.md'))
    expect(result.warnings).toEqual([])
  })

  it.skipIf(process.getuid?.() === 0)('warns unreadable-file for a file without permissions', async () => {
    const path = await digest('locked.md', ['title: Locked'])
    await chmod(path, 0o000)
    const result = await createDigestReader().read(root)
    expect(result.digests).toEqual([])
    expect(result.warnings).toEqual(['unreadable-file'])
  })

  it.skipIf(process.getuid?.() === 0)('warns unreadable-folder and keeps the other digests', async () => {
    await digest('ok.md', ['title: Ok'])
    await digest('locked/x.md', ['title: X'])
    await chmod(join(root, 'locked'), 0o000)
    const result = await createDigestReader().read(root)
    expect(result.digests.map((d) => d.title)).toEqual(['Ok'])
    expect(result.warnings).toEqual(['unreadable-folder'])
  })

  it('leaves out a file without front matter and warns', async () => {
    await writeFile(join(root, 'plain.md'), '# Just a note\n')
    const result = await createDigestReader().read(root)
    expect(result.digests).toEqual([])
    expect(result.warnings).toEqual(['no-front-matter'])
  })

  it('leaves out a file whose front matter is not closed and warns', async () => {
    await writeFile(join(root, 'open.md'), '---\ntitle: never closed\n')
    const result = await createDigestReader().read(root)
    expect(result.digests).toEqual([])
    expect(result.warnings).toEqual(['no-front-matter'])
  })

  it('does not accept a first line other than ---', async () => {
    await writeFile(join(root, 'late.md'), '\n---\ntitle: x\n---\n')
    expect((await createDigestReader().read(root)).warnings).toEqual(['no-front-matter'])
  })

  it('returns folderFound false for a missing root', async () => {
    const result = await createDigestReader({ now: () => 7 }).read(join(root, 'missing'))
    expect(result).toEqual({ digests: [], readAt: 7, folderFound: false, warnings: [] })
  })

  it('reads the front matter of a file whose body is larger than 8 KiB', async () => {
    await digest('big.md', ['title: Big', 'branch: main'], 'x'.repeat(64 * 1024))
    const result = await createDigestReader().read(root)
    expect(first(result.digests)).toMatchObject({ title: 'Big', branch: 'main' })
  })

  it('treats a closing --- past the first 8 KiB as no front matter', async () => {
    await digest('long.md', ['title: Long', `summary: ${'y'.repeat(9 * 1024)}`])
    const result = await createDigestReader().read(root)
    expect(result.digests).toEqual([])
    expect(result.warnings).toEqual(['no-front-matter'])
  })

  it('sorts by updatedAt newest first, ties by path', async () => {
    await digest('b.md', ['title: B', 'updated: 2026-01-01'])
    await digest('a.md', ['title: A', 'updated: 2026-01-01'])
    await digest('c.md', ['title: C', 'updated: 2026-06-01'])
    await digest('d.md', ['title: D', 'updated: 2025-01-01'])
    const result = await createDigestReader().read(root)
    expect(result.digests.map((d) => d.title)).toEqual(['C', 'A', 'B', 'D'])
  })

  it('exposes parseFrontMatter on text without front matter as null', () => {
    expect(parseFrontMatter('hello')).toBeNull()
  })

  describe('cache', () => {
    it('sees new content after the file changes', async () => {
      const path = await digest('one.md', ['title: Before'])
      const reader = createDigestReader()
      expect(first((await reader.read(root)).digests).title).toBe('Before')
      await writeFile(path, '---\ntitle: After the change\n---\n')
      await utimes(path, 1_800_000_000, 1_800_000_000)
      expect(first((await reader.read(root)).digests).title).toBe('After the change')
    })

    it('sees a file that stops being a digest', async () => {
      const path = await digest('one.md', ['title: Was a digest'])
      const reader = createDigestReader()
      await reader.read(root)
      await writeFile(path, 'no front matter any more, and a different size')
      const result = await reader.read(root)
      expect(result.digests).toEqual([])
      expect(result.warnings).toEqual(['no-front-matter'])
    })

    it('drops a deleted file and picks up a new one', async () => {
      const path = await digest('one.md', ['title: One'])
      const reader = createDigestReader()
      expect((await reader.read(root)).digests).toHaveLength(1)
      await rm(path)
      await digest('two.md', ['title: Two'])
      expect((await reader.read(root)).digests.map((d) => d.title)).toEqual(['Two'])
    })

    it('returns only the digests of the root it is given, also after a read of another root', async () => {
      // Same name, size and mtime in both folders: only the path tells the two files apart.
      const a = await digest('first/one.md', ['title: A'])
      const b = await digest('second/one.md', ['title: B'])
      await utimes(a, 1_700_000_000, 1_700_000_000)
      await utimes(b, 1_700_000_000, 1_700_000_000)
      const reader = createDigestReader()
      const titles = async (folder: string): Promise<string[]> =>
        (await reader.read(join(root, folder))).digests.map((d) => d.title)
      expect(await titles('first')).toEqual(['A'])
      expect(await titles('second')).toEqual(['B'])
      expect(await titles('missing')).toEqual([])
      expect(await titles('first')).toEqual(['A'])
    })

    it('does not see a change that keeps the same mtime and size (documents the cache key)', async () => {
      const path = await digest('one.md', ['title: Same'])
      const reader = createDigestReader()
      await utimes(path, 1_700_000_000, 1_700_000_000)
      await reader.read(root)
      // Same size, same mtime restored: the cache key is unchanged, so the old parse is served.
      await writeFile(path, '---\ntitle: Samf\n---\n')
      await utimes(path, 1_700_000_000, 1_700_000_000)
      expect((await stat(path)).size).toBe(Buffer.byteLength('---\ntitle: Same\n---\n'))
      expect(first((await reader.read(root)).digests).title).toBe('Same')
    })
  })
})
