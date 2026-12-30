import { describe, expect, it, vi } from 'vitest'
import { MAX_DELETIONS } from '@shared/deletion'
import { CHANNELS } from '@shared/ipc'
import { MAX_LONG_LIVED, MAX_SCAN_EXCLUDE } from '@shared/settings'
import { MAX_SKILL_DELETIONS } from '@shared/skill-deletion'
import { MAX_SKILL_UPDATES } from '@shared/skill-updates'
import type { Cockpit } from './cockpit'
import {
  isFromMainFrame,
  parseDigestTarget,
  parseDiscussAction,
  parseOptionalProjectId,
  parseApplications,
  parseBranchRules,
  parseScanOptions,
  parseTarget,
  parseText,
  registerIpc
} from './ipc'
import type { Opener } from './open'
import type { SettingsActions } from './settings-actions'

describe('argument validation', () => {
  it('accepts non-empty strings only', () => {
    expect(parseText('a', 'x')).toBe('a')
    expect(() => parseText('', 'x')).toThrow(TypeError)
    expect(() => parseText(3, 'x')).toThrow(TypeError)
    expect(() => parseText({}, 'x')).toThrow(TypeError)
    expect(() => parseText('a'.repeat(5000), 'x')).toThrow(TypeError)
  })

  it('treats a missing project id as the whole perimeter', () => {
    expect(parseOptionalProjectId(undefined)).toBeUndefined()
    expect(parseOptionalProjectId(null)).toBeUndefined()
    expect(parseOptionalProjectId('/dev/a')).toBe('/dev/a')
    expect(() => parseOptionalProjectId(5)).toThrow(TypeError)
  })

  it('accepts the three targets only', () => {
    expect(parseTarget('editor')).toBe('editor')
    expect(parseTarget('terminal')).toBe('terminal')
    expect(parseTarget('finder')).toBe('finder')
    expect(() => parseTarget('shell')).toThrow(TypeError)
    expect(() => parseTarget(undefined)).toThrow(TypeError)
  })
})

describe('parseDiscussAction', () => {
  it('accepts open and copy only', () => {
    expect(parseDiscussAction('open')).toBe('open')
    expect(parseDiscussAction('copy')).toBe('copy')
    for (const bad of ['send', '', undefined, null, 1, {}]) {
      expect(() => parseDiscussAction(bad)).toThrow(TypeError)
    }
  })
})

describe('parseDigestTarget', () => {
  it('accepts editor and finder only', () => {
    expect(parseDigestTarget('editor')).toBe('editor')
    expect(parseDigestTarget('finder')).toBe('finder')
    for (const bad of ['terminal', '', 'Editor', undefined, null, 1, {}]) {
      expect(() => parseDigestTarget(bad)).toThrow(TypeError)
    }
  })
})

describe('parseScanOptions', () => {
  it('gives a fresh object with the two fields only', () => {
    const value = { maxDepth: 3, exclude: ['archive'], folders: ['/etc'] }
    const parsed = parseScanOptions(value)
    expect(parsed).toEqual({ maxDepth: 3, exclude: ['archive'] })
    expect(parsed.exclude).not.toBe(value.exclude)
    expect(parseScanOptions({ maxDepth: 1, exclude: [] })).toEqual({ maxDepth: 1, exclude: [] })
  })

  it('accepts the longest list and the longest name', () => {
    const exclude = Array.from({ length: MAX_SCAN_EXCLUDE }, () => 'a'.repeat(255))
    expect(parseScanOptions({ maxDepth: 1, exclude }).exclude).toEqual(exclude)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'x'],
    ['an array', [3, []]],
    ['an array that carries the fields', Object.assign([], { maxDepth: 3, exclude: [] })],
    ['no depth', { exclude: [] }],
    ['a depth that is a string', { maxDepth: '3', exclude: [] }],
    ['a depth that is not a number', { maxDepth: NaN, exclude: [] }],
    ['an infinite depth', { maxDepth: Infinity, exclude: [] }],
    ['no list', { maxDepth: 3 }],
    ['a list that is an object', { maxDepth: 3, exclude: { length: 0 } }],
    ['a name that is not a string', { maxDepth: 3, exclude: ['a', 1] }],
    ['a list with a hole', { maxDepth: 3, exclude: Object.assign(new Array(2), { 0: 'a' }) }],
    ['a name that is too long', { maxDepth: 3, exclude: ['a'.repeat(256)] }],
    ['a list that is too long', { maxDepth: 3, exclude: new Array(MAX_SCAN_EXCLUDE + 1).fill('a') }]
  ])('rejects %s', (_name, value) => {
    expect(() => parseScanOptions(value)).toThrow(TypeError)
  })
})

