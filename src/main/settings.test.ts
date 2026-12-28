import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTO_FETCH_MINUTES,
  DEFAULT_LONG_LIVED_NAMES,
  DEFAULT_SCAN_DEPTH,
  DEFAULT_SCAN_EXCLUDE,
  MAX_DAYS,
  MAX_LONG_LIVED,
  MAX_SCAN_DEPTH,
  MAX_SCAN_EXCLUDE,
  MAX_SCAN_FOLDERS,
  type AutoFetchMinutes,
  type BranchRules,
  type OpenApplications,
  type ScanOptions
} from '@shared/settings'
import { createSettingsStore, parseSettings, SettingsRejectedError, type ParsedSettings } from './settings'

// The real file system; `rename` is a spy so that one test can make it fail.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

const HOME = '/Users/alex'

const RULES: BranchRules = {
  longLivedNames: [...DEFAULT_LONG_LIVED_NAMES],
  longLivedPrefixes: ['release/'],
  staleDays: 60,
  recentDays: 3
}

const APPLICATIONS: OpenApplications = { editorApp: 'Visual Studio Code', terminalApp: 'iTerm' }

/** Names and prefixes that neither list accepts. */
const NOT_BRANCH_TEXT: unknown[] = [
  '',
  'a b',
  'a\tb',
  'a\u00a0b',
  'a\0b',
  'a\u007fb',
  'a~1',
  'a^',
  'a:b',
  'a?',
  'rel-*',
  'a[0]',
  'a\\b',
  'a..b',
  '-a',
  '/a',
  'a'.repeat(256),
  3,
  null
]

const DEFAULTS: ParsedSettings = {
  folders: null,
  maxDepth: DEFAULT_SCAN_DEPTH,
  exclude: [...DEFAULT_SCAN_EXCLUDE],
  knowledgeFolder: '/Users/alex/dev/knowledge',
  branches: RULES,
  autoFetchMinutes: 0,
  applications: APPLICATIONS,
  warnings: []
}

const names = (count: number, prefix = ''): string[] => Array.from({ length: count }, (_, i) => `${prefix}n${i}`)

