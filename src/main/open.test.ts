import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphCommit, ProjectGraph, Snapshot } from '@shared/model'
import { makeBranch, makeProject, makeSession, makeWorktree } from './cockpit/testing'
import {
  DEFAULT_OPEN_SETTINGS,
  OpenRejectedError,
  assertAbsolutePath,
  createOpener,
  discussionUrl,
  isAbsolutePath,
  isKnownCheckout,
  isValidAppName,
  loadOpenSettings,
  openApplicationArgs,
  parseOpenSettings,
  planDiscussion,
  sessionUrl,
  validateMergeRequestUrl
} from './open'

const UUID = '0123abcd-0123-abcd-0123-0123456789ab'
const mergeRequest = (webUrl: string) => ({
  iid: 1,
  state: 'opened' as const,
  title: 't',
  sourceBranch: 'x',
  targetBranch: 'main',
  sha: null,
  draft: false,
  hasConflicts: false,
  mergeStatus: null,
  mergedAt: null,
  updatedAt: null,
  webUrl
})

function snapshot(): Snapshot {
  return {
    projects: [
      {
        ...makeProject('/dev/app', {
          worktrees: [makeWorktree('/dev/app-wt'), makeWorktree('/dev/app-gone', { missing: true })],
          branches: [makeBranch('x', { mergeRequest: mergeRequest('https://gitlab.example.com/g/app/-/merge_requests/1') })]
        }),
        id: '/dev/app',
        active: true,
        sessionIds: [],
        local: { state: 'idle', error: null },
        network: { state: 'idle', fetchedAt: null, fetchError: null, mergeRequestsError: null }
      }
    ],
    sessions: [
      {
        ...makeSession(`local_${UUID}`, '/dev/app', {
          mergeRequests: [{ url: 'https://gitlab.example.com/g/app/-/merge_requests/9', number: 9 }]
        }),
        projectId: '/dev/app',
        checkoutPath: '/dev/app'
      },
      { ...makeSession(`cli_${UUID}`, '/dev/app', { source: 'cli' }), projectId: '/dev/app', checkoutPath: '/dev/app' }
    ],
    generatedAt: 0,
    reading: false,
    fromDisk: false,
    perimeter: { root: '/dev', maxDepth: 5 },
    tools: { git: '/usr/bin/git', glab: null },
    sessionsRead: { readAt: 0, storeFound: true, warnings: [] }
  }
}

describe('sessionUrl', () => {
  it('builds the claude URL of a desktop session in the snapshot', () => {
    expect(sessionUrl(snapshot(), `local_${UUID}`)).toBe(`claude://claude.ai/epitaxy/local_${UUID}`)
  })

  it('rejects CLI sessions, unknown ids and malformed ids', () => {
    expect(() => sessionUrl(snapshot(), `cli_${UUID}`)).toThrow(OpenRejectedError)
    expect(() => sessionUrl(snapshot(), `local_${UUID.replace('0123', '0124')}`)).toThrow('Unknown session')
    expect(() => sessionUrl(snapshot(), 'local_../../x')).toThrow(OpenRejectedError)
    expect(() => sessionUrl(snapshot(), `local_${UUID}/extra`)).toThrow(OpenRejectedError)
  })
})

describe('isKnownCheckout', () => {
  it('accepts the main checkout and a present worktree, exactly', () => {
    expect(isKnownCheckout(snapshot(), '/dev/app')).toBe(true)
    expect(isKnownCheckout(snapshot(), '/dev/app-wt')).toBe(true)
  })

  it('rejects a missing worktree, a subfolder, a prefix, a trailing slash and unknown paths', () => {
    expect(isKnownCheckout(snapshot(), '/dev/app-gone')).toBe(false)
    expect(isKnownCheckout(snapshot(), '/dev/app/src')).toBe(false)
    expect(isKnownCheckout(snapshot(), '/dev/ap')).toBe(false)
    expect(isKnownCheckout(snapshot(), '/dev/app/')).toBe(false)
    expect(isKnownCheckout(snapshot(), '/etc')).toBe(false)
  })
})