describe('parseBranchRules', () => {
  const rules = { longLivedNames: ['main'], longLivedPrefixes: ['release/'], staleDays: 60, recentDays: 3 }

  it('gives a fresh object with the four fields only', () => {
    const parsed = parseBranchRules({ ...rules, file: '/etc' })
    expect(parsed).toEqual(rules)
    expect(parsed.longLivedNames).not.toBe(rules.longLivedNames)
    expect(parsed.longLivedPrefixes).not.toBe(rules.longLivedPrefixes)
  })

  it('accepts the longest lists', () => {
    const list = Array.from({ length: MAX_LONG_LIVED }, () => 'a'.repeat(255))
    expect(parseBranchRules({ ...rules, longLivedNames: list, longLivedPrefixes: list }).longLivedNames).toEqual(list)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an array', Object.assign([], rules)],
    ['no names', { ...rules, longLivedNames: undefined }],
    ['prefixes that are not a list', { ...rules, longLivedPrefixes: 'release/' }],
    ['a name that is not a string', { ...rules, longLivedNames: [1] }],
    ['a list with a hole', { ...rules, longLivedPrefixes: new Array(1) }],
    ['a name that is too long', { ...rules, longLivedNames: ['a'.repeat(256)] }],
    ['a list that is too long', { ...rules, longLivedNames: new Array(MAX_LONG_LIVED + 1).fill('a') }],
    ['days that are a string', { ...rules, staleDays: '60' }],
    ['days that are not a number', { ...rules, recentDays: NaN }]
  ])('rejects %s', (_name, value) => {
    expect(() => parseBranchRules(value)).toThrow(TypeError)
  })
})

describe('parseApplications', () => {
  it('gives the two names only', () => {
    expect(parseApplications({ editorApp: 'Zed', terminalApp: '', other: 1 })).toEqual({
      editorApp: 'Zed',
      terminalApp: ''
    })
  })

  it.each([
    ['undefined', undefined],
    ['an array', []],
    ['no editor', { terminalApp: 'iTerm' }],
    ['a terminal that is not a string', { editorApp: 'Zed', terminalApp: 1 }],
    ['a name that is too long', { editorApp: 'a'.repeat(4097), terminalApp: 'iTerm' }]
  ])('rejects %s', (_name, value) => {
    expect(() => parseApplications(value)).toThrow(TypeError)
  })
})

describe('isFromMainFrame', () => {
  const mainFrame = { name: 'main' }
  const contents = { mainFrame }

  it('trusts the top frame of the window', () => {
    expect(isFromMainFrame({ sender: contents, senderFrame: mainFrame }, contents)).toBe(true)
  })

  it('rejects a subframe, a destroyed frame, another window and a missing window', () => {
    expect(isFromMainFrame({ sender: contents, senderFrame: { name: 'sub' } }, contents)).toBe(false)
    expect(isFromMainFrame({ sender: contents, senderFrame: null }, contents)).toBe(false)
    expect(isFromMainFrame({ sender: contents, senderFrame: undefined }, { mainFrame: undefined })).toBe(false)
    expect(isFromMainFrame({ sender: { mainFrame }, senderFrame: mainFrame }, contents)).toBe(false)
    expect(isFromMainFrame({ sender: contents, senderFrame: mainFrame }, null)).toBe(false)
  })
})