describe('parseSettings', () => {
  const parse = (content: Record<string, unknown>): ParsedSettings => parseSettings(content, HOME)

  it('gives the defaults without a file and for an empty object', () => {
    expect(parseSettings(undefined, HOME)).toEqual(DEFAULTS)
    expect(parse({})).toEqual(DEFAULTS)
    expect(parse({ scan: {}, branches: {}, other: 'Zed' })).toEqual(DEFAULTS)
  })

  it('gives the defaults and a warning when the file is not a JSON object', () => {
    expect(parseSettings(null, HOME)).toEqual({ ...DEFAULTS, warnings: ['invalid-json'] })
  })

  it('gives a copy of the default skipped names', () => {
    expect(parse({}).exclude).not.toBe(DEFAULT_SCAN_EXCLUDE)
  })

  it('reads every setting', () => {
    expect(
      parse({
        scan: { folders: ['~/dev', '/Volumes/work/repos'], maxDepth: 3, exclude: ['old'] },
        knowledgeFolder: '~/notes',
        branches: { longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'], staleDays: 0, recentDays: 3650 },
        autoFetchMinutes: 60,
        editorApp: 'Zed',
        terminalApp: 'Ghostty'
      })
    ).toEqual({
      folders: ['/Users/alex/dev', '/Volumes/work/repos'],
      maxDepth: 3,
      exclude: ['old'],
      knowledgeFolder: '/Users/alex/notes',
      branches: { longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'], staleDays: 0, recentDays: 3650 },
      autoFetchMinutes: 60,
      applications: { editorApp: 'Zed', terminalApp: 'Ghostty' },
      warnings: []
    })
  })

  describe('scan.folders', () => {
    const folders = (value: unknown): Pick<ParsedSettings, 'folders' | 'warnings'> => {
      const { folders, warnings } = parse({ scan: { folders: value } })
      return { folders, warnings }
    }

    it('expands ~, normalizes and drops duplicates, the first wins', () => {
      expect(folders(['~', '~/dev/', '/b/../a/', '/Users/alex/dev', '/a'])).toEqual({
        folders: ['/Users/alex', '/Users/alex/dev', '/a'],
        warnings: []
      })
    })

    it('keeps an empty list', () => {
      expect(folders([])).toEqual({ folders: [], warnings: [] })
    })

    it('drops invalid entries with one warning', () => {
      expect(folders(['dev', '', 3, null, '~bob/dev', '/nul\0', '/ok'])).toEqual({
        folders: ['/ok'],
        warnings: ['invalid-folder']
      })
    })

    it('drops the entries past the limit, counted without duplicates', () => {
      const max = names(MAX_SCAN_FOLDERS, '/')
      expect(folders([...max, '/n0'])).toEqual({ folders: max, warnings: [] })
      expect(folders([...max, '/one-more'])).toEqual({ folders: max, warnings: ['invalid-folder'] })
    })

    it.each([['/a'], [null], [{}]])('treats %j as absent, with a warning', (value) => {
      expect(folders(value)).toEqual({ folders: null, warnings: ['invalid-folder'] })
    })
  })

  it.each([[null], ['x'], [[]], [3]])('treats scan = %j as absent, with one warning', (scan) => {
    expect(parse({ scan })).toEqual({ ...DEFAULTS, warnings: ['invalid-folder'] })
  })

  it.each([[0], [MAX_SCAN_DEPTH + 1], [2.5], ['5'], [null]])('replaces the invalid depth %j', (maxDepth) => {
    expect(parse({ scan: { maxDepth } })).toEqual({ ...DEFAULTS, warnings: ['invalid-depth'] })
  })

  describe('scan.exclude', () => {
    const exclude = (value: unknown): Pick<ParsedSettings, 'exclude' | 'warnings'> => {
      const { exclude, warnings } = parse({ scan: { exclude: value } })
      return { exclude, warnings }
    }

    it('keeps an empty list: nothing is skipped', () => {
      expect(exclude([])).toEqual({ exclude: [], warnings: [] })
    })

    it('drops duplicates silently', () => {
      expect(exclude(['b', 'a', 'b'])).toEqual({ exclude: ['b', 'a'], warnings: [] })
    })

    it('drops invalid names with one warning', () => {
      expect(exclude(['a/b', 'ok', 3, ''])).toEqual({ exclude: ['ok'], warnings: ['invalid-exclude'] })
    })

    it('drops the names past the limit with a warning', () => {
      const max = names(MAX_SCAN_EXCLUDE)
      expect(exclude([...max, 'n0'])).toEqual({ exclude: max, warnings: [] })
      expect(exclude([...max, 'one-more'])).toEqual({ exclude: max, warnings: ['invalid-exclude'] })
    })

    it.each([['archive'], [null], [{}]])('replaces %j, which is not a list, with the default', (value) => {
      expect(exclude(value)).toEqual({ exclude: [...DEFAULT_SCAN_EXCLUDE], warnings: ['invalid-exclude'] })
    })
  })

  it('normalizes the knowledge folder', () => {
    expect(parse({ knowledgeFolder: '/notes/' }).knowledgeFolder).toBe('/notes')
  })

  it.each([['notes'], [''], [null], [3], ['/a\0']])('replaces the invalid knowledge folder %j', (knowledgeFolder) => {
    expect(parse({ knowledgeFolder })).toEqual({ ...DEFAULTS, warnings: ['invalid-knowledge-folder'] })
  })

  describe.each(['longLivedNames', 'longLivedPrefixes'] as const)('branches.%s', (key) => {
    const list = (value: unknown): { list: string[]; warnings: ParsedSettings['warnings'] } => {
      const { branches, warnings } = parse({ branches: { [key]: value } })
      return { list: branches[key], warnings }
    }

    it('replaces the default list, an empty one included', () => {
      expect(list(['trunk'])).toEqual({ list: ['trunk'], warnings: [] })
      expect(list([])).toEqual({ list: [], warnings: [] })
    })

    it('drops duplicates silently', () => {
      expect(list(['b', 'a', 'b'])).toEqual({ list: ['b', 'a'], warnings: [] })
    })

    it.each(NOT_BRANCH_TEXT)('drops %j with a warning', (entry) => {
      expect(list(['ok', entry])).toEqual({ list: ['ok'], warnings: ['invalid-long-lived'] })
    })

    it('drops the entries past the limit with a warning', () => {
      const max = names(MAX_LONG_LIVED)
      expect(list([...max, 'n0'])).toEqual({ list: max, warnings: [] })
      expect(list([...max, 'one-more'])).toEqual({ list: max, warnings: ['invalid-long-lived'] })
    })

    it.each([['main'], [null], [{}]])('replaces %j, which is not a list, with the default', (value) => {
      expect(list(value)).toEqual({ list: RULES[key], warnings: ['invalid-long-lived'] })
    })
  })

  it('allows a prefix to end with a slash, not a name', () => {
    const { branches, warnings } = parse({ branches: { longLivedNames: ['a/', 'a/b'], longLivedPrefixes: ['a/'] } })
    expect(branches).toMatchObject({ longLivedNames: ['a/b'], longLivedPrefixes: ['a/'] })
    expect(warnings).toEqual(['invalid-long-lived'])
  })

  it.each(['staleDays', 'recentDays'] as const)('replaces each invalid branches.%s with the default', (key) => {
    for (const days of [-1, MAX_DAYS + 1, 2.5, '5', null]) {
      expect(parse({ branches: { [key]: days } })).toEqual({ ...DEFAULTS, warnings: ['invalid-days'] })
    }
  })

  it('gives one warning for several invalid days', () => {
    expect(parse({ branches: { staleDays: -1, recentDays: -1 } }).warnings).toEqual(['invalid-days'])
  })

  it.each([[null], ['x'], [[]], [3]])('treats branches = %j as absent, with one warning', (branches) => {
    expect(parse({ branches })).toEqual({ ...DEFAULTS, warnings: ['invalid-long-lived'] })
  })

  it.each(['editorApp', 'terminalApp'] as const)('replaces each invalid %s with the default', (key) => {
    for (const app of ['', '/Applications/Zed.app', '-a', 'x;rm', null, 3]) {
      expect(parse({ [key]: app })).toEqual({ ...DEFAULTS, warnings: ['invalid-application'] })
    }
  })

  it('lists one warning per kind, in the order of the union', () => {
    expect(
      parse({
        autoFetchMinutes: 7,
        editorApp: '/x',
        terminalApp: '/y',
        branches: { staleDays: -1, longLivedNames: ['a b'] },
        knowledgeFolder: 'x',
        scan: { exclude: ['/', '..'], maxDepth: 0, folders: ['x', 'y'] }
      }).warnings
    ).toEqual([
      'invalid-folder',
      'invalid-depth',
      'invalid-exclude',
      'invalid-knowledge-folder',
      'invalid-long-lived',
      'invalid-days',
      'invalid-auto-fetch',
      'invalid-application'
    ])
  })

  it('reads each interval of the automatic fetch, and ignores any other value', () => {
    for (const minutes of AUTO_FETCH_MINUTES) {
      expect(parse({ autoFetchMinutes: minutes })).toEqual({ ...DEFAULTS, autoFetchMinutes: minutes })
    }
    for (const minutes of [1, -15, 15.5, '30', null, true, [30]]) {
      expect(parse({ autoFetchMinutes: minutes })).toEqual({ ...DEFAULTS, warnings: ['invalid-auto-fetch'] })
    }
  })
})

describe('settings store', () => {
  let home: string
  let file: string

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'cockpit-settings-'))
    file = join(home, 'settings.json')
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  const store = () => createSettingsStore({ file, home })
  const writeJson = (value: unknown): Promise<void> => writeFile(file, JSON.stringify(value))
  const readJson = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

  describe('load', () => {
    it('uses ~/dev when it exists and the file is absent, and does not create the file', async () => {
      await mkdir(join(home, 'dev'))
      expect(await store().load()).toEqual({
        folders: [join(home, 'dev')],
        foldersFromFile: false,
        maxDepth: DEFAULT_SCAN_DEPTH,
        exclude: [...DEFAULT_SCAN_EXCLUDE],
        knowledgeFolder: join(home, 'dev', 'knowledge'),
        branches: RULES,
        autoFetchMinutes: 0,
        applications: APPLICATIONS,
        warnings: []
      })
      expect(await readdir(home)).toEqual(['dev'])
    })

    it('has no folder when ~/dev is missing or is a file', async () => {
      expect(await store().load()).toMatchObject({ folders: [], foldersFromFile: false, warnings: [] })
      await writeFile(join(home, 'dev'), '')
      expect(await store().load()).toMatchObject({ folders: [], foldersFromFile: false, warnings: [] })
    })

    it('asks the injected isDirectory about the default folder only', async () => {
      const asked: string[] = []
      const isDirectory = async (path: string): Promise<boolean> => {
        asked.push(path)
        return true
      }
      const injected = createSettingsStore({ file, home, isDirectory })
      expect((await injected.load()).folders).toEqual([join(home, 'dev')])
      await writeJson({ scan: { folders: ['/missing'] } })
      expect(await injected.load()).toMatchObject({ folders: ['/missing'], foldersFromFile: true })
      expect(asked).toEqual([join(home, 'dev')])
    })

    it('does not fall back to the default folder for an empty list', async () => {
      await mkdir(join(home, 'dev'))
      await writeJson({ scan: { folders: [] } })
      expect(await store().load()).toMatchObject({ folders: [], foldersFromFile: true })
    })

    it('falls back to the default folder when scan.folders is not a list', async () => {
      await mkdir(join(home, 'dev'))
      await writeJson({ scan: { folders: '/a' } })
      expect(await store().load()).toMatchObject({
        folders: [join(home, 'dev')],
        foldersFromFile: false,
        warnings: ['invalid-folder']
      })
    })

    it.each(['{"scan": ', '', '[]', '"text"', 'null'])('warns about the content %j', async (text) => {
      await writeFile(file, text)
      expect(await store().load()).toMatchObject({ foldersFromFile: false, warnings: ['invalid-json'] })
    })

    it('gives the defaults without a warning when the file cannot be read', async () => {
      await mkdir(file)
      expect(await store().load()).toMatchObject({ foldersFromFile: false, warnings: [] })
    })
  })

  describe('changes', () => {
    it('writes the folders normalized and without duplicates, and resolves with the settings', async () => {
      const result = await store().setFolders(['/b/', '/a', '/b'])
      expect(await readJson()).toEqual({ scan: { folders: ['/b', '/a'] } })
      expect(result).toMatchObject({ folders: ['/b', '/a'], foldersFromFile: true, warnings: [] })
      expect(result).toEqual(await store().load())
    })

    it('writes an empty list of folders', async () => {
      await mkdir(join(home, 'dev'))
      expect(await store().setFolders([])).toMatchObject({ folders: [], foldersFromFile: true })
      expect(await readJson()).toEqual({ scan: { folders: [] } })
    })

    it('writes the scan options without duplicate names', async () => {
      const result = await store().setScanOptions({ maxDepth: 2, exclude: ['x', 'y', 'x'] })
      expect(await readJson()).toEqual({ scan: { maxDepth: 2, exclude: ['x', 'y'] } })
      expect(result).toMatchObject({ maxDepth: 2, exclude: ['x', 'y'], foldersFromFile: false })
    })

    it('writes the knowledge folder', async () => {
      expect((await store().setKnowledgeFolder('/notes/')).knowledgeFolder).toBe('/notes')
      expect(await readJson()).toEqual({ knowledgeFolder: '/notes' })
    })

    it('keeps every other key, at the top level and inside scan', async () => {
      const before = {
        editorApp: 'Zed',
        terminalApp: 'Ghostty',
        scan: { note: { a: 1 }, folders: ['~/dev'], maxDepth: 99, exclude: ['old'] },
        knowledgeFolder: 'not absolute'
      }
      await writeJson(before)
      await store().setFolders(['/a'])
      expect(await readJson()).toEqual({ ...before, scan: { ...before.scan, folders: ['/a'] } })
      await store().setScanOptions({ maxDepth: 4, exclude: [] })
      const scan = { note: { a: 1 }, folders: ['/a'], maxDepth: 4, exclude: [] }
      expect(await readJson()).toEqual({ ...before, scan })
      await store().setKnowledgeFolder('/k')
      expect(await readJson()).toEqual({ ...before, scan, knowledgeFolder: '/k' })
    })

    it('writes the branch rules without duplicates, empty lists included', async () => {
      const result = await store().setBranchRules({
        longLivedNames: ['trunk', 'next', 'trunk'],
        longLivedPrefixes: [],
        staleDays: 0,
        recentDays: MAX_DAYS
      })
      const branches = { longLivedNames: ['trunk', 'next'], longLivedPrefixes: [], staleDays: 0, recentDays: MAX_DAYS }
      expect(await readJson()).toEqual({ branches })
      expect(result.branches).toEqual(branches)
      expect(result).toEqual(await store().load())
    })

    it('writes the interval of the automatic fetch and keeps every other key', async () => {
      await writeJson({ other: 1, editorApp: 'Zed' })
      expect((await store().setAutoFetchMinutes(30)).autoFetchMinutes).toBe(30)
      expect(await readJson()).toEqual({ other: 1, editorApp: 'Zed', autoFetchMinutes: 30 })
      await expect(store().setAutoFetchMinutes(1 as AutoFetchMinutes)).rejects.toThrow(SettingsRejectedError)
      expect(await readJson()).toEqual({ other: 1, editorApp: 'Zed', autoFetchMinutes: 30 })
    })

    it('writes the applications', async () => {
      const applications = { editorApp: 'Zed', terminalApp: 'Ghostty' }
      expect((await store().setApplications(applications)).applications).toEqual(applications)
      expect(await readJson()).toEqual(applications)
    })

    it('keeps every other key when the branch rules or the applications change', async () => {
      const before = {
        other: true,
        scan: { folders: ['/a'] },
        branches: { note: 'mine', staleDays: -1 },
        editorApp: '/not/a/name'
      }
      await writeJson(before)
      await store().setBranchRules(RULES)
      expect(await readJson()).toEqual({ ...before, branches: { note: 'mine', ...RULES } })
      await store().setApplications(APPLICATIONS)
      expect(await readJson()).toEqual({ ...before, branches: { note: 'mine', ...RULES }, ...APPLICATIONS })
    })

    it('rejects every invalid branch rule and application, and writes nothing', async () => {
      const s = store()
      const rules = (change: Record<string, unknown>) => s.setBranchRules({ ...RULES, ...change } as BranchRules)
      const applications = (change: Record<string, unknown>) =>
        s.setApplications({ ...APPLICATIONS, ...change } as OpenApplications)
      const refused = [
        s.setBranchRules(null as unknown as BranchRules),
        s.setApplications(null as unknown as OpenApplications),
        ...NOT_BRANCH_TEXT.flatMap((entry) => [
          rules({ longLivedNames: ['ok', entry] }),
          rules({ longLivedPrefixes: ['ok', entry] })
        ]),
        rules({ longLivedNames: ['a/'] }),
        ...['longLivedNames', 'longLivedPrefixes'].flatMap((key) => [
          rules({ [key]: null }),
          rules({ [key]: new Array<string>(1) }),
          rules({ [key]: names(MAX_LONG_LIVED + 1) })
        ]),
        ...['staleDays', 'recentDays'].flatMap((key) =>
          [-1, MAX_DAYS + 1, 2.5, NaN, '5', undefined].map((days) => rules({ [key]: days }))
        ),
        ...['editorApp', 'terminalApp'].flatMap((key) =>
          ['', '/Applications/Zed.app', '-a', 'x;rm', undefined].map((app) => applications({ [key]: app }))
        )
      ]
      for (const result of await Promise.allSettled(refused)) {
        expect(result).toMatchObject({ status: 'rejected', reason: { name: 'SettingsRejectedError' } })
      }
      expect(await readdir(home)).toEqual([])
    })

    it('keeps what something else wrote between two changes of the same store', async () => {
      const s = store()
      await s.setFolders(['/a'])
      await writeJson({ ...((await readJson()) as object), editorApp: 'Zed' })
      await s.setKnowledgeFolder('/k')
      expect(await readJson()).toEqual({ scan: { folders: ['/a'] }, editorApp: 'Zed', knowledgeFolder: '/k' })
    })

    it('replaces the file instead of writing into it', async () => {
      await writeJson({ editorApp: 'Zed' })
      const old = join(home, 'old.json')
      await link(file, old)
      await store().setKnowledgeFolder('/k')
      expect(await readFile(old, 'utf8')).toBe('{"editorApp":"Zed"}')
      expect(await readJson()).toEqual({ editorApp: 'Zed', knowledgeFolder: '/k' })
    })

    it('leaves the old content and no temporary file when the write fails, then accepts the next change', async () => {
      await writeJson({ editorApp: 'Zed' })
      const s = store()
      vi.mocked(rename).mockRejectedValueOnce(new Error('disk trouble'))
      await expect(s.setKnowledgeFolder('/k')).rejects.toThrow('disk trouble')
      expect(await readJson()).toEqual({ editorApp: 'Zed' })
      expect(await readdir(home)).toEqual(['settings.json'])
      await s.setKnowledgeFolder('/k')
      expect(await readJson()).toEqual({ editorApp: 'Zed', knowledgeFolder: '/k' })
    })

    it('writes to the target of a symbolic link and keeps the link', async () => {
      const target = join(home, 'dotfiles', 'cockpit.json')
      await mkdir(join(home, 'dotfiles'))
      await writeFile(target, '{"editorApp":"Zed"}')
      await symlink(target, file)
      await store().setKnowledgeFolder('/k')
      expect(await readlink(file)).toBe(target)
      expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ editorApp: 'Zed', knowledgeFolder: '/k' })
      expect(await readdir(join(home, 'dotfiles'))).toEqual(['cockpit.json'])
    })

    it('replaces a dangling link with the file', async () => {
      await symlink(join(home, 'nowhere.json'), file)
      await store().setKnowledgeFolder('/k')
      expect((await lstat(file)).isSymbolicLink()).toBe(false)
      expect(await readJson()).toEqual({ knowledgeFolder: '/k' })
    })

    it('accepts the maximum depth', async () => {
      expect((await store().setScanOptions({ maxDepth: MAX_SCAN_DEPTH, exclude: [] })).maxDepth).toBe(MAX_SCAN_DEPTH)
    })

    it('replaces a scan that is not an object', async () => {
      await writeJson({ editorApp: 'Zed', scan: ['x'] })
      await store().setFolders(['/a'])
      expect(await readJson()).toEqual({ editorApp: 'Zed', scan: { folders: ['/a'] } })
    })

    it('creates the folder, indents by two spaces, ends with a newline and leaves no temporary file', async () => {
      file = join(home, 'nested', 'deep', 'settings.json')
      await store().setKnowledgeFolder('/k')
      expect(await readFile(file, 'utf8')).toBe('{\n  "knowledgeFolder": "/k"\n}\n')
      expect(await readdir(join(home, 'nested', 'deep'))).toEqual(['settings.json'])
    })

    it('makes the file readable by the owner only', async () => {
      await writeJson({})
      await chmod(file, 0o644)
      await store().setFolders([])
      expect((await stat(file)).mode & 0o777).toBe(0o600)
    })

    it.each(['{"scan": ', '', '[]', 'null'])('never overwrites the content %j', async (text) => {
      await writeFile(file, text)
      const s = store()
      await expect(s.setFolders(['/a'])).rejects.toThrow(/not valid JSON/)
      await expect(s.setScanOptions({ maxDepth: 2, exclude: [] })).rejects.toThrow(SettingsRejectedError)
      await expect(s.setKnowledgeFolder('/k')).rejects.toThrow(SettingsRejectedError)
      expect(await readFile(file, 'utf8')).toBe(text)
      expect(await readdir(home)).toEqual(['settings.json'])
    })

    it('rejects when the file exists but cannot be read', async () => {
      await mkdir(file)
      await expect(store().setFolders(['/a'])).rejects.toThrow(SettingsRejectedError)
    })

    it('keeps every change asked for without waiting', async () => {
      const s = store()
      const results = await Promise.all([
        s.setFolders(['/a']),
        s.setScanOptions({ maxDepth: 2, exclude: ['x'] }),
        s.setKnowledgeFolder('/k')
      ])
      expect(await readJson()).toEqual({
        scan: { folders: ['/a'], maxDepth: 2, exclude: ['x'] },
        knowledgeFolder: '/k'
      })
      expect(results[2]).toMatchObject({ folders: ['/a'], maxDepth: 2, knowledgeFolder: '/k' })
    })

    it('still accepts a change after one that failed', async () => {
      await writeFile(file, 'broken')
      const s = store()
      await expect(s.setFolders(['/a'])).rejects.toThrow(SettingsRejectedError)
      await rm(file)
      expect((await s.setFolders(['/b'])).folders).toEqual(['/b'])
    })

    it('rejects invalid input and writes nothing', async () => {
      const s = store()
      const refused = [
        s.setFolders(['/ok', 'relative']),
        s.setFolders(['~/dev']),
        s.setFolders(['/nul\0']),
        s.setFolders(names(MAX_SCAN_FOLDERS + 1, '/')),
        s.setFolders(null as unknown as string[]),
        s.setFolders('/a' as unknown as string[]),
        s.setFolders(new Array<string>(1)),
        s.setScanOptions(null as unknown as ScanOptions),
        s.setScanOptions(undefined as unknown as ScanOptions),
        s.setScanOptions({ maxDepth: 2, exclude: null as unknown as string[] }),
        s.setScanOptions({ maxDepth: 2, exclude: new Array<string>(1) }),
        s.setScanOptions({ maxDepth: 0, exclude: [] }),
        s.setScanOptions({ maxDepth: MAX_SCAN_DEPTH + 1, exclude: [] }),
        s.setScanOptions({ maxDepth: 2, exclude: ['ok', 'a/b'] }),
        s.setScanOptions({ maxDepth: 2, exclude: names(MAX_SCAN_EXCLUDE + 1) }),
        s.setKnowledgeFolder('notes'),
        s.setKnowledgeFolder('~/notes'),
        s.setKnowledgeFolder('/nul\0')
      ]
      for (const result of await Promise.allSettled(refused)) {
        expect(result).toMatchObject({ status: 'rejected', reason: { name: 'SettingsRejectedError' } })
      }
      expect(await readdir(home)).toEqual([])
    })

    it('counts the limits without duplicates', async () => {
      const folders = names(MAX_SCAN_FOLDERS, '/')
      const exclude = names(MAX_SCAN_EXCLUDE)
      const s = store()
      expect((await s.setFolders([...folders, '/n0/'])).folders).toEqual(folders)
      expect((await s.setScanOptions({ maxDepth: 1, exclude: [...exclude, 'n0'] })).exclude).toEqual(exclude)
    })
  })
})