describe('validateMergeRequestUrl', () => {
  it('accepts an https URL of a branch merge request or of a session', () => {
    const a = 'https://gitlab.example.com/g/app/-/merge_requests/1'
    const b = 'https://gitlab.example.com/g/app/-/merge_requests/9'
    expect(validateMergeRequestUrl(snapshot(), a)).toBe(a)
    expect(validateMergeRequestUrl(snapshot(), b)).toBe(b)
  })

  it('rejects other schemes, unknown URLs and garbage', () => {
    expect(() => validateMergeRequestUrl(snapshot(), 'http://gitlab.example.com/g/app/-/merge_requests/1')).toThrow()
    expect(() => validateMergeRequestUrl(snapshot(), 'https://evil.example.com/')).toThrow('Unknown merge request')
    expect(() => validateMergeRequestUrl(snapshot(), 'file:///etc/passwd')).toThrow()
    expect(() => validateMergeRequestUrl(snapshot(), 'not a url')).toThrow('Not a URL')
  })
})

describe('application names and settings', () => {
  it('accepts plain names and rejects anything else', () => {
    expect(isValidAppName('Visual Studio Code')).toBe(true)
    expect(isValidAppName('iTerm2')).toBe(true)
    expect(isValidAppName('Sublime Text.app')).toBe(true)
    expect(isValidAppName('a;b')).toBe(false)
    expect(isValidAppName('../../bin/sh')).toBe(false)
    expect(isValidAppName('$(x)')).toBe(false)
    expect(isValidAppName('-a')).toBe(false)
    expect(isValidAppName('')).toBe(false)
    expect(isValidAppName(7)).toBe(false)
  })

  it('keeps the defaults for missing or invalid fields', () => {
    expect(parseOpenSettings(null)).toEqual(DEFAULT_OPEN_SETTINGS)
    expect(parseOpenSettings({ editorApp: 'Zed' })).toEqual({ ...DEFAULT_OPEN_SETTINGS, editorApp: 'Zed' })
    expect(parseOpenSettings({ editorApp: 'x;rm', terminalApp: 'Ghostty' })).toEqual({
      editorApp: DEFAULT_OPEN_SETTINGS.editorApp,
      terminalApp: 'Ghostty'
    })
  })

  it('builds the arguments of open', () => {
    expect(openApplicationArgs('Zed', '/dev/app')).toEqual(['-a', 'Zed', '/dev/app'])
  })

  it('refuses a relative path as an argument of open', () => {
    expect(() => openApplicationArgs('Zed', '-a')).toThrow(OpenRejectedError)
    expect(() => openApplicationArgs('Zed', 'dev/app')).toThrow(OpenRejectedError)
  })
})

describe('absolute paths', () => {
  it('accepts absolute paths only', () => {
    expect(isAbsolutePath('/dev/app')).toBe(true)
    expect(isAbsolutePath('/')).toBe(true)
    for (const path of ['', '-a', '--help', 'dev/app', './app', '../app', '~/dev/app', ' /dev/app', '/dev/app\0x', 5, null, undefined]) {
      expect(isAbsolutePath(path)).toBe(false)
    }
  })

  it('throws OpenRejectedError for the others', () => {
    expect(() => assertAbsolutePath('/dev/app')).not.toThrow()
    expect(() => assertAbsolutePath('-Wa')).toThrow(OpenRejectedError)
    expect(() => assertAbsolutePath('relative')).toThrow('The path must be absolute')
  })
})

describe('settings file', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cockpit-open-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('uses the defaults and creates nothing when the file is absent', async () => {
    expect(await loadOpenSettings(join(dir, 'settings.json'))).toEqual(DEFAULT_OPEN_SETTINGS)
    expect(await readdir(dir)).toEqual([])
  })

  it('reads the file, and falls back on corrupt content', async () => {
    const file = join(dir, 'settings.json')
    await writeFile(file, JSON.stringify({ editorApp: 'Zed', terminalApp: 'Ghostty' }))
    expect(await loadOpenSettings(file)).toEqual({ editorApp: 'Zed', terminalApp: 'Ghostty' })
    await writeFile(file, '{ nope')
    expect(await loadOpenSettings(file)).toEqual(DEFAULT_OPEN_SETTINGS)
  })
})

