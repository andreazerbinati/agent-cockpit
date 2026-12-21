import { describe, expect, it, vi } from 'vitest'
import { CHANNELS } from '@shared/ipc'
import type { Cockpit } from './cockpit'
import { isFromMainFrame, parseDigestTarget, parseDiscussAction, parseOptionalProjectId, parseTarget, parseText, registerIpc } from './ipc'
import type { Opener } from './open'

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
      getGraph: vi.fn().mockResolvedValue('graph')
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
    const readSkills = vi.fn().mockResolvedValue('skills')
    registerIpc({
      ipcMain: ipcMain as never,
      cockpit: cockpit as unknown as Cockpit,
      opener: opener as Opener,
      readSkills,
      isTrustedSender: () => trusted
    })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({} as never, ...args)
    return { handlers, cockpit, opener, readSkills, call }
  }

  it('registers one handler per invokable channel', () => {
    const { handlers } = setup()
    const invokable = Object.values(CHANNELS).filter((c) => c !== CHANNELS.snapshot)
    expect([...handlers.keys()].sort()).toEqual([...invokable].sort())
  })

  it('forwards validated arguments', async () => {
    const { cockpit, opener, readSkills, call } = setup()
    expect(call(CHANNELS.getSnapshot)).toBe('snapshot')
    expect(await call(CHANNELS.getSkills, 'ignored')).toBe('skills')
    expect(readSkills).toHaveBeenCalledWith()
    await call(CHANNELS.refreshLocal)
    expect(cockpit.refreshLocal).toHaveBeenCalledWith(undefined)
    await call(CHANNELS.refreshNetwork, '/dev/a')
    expect(cockpit.refreshNetwork).toHaveBeenCalledWith('/dev/a')
    await call(CHANNELS.getGraph, '/dev/a')
    expect(cockpit.getGraph).toHaveBeenCalledWith('/dev/a')
    await call(CHANNELS.openPath, '/dev/a', 'finder')
    expect(opener.openPath).toHaveBeenCalledWith('/dev/a', 'finder')
    await call(CHANNELS.discussCommit, '/dev/a', 'abc123', 'copy')
    expect(opener.discussCommit).toHaveBeenCalledWith('/dev/a', 'abc123', 'copy')
    await call(CHANNELS.openDigest, '/dev/knowledge/a/x.md', 'editor')
    expect(opener.openDigest).toHaveBeenCalledWith('/dev/knowledge/a/x.md', 'editor')
    await call(CHANNELS.openDigest, '/dev/knowledge/a/x.md', 'finder')
    expect(opener.openDigest).toHaveBeenLastCalledWith('/dev/knowledge/a/x.md', 'finder')
    await call(CHANNELS.openDigestArtifact, '/dev/knowledge/a/x.md')
    expect(opener.openDigestArtifact).toHaveBeenCalledWith('/dev/knowledge/a/x.md')
  })

  it('rejects bad arguments without calling the service', () => {
    const { cockpit, opener, call } = setup()
    expect(() => call(CHANNELS.getGraph, 7)).toThrow(TypeError)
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
    const { cockpit, call } = setup(false)
    expect(() => call(CHANNELS.refreshLocal)).toThrow('Untrusted sender')
    expect(cockpit.refreshLocal).not.toHaveBeenCalled()
  })
})