describe('registerIpc', () => {
  function setup(trusted = true) {
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>()
    const ipcMain = { handle: vi.fn((channel: string, handler: (event: never, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    }) }
    const cockpit = {
      getSnapshot: vi.fn(() => 'snapshot'),
      refreshLocal: vi.fn().mockResolvedValue(undefined),
      refreshNetwork: vi.fn().mockResolvedValue(undefined),
      getGraph: vi.fn().mockResolvedValue('graph'),
      keepAsReference: vi.fn().mockResolvedValue(undefined),
      stopKeeping: vi.fn().mockResolvedValue(undefined),
      countLostCommits: vi.fn().mockResolvedValue('lost'),
      deleteBranches: vi.fn().mockResolvedValue('deletions'),
      inspectWorktrees: vi.fn().mockResolvedValue('inspections'),
      deleteWorktrees: vi.fn().mockResolvedValue('worktree deletions'),
      snoozeSession: vi.fn().mockResolvedValue(undefined),
      unsnoozeSession: vi.fn().mockResolvedValue(undefined)
    }
    const opener = {
      openSession: vi.fn().mockResolvedValue(undefined),
      openPath: vi.fn().mockResolvedValue(undefined),
      openMergeRequest: vi.fn().mockResolvedValue(undefined),
      openIssue: vi.fn().mockResolvedValue(undefined),
      discussCommit: vi.fn().mockResolvedValue(undefined),
      openDigest: vi.fn().mockResolvedValue(undefined),
      openDigestArtifact: vi.fn().mockResolvedValue(undefined)
    }
    const settings = {
      get: vi.fn().mockResolvedValue('settings'),
      addScanFolders: vi.fn().mockResolvedValue('added'),
      removeScanFolder: vi.fn().mockResolvedValue('removed'),
      setScanOptions: vi.fn().mockResolvedValue('set'),
      chooseKnowledgeFolder: vi.fn().mockResolvedValue('chosen'),
      setBranchRules: vi.fn().mockResolvedValue('rules'),
      setAutoFetchMinutes: vi.fn().mockResolvedValue('minutes'),
      setApplications: vi.fn().mockResolvedValue('applications'),
      showSettingsFile: vi.fn().mockResolvedValue(undefined)
    }
    const readSkills = vi.fn().mockResolvedValue('skills')
    const skillUpdates = {
      check: vi.fn().mockResolvedValue('updates'),
      updateSkills: vi.fn().mockResolvedValue('updated')
    }
    const skillDeleter = { deleteSkills: vi.fn().mockResolvedValue('deleted') }
    registerIpc({
      ipcMain: ipcMain as never,
      cockpit: cockpit as unknown as Cockpit,
      opener: opener as Opener,
      settings: settings as SettingsActions,
      readSkills,
      skillDeleter,
      skillUpdates,
      isTrustedSender: () => trusted
    })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({} as never, ...args)
    return { handlers, cockpit, opener, settings, readSkills, skillDeleter, skillUpdates, call }
  }

  it('registers one handler per invokable channel', () => {
    const { handlers } = setup()
    const invokable = Object.values(CHANNELS).filter((c) => c !== CHANNELS.snapshot)
    expect([...handlers.keys()].sort()).toEqual([...invokable].sort())
  })

  it('forwards validated arguments', async () => {
    const { cockpit, opener, readSkills, skillUpdates, call } = setup()
    expect(call(CHANNELS.getSnapshot)).toBe('snapshot')
    expect(await call(CHANNELS.getSkills, 'ignored')).toBe('skills')
    expect(readSkills).toHaveBeenCalledWith()
    expect(await call(CHANNELS.checkSkillUpdates, 'ignored')).toBe('updates')
    expect(skillUpdates.check).toHaveBeenCalledWith()
    await call(CHANNELS.refreshLocal)
    expect(cockpit.refreshLocal).toHaveBeenCalledWith(undefined)
    await call(CHANNELS.refreshNetwork, '/dev/a')
    expect(cockpit.refreshNetwork).toHaveBeenCalledWith('/dev/a')
    await call(CHANNELS.getGraph, '/dev/a')
    expect(cockpit.getGraph).toHaveBeenLastCalledWith('/dev/a', false)
    await call(CHANNELS.getGraph, '/dev/a', true)
    expect(cockpit.getGraph).toHaveBeenLastCalledWith('/dev/a', true)
    await call(CHANNELS.openPath, '/dev/a', 'finder')
    expect(opener.openPath).toHaveBeenCalledWith('/dev/a', 'finder')
    await call(CHANNELS.discussCommit, '/dev/a', 'abc123', 'copy')
    expect(opener.discussCommit).toHaveBeenLastCalledWith('/dev/a', 'abc123', 'copy', false)
    await call(CHANNELS.discussCommit, '/dev/a', 'abc123', 'copy', true)
    expect(opener.discussCommit).toHaveBeenLastCalledWith('/dev/a', 'abc123', 'copy', true)
    await call(CHANNELS.openDigest, '/dev/knowledge/a/x.md', 'editor')
    expect(opener.openDigest).toHaveBeenCalledWith('/dev/knowledge/a/x.md', 'editor')
    await call(CHANNELS.openDigest, '/dev/knowledge/a/x.md', 'finder')
    expect(opener.openDigest).toHaveBeenLastCalledWith('/dev/knowledge/a/x.md', 'finder')
    await call(CHANNELS.openDigestArtifact, '/dev/knowledge/a/x.md')
    expect(opener.openDigestArtifact).toHaveBeenCalledWith('/dev/knowledge/a/x.md')
  })

  it('forwards the marks of the branches, also with an empty note', async () => {
    const { cockpit, call } = setup()
    await call(CHANNELS.keepAsReference, '/dev/a', 'spike', 'abc123', '')
    expect(cockpit.keepAsReference).toHaveBeenCalledWith('/dev/a', 'spike', 'abc123', '')
    const note = 'x'.repeat(4096)
    await call(CHANNELS.keepAsReference, '/dev/a', 'spike', 'abc123', note)
    expect(cockpit.keepAsReference).toHaveBeenLastCalledWith('/dev/a', 'spike', 'abc123', note)
    await call(CHANNELS.snoozeSession, 'local_1', 'week')
    expect(cockpit.snoozeSession).toHaveBeenCalledWith('local_1', 'week')
    await call(CHANNELS.unsnoozeSession, 'local_1')
    expect(cockpit.unsnoozeSession).toHaveBeenCalledWith('local_1')
    await call(CHANNELS.stopKeeping, '/dev/a', 'spike')
    expect(cockpit.stopKeeping).toHaveBeenCalledWith('/dev/a', 'spike')
  })

  it('rejects bad arguments of the marks without calling the service', () => {
    const { cockpit, call } = setup()
    for (const args of [
      [undefined, 'spike', 'abc123', ''],
      ['/dev/a', '', 'abc123', ''],
      ['/dev/a', 'spike', 7, ''],
      ['/dev/a', 'spike', 'abc123', undefined],
      ['/dev/a', 'spike', 'abc123', 7],
      ['/dev/a', 'spike', 'abc123', 'x'.repeat(4097)]
    ]) {
      expect(() => call(CHANNELS.keepAsReference, ...args)).toThrow(TypeError)
    }
    expect(() => call(CHANNELS.snoozeSession, '', 'week')).toThrow(TypeError)
    expect(() => call(CHANNELS.snoozeSession, 'local_1', 'forever')).toThrow(TypeError)
    expect(() => call(CHANNELS.unsnoozeSession, undefined)).toThrow(TypeError)
    expect(cockpit.snoozeSession).not.toHaveBeenCalled()
    expect(() => call(CHANNELS.stopKeeping, '', 'spike')).toThrow(TypeError)
    expect(() => call(CHANNELS.stopKeeping, '/dev/a', undefined)).toThrow(TypeError)
    expect(cockpit.keepAsReference).not.toHaveBeenCalled()
    expect(cockpit.stopKeeping).not.toHaveBeenCalled()
  })

  it('forwards the branches to delete with their two fields only', async () => {
    const { cockpit, call } = setup()
    const targets = [
      { branch: 'a', tip: 'abc123' },
      { branch: 'b', tip: 'def456' }
    ]
    const sent = targets.map((target) => ({ ...target, force: true }))
    expect(await call(CHANNELS.countLostCommits, '/dev/a', sent)).toBe('lost')
    expect(cockpit.countLostCommits).toHaveBeenCalledWith('/dev/a', targets)
    expect(await call(CHANNELS.deleteBranches, '/dev/a', sent)).toBe('deletions')
    expect(cockpit.deleteBranches).toHaveBeenCalledWith('/dev/a', targets)
  })

  it.each([
    ['no project', [undefined, [{ branch: 'a', tip: 'abc' }]]],
    ['no list', ['/dev/a', undefined]],
    ['an empty list', ['/dev/a', []]],
    ['a list that is too long', ['/dev/a', new Array(MAX_DELETIONS + 1).fill({ branch: 'a', tip: 'abc' })]],
    ['a list with a hole', ['/dev/a', new Array(1)]],
    ['names without a tip', ['/dev/a', ['a']]],
    ['an empty name', ['/dev/a', [{ branch: '', tip: 'abc' }]]],
    ['a tip that is not a string', ['/dev/a', [{ branch: 'a', tip: 7 }]]]
  ])('rejects a deletion with %s without calling the service', (_name, args) => {
    const { cockpit, call } = setup()
    expect(() => call(CHANNELS.countLostCommits, ...args)).toThrow(TypeError)
    expect(() => call(CHANNELS.deleteBranches, ...args)).toThrow(TypeError)
    expect(cockpit.countLostCommits).not.toHaveBeenCalled()
    expect(cockpit.deleteBranches).not.toHaveBeenCalled()
  })

  it('forwards the worktrees to inspect and to delete with their own fields only', async () => {
    const { cockpit, call } = setup()
    const ref = { projectId: '/dev/a', path: '/dev/a-wt' }
    expect(await call(CHANNELS.inspectWorktrees, [{ ...ref, force: true }])).toBe('inspections')
    expect(cockpit.inspectWorktrees).toHaveBeenCalledWith([ref])
    const branch = { branch: 'a', tip: 'abc123' }
    const sent = [
      { ...ref, state: 's1', branch: { ...branch, force: true }, force: true },
      { ...ref, state: 's2' }
    ]
    expect(await call(CHANNELS.deleteWorktrees, sent)).toBe('worktree deletions')
    expect(cockpit.deleteWorktrees).toHaveBeenCalledWith([
      { ...ref, state: 's1', branch },
      { ...ref, state: 's2', branch: null }
    ])
  })

  it.each([
    ['no list', undefined],
    ['an empty list', []],
    ['a list that is too long', new Array(MAX_DELETIONS + 1).fill({ projectId: '/a', path: '/b', state: 's' })],
    ['a list with a hole', new Array(1)],
    ['a path alone', ['/dev/a-wt']],
    ['no project', [{ path: '/b', state: 's' }]],
    ['an empty path', [{ projectId: '/a', path: '', state: 's' }]],
    ['no state', [{ projectId: '/a', path: '/b' }]],
    ['a branch without a tip', [{ projectId: '/a', path: '/b', state: 's', branch: { branch: 'x' } }]]
  ])('rejects a deletion of worktrees with %s without calling the service', (_name, targets) => {
    const { cockpit, call } = setup()
    expect(() => call(CHANNELS.deleteWorktrees, targets)).toThrow(TypeError)
    expect(cockpit.deleteWorktrees).not.toHaveBeenCalled()
  })

  it('forwards the skills to delete with their two fields only', async () => {
    const { skillDeleter, call } = setup()
    const targets = [{ folder: '/s/a', ids: ['claude:/c/a', 'codex:/s/a'] }]
    expect(await call(CHANNELS.deleteSkills, targets.map((target) => ({ ...target, force: true })))).toBe('deleted')
    expect(skillDeleter.deleteSkills).toHaveBeenCalledWith(targets)
  })

  it.each([
    ['no list', undefined],
    ['an empty list', []],
    ['a list that is too long', new Array(MAX_SKILL_DELETIONS + 1).fill({ folder: '/s/a', ids: [] })],
    ['a list with a hole', new Array(1)],
    ['paths alone', ['/s/a']],
    ['an empty folder', [{ folder: '', ids: [] }]],
    ['no ids', [{ folder: '/s/a' }]],
    ['ids with a hole', [{ folder: '/s/a', ids: new Array(1) }]]
  ])('rejects a deletion of skills with %s without calling the service', (_name, value) => {
    const { skillDeleter, call } = setup()
    expect(() => call(CHANNELS.deleteSkills, value)).toThrow(TypeError)
    expect(skillDeleter.deleteSkills).not.toHaveBeenCalled()
  })

  it('forwards an update of skills', async () => {
    const { skillUpdates, call } = setup()
    const targets = [{ folder: '/s/a', overwrite: true }, { folder: '/s/b', overwrite: false }]
    expect(await call(CHANNELS.updateSkills, targets.map((target) => ({ ...target, name: 'x' })))).toBe('updated')
    expect(skillUpdates.updateSkills).toHaveBeenCalledWith(targets)
  })

  it.each([
    ['no list', undefined],
    ['an empty list', []],
    ['a list that is too long', new Array(MAX_SKILL_UPDATES + 1).fill({ folder: '/s/a', overwrite: false })],
    ['a list with a hole', new Array(1)],
    ['paths alone', ['/s/a']],
    ['an empty folder', [{ folder: '', overwrite: false }]],
    ['no word on the changes', [{ folder: '/s/a' }]]
  ])('rejects an update of skills with %s without calling the service', (_name, value) => {
    const { skillUpdates, call } = setup()
    expect(() => call(CHANNELS.updateSkills, value)).toThrow(TypeError)
    expect(skillUpdates.updateSkills).not.toHaveBeenCalled()
  })

  it('forwards the settings channels, and never a path to add', async () => {
    const { settings, call } = setup()
    expect(await call(CHANNELS.getSettings)).toBe('settings')
    expect(await call(CHANNELS.addScanFolders, '/etc')).toBe('added')
    expect(settings.addScanFolders).toHaveBeenCalledWith()
    expect(await call(CHANNELS.removeScanFolder, '/dev')).toBe('removed')
    expect(settings.removeScanFolder).toHaveBeenCalledWith('/dev')
    expect(await call(CHANNELS.setScanOptions, { maxDepth: 2, exclude: ['x'], other: 1 })).toBe('set')
    expect(settings.setScanOptions).toHaveBeenCalledWith({ maxDepth: 2, exclude: ['x'] })
    expect(await call(CHANNELS.chooseKnowledgeFolder, '/etc')).toBe('chosen')
    expect(settings.chooseKnowledgeFolder).toHaveBeenCalledWith()
    await call(CHANNELS.showSettingsFile, '/etc')
    expect(settings.showSettingsFile).toHaveBeenCalledWith()
    const rules = { longLivedNames: ['trunk'], longLivedPrefixes: [], staleDays: 30, recentDays: 1 }
    expect(await call(CHANNELS.setBranchRules, { ...rules, other: 1 })).toBe('rules')
    expect(settings.setBranchRules).toHaveBeenCalledWith(rules)
    expect(await call(CHANNELS.setAutoFetchMinutes, 30)).toBe('minutes')
    expect(settings.setAutoFetchMinutes).toHaveBeenCalledWith(30)
    const applications = { editorApp: 'Zed', terminalApp: 'Ghostty' }
    expect(await call(CHANNELS.setApplications, { ...applications, other: 1 })).toBe('applications')
    expect(settings.setApplications).toHaveBeenCalledWith(applications)
  })

  it('rejects bad settings arguments without calling the actions', () => {
    const { settings, call } = setup()
    expect(() => call(CHANNELS.removeScanFolder, undefined)).toThrow(TypeError)
    expect(() => call(CHANNELS.removeScanFolder, '')).toThrow(TypeError)
    expect(() => call(CHANNELS.setScanOptions, undefined)).toThrow(TypeError)
    expect(() => call(CHANNELS.setScanOptions, { maxDepth: 2, exclude: [1] })).toThrow(TypeError)
    expect(() => call(CHANNELS.setBranchRules, {})).toThrow(TypeError)
    expect(() => call(CHANNELS.setApplications, { editorApp: 'Zed' })).toThrow(TypeError)
    for (const minutes of [undefined, '30', 1, -15]) {
      expect(() => call(CHANNELS.setAutoFetchMinutes, minutes)).toThrow(TypeError)
    }
    expect(settings.setAutoFetchMinutes).not.toHaveBeenCalled()
    expect(settings.removeScanFolder).not.toHaveBeenCalled()
    expect(settings.setScanOptions).not.toHaveBeenCalled()
    expect(settings.setBranchRules).not.toHaveBeenCalled()
    expect(settings.setApplications).not.toHaveBeenCalled()
  })

  it('rejects bad arguments without calling the service', () => {
    const { cockpit, opener, call } = setup()
    expect(() => call(CHANNELS.getGraph, 7)).toThrow(TypeError)
    expect(() => call(CHANNELS.getGraph, '/dev/a', 'yes')).toThrow(TypeError)
    expect(() => call(CHANNELS.openPath, '/dev/a', 'rm')).toThrow(TypeError)
    expect(() => call(CHANNELS.openSession, {})).toThrow(TypeError)
    expect(() => call(CHANNELS.openMergeRequest, undefined)).toThrow(TypeError)
    expect(() => call(CHANNELS.openIssue, undefined)).toThrow(TypeError)
    expect(() => call(CHANNELS.openIssue, 7)).toThrow(TypeError)
    expect(() => call(CHANNELS.discussCommit, '/dev/a', 'abc123', 'send')).toThrow(TypeError)
    expect(() => call(CHANNELS.discussCommit, '/dev/a', 7, 'open')).toThrow(TypeError)
    expect(() => call(CHANNELS.discussCommit, undefined, 'abc123', 'open')).toThrow(TypeError)
    expect(() => call(CHANNELS.openDigest, '/dev/knowledge/a/x.md', 'terminal')).toThrow(TypeError)
    expect(() => call(CHANNELS.openDigest, 7, 'editor')).toThrow(TypeError)
    expect(() => call(CHANNELS.openDigest, '', 'finder')).toThrow(TypeError)
    expect(() => call(CHANNELS.openDigestArtifact, undefined)).toThrow(TypeError)
    expect(() => call(CHANNELS.openDigestArtifact, {})).toThrow(TypeError)
    expect(cockpit.getGraph).not.toHaveBeenCalled()
    expect(opener.openPath).not.toHaveBeenCalled()
    expect(opener.discussCommit).not.toHaveBeenCalled()
    expect(opener.openDigest).not.toHaveBeenCalled()
    expect(opener.openDigestArtifact).not.toHaveBeenCalled()
  })

  it('rejects an untrusted sender', () => {
    const { cockpit, settings, call } = setup(false)
    expect(() => call(CHANNELS.refreshLocal)).toThrow('Untrusted sender')
    expect(cockpit.refreshLocal).not.toHaveBeenCalled()
    expect(() => call(CHANNELS.addScanFolders)).toThrow('Untrusted sender')
    expect(settings.addScanFolders).not.toHaveBeenCalled()
  })
})