function graphCommit(hash: string, parents: string[], boundary = false): GraphCommit {
  return { hash, parents, refs: [], authorName: 'a', authorDate: 0, committerDate: 0, subject: `subject of ${hash}`, boundary }
}

/** Branch `x` (not checked out anywhere) with one commit, and the detached HEAD of `/dev/app-wt` with another. */
function graph(projectId = '/dev/app'): ProjectGraph {
  return {
    projectId,
    commits: [graphCommit('c1', ['base']), graphCommit('d1', ['base']), graphCommit('base', [], true)],
    tips: [
      { label: 'x', kind: 'branch', sha: 'c1', class: 'pending' },
      { label: '/dev/app-wt', kind: 'detached-worktree', sha: 'd1', class: 'review' }
    ],
    longLived: [{ name: 'origin/main', sha: 'base' }],
    truncated: false,
    readAt: 0
  }
}

describe('discussionUrl', () => {
  it('builds the documented link, with both values encoded', () => {
    const url = discussionUrl('/dev/00 - new/app', 'Read `x` & wait?\nThen #1')
    expect(url).toBe(
      'claude://code/new?folder=%2Fdev%2F00%20-%20new%2Fapp&q=Read%20%60x%60%20%26%20wait%3F%0AThen%20%231'
    )
    const parsed = new URL(url)
    expect(parsed.searchParams.get('folder')).toBe('/dev/00 - new/app')
    expect(parsed.searchParams.get('q')).toBe('Read `x` & wait?\nThen #1')
  })

  it('refuses a folder that is not an absolute path', () => {
    for (const folder of ['', 'app', '--folder', './app']) {
      expect(() => discussionUrl(folder, 'p')).toThrow(OpenRejectedError)
    }
  })
})

describe('planDiscussion', () => {
  it('plans the discussion of a branch that is checked out nowhere in the main checkout', () => {
    const discussion = planDiscussion(snapshot(), graph(), '/dev/app', 'c1')
    expect(discussion.target).toEqual({ hash: 'c1', branch: 'x', folder: '/dev/app', folderKind: 'branch-not-checked-out' })
    expect(discussion.prompt).toContain('the branch `x`')
    expect(discussion.url).toBe(discussionUrl('/dev/app', discussion.prompt))
  })

  it('plans the discussion of a detached HEAD in its worktree', () => {
    const discussion = planDiscussion(snapshot(), graph(), '/dev/app', 'd1')
    expect(discussion.target).toMatchObject({ branch: null, folder: '/dev/app-wt', folderKind: 'detached-worktree' })
  })

  it('rejects an unknown project, the graph of another project and a commit that cannot be discussed', () => {
    expect(() => planDiscussion(snapshot(), graph('/dev/other'), '/dev/other', 'c1')).toThrow('Unknown project')
    expect(() => planDiscussion(snapshot(), graph('/dev/other'), '/dev/app', 'c1')).toThrow('The graph is of another project')
    expect(() => planDiscussion(snapshot(), graph(), '/dev/app', 'base')).toThrow(OpenRejectedError)
    expect(() => planDiscussion(snapshot(), graph(), '/dev/app', 'nope')).toThrow(OpenRejectedError)
  })
})

describe('createOpener', () => {
  function setup() {
    const shell = { openExternal: vi.fn().mockResolvedValue(undefined), showItemInFolder: vi.fn() }
    const clipboard = { writeText: vi.fn() }
    const run = vi.fn().mockResolvedValue(undefined)
    const getGraph = vi.fn((projectId: string) => Promise.resolve(graph(projectId)))
    const opener = createOpener({
      shell,
      clipboard,
      run,
      getSnapshot: snapshot,
      getGraph,
      settingsFile: '/nonexistent/settings.json'
    })
    return { shell, clipboard, run, getGraph, opener }
  }

  it('opens a session through the claude URL', async () => {
    const { shell, opener } = setup()
    await opener.openSession(`local_${UUID}`)
    expect(shell.openExternal).toHaveBeenCalledWith(`claude://claude.ai/epitaxy/local_${UUID}`)
  })

  it('launches nothing for a rejected session, path or URL', async () => {
    const { shell, run, opener } = setup()
    await expect(opener.openSession(`cli_${UUID}`)).rejects.toThrow(OpenRejectedError)
    await expect(opener.openPath('/etc', 'finder')).rejects.toThrow(OpenRejectedError)
    await expect(opener.openPath('/etc', 'editor')).rejects.toThrow(OpenRejectedError)
    await expect(opener.openPath('/dev/app', 'nope' as never)).rejects.toThrow(OpenRejectedError)
    for (const relative of ['-a', 'app', '--', '']) {
      for (const target of ['finder', 'editor', 'terminal'] as const) {
        await expect(opener.openPath(relative, target)).rejects.toThrow(OpenRejectedError)
      }
    }
    await expect(opener.openMergeRequest('https://evil.example.com/')).rejects.toThrow(OpenRejectedError)
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(shell.showItemInFolder).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('opens a checkout in the Finder, the editor and the terminal', async () => {
    const { shell, run, opener } = setup()
    await opener.openPath('/dev/app', 'finder')
    expect(shell.showItemInFolder).toHaveBeenCalledWith('/dev/app')
    await opener.openPath('/dev/app-wt', 'editor')
    expect(run).toHaveBeenLastCalledWith('/usr/bin/open', ['-a', 'Visual Studio Code', '/dev/app-wt'])
    await opener.openPath('/dev/app', 'terminal')
    expect(run).toHaveBeenLastCalledWith('/usr/bin/open', ['-a', 'iTerm', '/dev/app'])
  })

  it('opens a discussion as a new Claude Code session, with the prompt in the link', async () => {
    const { shell, clipboard, opener } = setup()
    await opener.discussCommit('/dev/app', 'c1', 'open')
    const { url } = planDiscussion(snapshot(), graph(), '/dev/app', 'c1')
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(url)
    expect(url.startsWith('claude://code/new?folder=%2Fdev%2Fapp&q=')).toBe(true)
    expect(clipboard.writeText).not.toHaveBeenCalled()
  })

  it('copies the prompt of a discussion and opens nothing', async () => {
    const { shell, clipboard, opener } = setup()
    await opener.discussCommit('/dev/app', 'c1', 'copy')
    expect(clipboard.writeText).toHaveBeenCalledExactlyOnceWith(planDiscussion(snapshot(), graph(), '/dev/app', 'c1').prompt)
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('opens and copies nothing for a rejected discussion', async () => {
    const { shell, clipboard, getGraph, opener } = setup()
    await expect(opener.discussCommit('/dev/other', 'c1', 'open')).rejects.toThrow(OpenRejectedError)
    expect(getGraph).not.toHaveBeenCalled()
    await expect(opener.discussCommit('/dev/app', 'base', 'open')).rejects.toThrow(OpenRejectedError)
    await expect(opener.discussCommit('/dev/app', 'nope', 'copy')).rejects.toThrow(OpenRejectedError)
    await expect(opener.discussCommit('/dev/app', 'c1', 'send' as never)).rejects.toThrow(OpenRejectedError)
    getGraph.mockRejectedValueOnce(new Error('git log failed'))
    await expect(opener.discussCommit('/dev/app', 'c1', 'open')).rejects.toThrow('git log failed')
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(clipboard.writeText).not.toHaveBeenCalled()
  })

  it('opens a known merge request in the browser', async () => {
    const { shell, opener } = setup()
    await opener.openMergeRequest('https://gitlab.example.com/g/app/-/merge_requests/1')
    expect(shell.openExternal).toHaveBeenCalledWith('https://gitlab.example.com/g/app/-/merge_requests/1')
  })
})
