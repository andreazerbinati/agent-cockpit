import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidAppName } from '@shared/settings'
import type { GraphCommit, ProjectGraph, Snapshot } from '@shared/model'
import { makeBranch, makeDigest, makeProject, makeSession, makeWorktree } from './cockpit/testing'
import {
  DEFAULT_OPEN_SETTINGS,
  OpenRejectedError,
  assertAbsolutePath,
  createOpener,
  digestArtifactUrl,
  discussionUrl,
  findDigest,
  isAbsolutePath,
  isKnownCheckout,
  loadOpenSettings,
  openApplicationArgs,
  parseOpenSettings,
  planDiscussion,
  sessionUrl,
  validateArtifactUrl,
  validateIssueUrl,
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
  squashCommitSha: null,
  draft: false,
  hasConflicts: false,
  mergeStatus: null,
  mergedAt: null,
  updatedAt: null,
  webUrl
})

const DIGEST = '/dev/knowledge/app/topic.md'
const DIGEST_PLAIN = '/dev/knowledge/app/plain.md'
const ARTIFACT = 'https://claude.ai/artifacts/abc'

/** The snapshot with the artifact URL of `DIGEST` replaced. */
function withArtifactUrl(artifactUrl: string | null): Snapshot {
  const base = snapshot()
  return { ...base, digests: base.digests.map((d) => (d.path === DIGEST ? { ...d, artifactUrl } : d)) }
}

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
        issues: null,
        local: { state: 'idle', error: null },
        network: { state: 'idle', fetchedAt: null, fetchError: null, mergeRequestsError: null, issuesError: null }
      }
    ],
    sessions: [
      {
        ...makeSession(`local_${UUID}`, '/dev/app', {
          mergeRequests: [{ url: 'https://gitlab.example.com/g/app/-/merge_requests/9', number: 9 }]
        }),
        projectId: '/dev/app',
        checkoutPath: '/dev/app',
        work: null,
        snooze: null
      },
      {
        ...makeSession('session_01AbCdEf', '', { source: 'cloud', cwd: null, repository: 'github.com/g/app' }),
        projectId: '/dev/app',
        checkoutPath: null,
        work: null,
        snooze: null
      },
      { ...makeSession(`cli_${UUID}`, '/dev/app', { source: 'cli' }), projectId: '/dev/app', checkoutPath: '/dev/app', work: null, snooze: null }
    ],
    generatedAt: 0,
    reading: false,
    fromDisk: false,
    perimeter: { folders: [{ path: '/dev', found: true, projectCount: 1 }], maxDepth: 5, fromSettings: true },
    autoFetch: { minutes: 0, nextAt: null },
    tools: { git: '/usr/bin/git', glab: null, gh: null },
    sessionsRead: { readAt: 0, storeFound: true, warnings: [], cloud: { state: 'read', readAt: 1, partial: false } },
    digests: [
      { ...makeDigest(DIGEST, { artifactUrl: ARTIFACT }), projectId: '/dev/app', age: null },
      { ...makeDigest(DIGEST_PLAIN), projectId: null, age: null },
      { ...makeDigest('/dev/knowledge/app/notes.txt', { artifactUrl: ARTIFACT }), projectId: null, age: null }
    ],
    digestsRead: { readAt: 0, root: '/dev/knowledge', folderFound: true, warnings: [] }
  }
}

describe('sessionUrl', () => {
  it('builds the claude URL of a desktop session in the snapshot', () => {
    expect(sessionUrl(snapshot(), `local_${UUID}`)).toBe(`claude://claude.ai/epitaxy/local_${UUID}`)
  })

  it('builds the claude.ai address of a cloud session in the snapshot', () => {
    expect(sessionUrl(snapshot(), 'session_01AbCdEf')).toBe('https://claude.ai/code/session_01AbCdEf')
    expect(() => sessionUrl(snapshot(), 'session_01Other')).toThrow('Unknown session')
    expect(() => sessionUrl(snapshot(), 'session_01AbCdEf/../x')).toThrow(OpenRejectedError)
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

describe('validateIssueUrl', () => {
  const ISSUE = 'https://github.com/owner/app/issues/4'
  const withIssues = (webUrl: string): Snapshot => {
    const base = snapshot()
    const issue = { number: 4, title: 't', labels: [], assignees: [], author: null, createdAt: null, updatedAt: null, webUrl }
    return {
      ...base,
      projects: base.projects.map((p) => ({ ...p, issues: { readAt: 0, partial: false, issues: [issue] } }))
    }
  }

  it('accepts the https URL of an issue of a project', () => {
    expect(validateIssueUrl(withIssues(ISSUE), ISSUE)).toBe(ISSUE)
  })

  it('rejects other schemes, unknown URLs, merge request URLs and garbage', () => {
    const plain = 'http://github.com/owner/app/issues/4'
    expect(() => validateIssueUrl(withIssues(plain), plain)).toThrow('Only https URLs can be opened')
    expect(() => validateIssueUrl(withIssues(ISSUE), 'https://github.com/owner/app/issues/5')).toThrow('Unknown issue')
    expect(() => validateIssueUrl(withIssues(ISSUE), 'https://gitlab.example.com/g/app/-/merge_requests/1')).toThrow(
      'Unknown issue'
    )
    expect(() => validateIssueUrl(snapshot(), ISSUE)).toThrow('Unknown issue')
    expect(() => validateIssueUrl(withIssues(ISSUE), 'not a url')).toThrow('Not a URL')
  })
})

describe('findDigest', () => {
  it('finds a digest of the snapshot by its exact path', () => {
    expect(findDigest(snapshot(), DIGEST).path).toBe(DIGEST)
    expect(findDigest(snapshot(), DIGEST_PLAIN).path).toBe(DIGEST_PLAIN)
  })

  it('rejects an unknown path, a relative path, a path that is not Markdown and a path that only looks alike', () => {
    expect(() => findDigest(snapshot(), '/dev/knowledge/app/other.md')).toThrow('Unknown digest')
    expect(() => findDigest(snapshot(), '/dev/knowledge/app/../app/topic.md')).toThrow('Unknown digest')
    expect(() => findDigest(snapshot(), '/dev/knowledge/app/topic.md/')).toThrow(OpenRejectedError)
    expect(() => findDigest(snapshot(), 'app/topic.md')).toThrow('The path must be absolute')
    expect(() => findDigest(snapshot(), '-a.md')).toThrow('The path must be absolute')
    expect(() => findDigest(snapshot(), '')).toThrow(OpenRejectedError)
    expect(() => findDigest(snapshot(), undefined)).toThrow(OpenRejectedError)
    // A path of the snapshot that is not a Markdown file is refused before the lookup.
    expect(() => findDigest(snapshot(), '/dev/knowledge/app/notes.txt')).toThrow('Not a Markdown file')
    // A checkout is not a digest.
    expect(() => findDigest(snapshot(), '/dev/app')).toThrow(OpenRejectedError)
  })
})

describe('validateArtifactUrl', () => {
  it('accepts an https URL on claude.ai', () => {
    expect(validateArtifactUrl(ARTIFACT)).toBe(ARTIFACT)
    expect(validateArtifactUrl('https://claude.ai/public/artifacts/x?y=1#z')).toBe('https://claude.ai/public/artifacts/x?y=1#z')
  })

  it('returns the normalized URL, which is what the browser receives', () => {
    expect(validateArtifactUrl('https://claude.ai')).toBe('https://claude.ai/')
    expect(validateArtifactUrl('https://CLAUDE.AI/artifacts/abc')).toBe(ARTIFACT)
    // A backslash is a slash in an https URL, and a missing `//` is accepted: the host is still claude.ai.
    expect(validateArtifactUrl('https://claude.ai\\@evil.example.com/')).toBe('https://claude.ai/@evil.example.com/')
    expect(validateArtifactUrl('https:\\\\claude.ai\\x')).toBe('https://claude.ai/x')
    expect(validateArtifactUrl('https:claude.ai/x')).toBe('https://claude.ai/x')
    expect(validateArtifactUrl('https://claude.ai:443/x')).toBe('https://claude.ai/x')
  })

  it('rejects other schemes, other hosts, credentials, garbage and non-text', () => {
    for (const url of [
      'http://claude.ai/artifacts/abc',
      'claude://claude.ai/artifacts/abc',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'https://evil.example.com/',
      'https://claude.ai.evil.example.com/',
      'https://evilclaude.ai/',
      'https://www.claude.ai/',
      'https://claude.ai.@evil.example.com/',
      'https://user@claude.ai/',
      'https://user:secret@claude.ai/',
      'https://:secret@claude.ai/',
      'https://claude.ai:8443/x',
      'https://claude.ai:80/x',
      'not a url',
      ''
    ]) {
      expect(() => validateArtifactUrl(url), url).toThrow(OpenRejectedError)
    }
    expect(() => validateArtifactUrl(null)).toThrow('The digest has no artifact')
    expect(() => validateArtifactUrl(undefined)).toThrow(OpenRejectedError)
    expect(() => validateArtifactUrl(7)).toThrow(OpenRejectedError)
  })
})

describe('digestArtifactUrl', () => {
  it('gives the validated artifact URL of a digest of the snapshot', () => {
    expect(digestArtifactUrl(snapshot(), DIGEST)).toBe(ARTIFACT)
  })

  it('rejects a digest without an artifact, an unknown digest, and a URL that does not validate', () => {
    expect(() => digestArtifactUrl(snapshot(), DIGEST_PLAIN)).toThrow('The digest has no artifact')
    expect(() => digestArtifactUrl(snapshot(), '/dev/knowledge/app/other.md')).toThrow('Unknown digest')
    expect(() => digestArtifactUrl(withArtifactUrl('https://evil.example.com/x'), DIGEST)).toThrow(OpenRejectedError)
    expect(() => digestArtifactUrl(withArtifactUrl('http://claude.ai/x'), DIGEST)).toThrow(OpenRejectedError)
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
    for (const name of ['', ' ', '.', '..', ' Zed', 'Zed ', ' -a', 'a'.repeat(256)]) {
      expect(isValidAppName(name)).toBe(false)
    }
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
  function setup(current: () => Snapshot = snapshot) {
    const shell = { openExternal: vi.fn().mockResolvedValue(undefined), showItemInFolder: vi.fn() }
    const clipboard = { writeText: vi.fn() }
    const run = vi.fn().mockResolvedValue(undefined)
    const getGraph = vi.fn((projectId: string) => Promise.resolve(graph(projectId)))
    const opener = createOpener({
      shell,
      clipboard,
      run,
      getSnapshot: current,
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
    const { shell, clipboard, getGraph, opener } = setup()
    await opener.discussCommit('/dev/app', 'c1', 'copy', true)
    expect(getGraph).toHaveBeenLastCalledWith('/dev/app', true)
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

  it('opens the Markdown file of a digest in the editor, with an absolute path after -a', async () => {
    const { shell, run, opener } = setup()
    await opener.openDigest(DIGEST, 'editor')
    expect(run).toHaveBeenCalledExactlyOnceWith('/usr/bin/open', ['-a', 'Visual Studio Code', DIGEST])
    expect(shell.showItemInFolder).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('shows the Markdown file of a digest in the Finder and starts no program', async () => {
    const { shell, run, opener } = setup()
    await opener.openDigest(DIGEST_PLAIN, 'finder')
    expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(DIGEST_PLAIN)
    expect(run).not.toHaveBeenCalled()
  })

  it('launches nothing for a rejected digest path or target', async () => {
    const { shell, run, opener } = setup()
    for (const target of ['editor', 'finder'] as const) {
      for (const path of ['/etc/passwd', '/dev/knowledge/app/other.md', '/dev/knowledge/app/notes.txt', '/dev/app', '-a', 'topic.md', '']) {
        await expect(opener.openDigest(path, target), `${target} ${path}`).rejects.toThrow(OpenRejectedError)
      }
    }
    for (const target of ['terminal', '', 'nope', undefined, 7]) {
      await expect(opener.openDigest(DIGEST, target as never)).rejects.toThrow('Unknown target')
    }
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(shell.showItemInFolder).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('checks a digest against the snapshot of the moment, so a digest that is gone is rejected', async () => {
    let current = snapshot()
    const { run, opener } = setup(() => current)
    await opener.openDigest(DIGEST, 'editor')
    current = { ...current, digests: [] }
    await expect(opener.openDigest(DIGEST, 'editor')).rejects.toThrow('Unknown digest')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('opens the artifact of a digest in the browser', async () => {
    const { shell, run, opener } = setup()
    await opener.openDigestArtifact(DIGEST)
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(ARTIFACT)
    expect(run).not.toHaveBeenCalled()
  })

  it('opens the normalized URL, never the raw string', async () => {
    for (const [raw, href] of [
      ['https:\\\\claude.ai\\x', 'https://claude.ai/x'],
      ['https://claude.ai\\@evil.example.com/', 'https://claude.ai/@evil.example.com/'],
      ['https:claude.ai/x', 'https://claude.ai/x']
    ] as const) {
      const { shell, opener } = setup(() => withArtifactUrl(raw))
      await opener.openDigestArtifact(DIGEST)
      expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(href)
    }
  })

  it('opens nothing for a digest without an artifact, an unknown digest or an artifact URL that does not validate', async () => {
    const { shell, opener } = setup()
    await expect(opener.openDigestArtifact(DIGEST_PLAIN)).rejects.toThrow(OpenRejectedError)
    await expect(opener.openDigestArtifact('/dev/knowledge/app/notes.txt')).rejects.toThrow(OpenRejectedError)
    await expect(opener.openDigestArtifact('https://claude.ai/artifacts/abc')).rejects.toThrow(OpenRejectedError)
    await expect(opener.openDigestArtifact('')).rejects.toThrow(OpenRejectedError)
    for (const url of ['http://claude.ai/x', 'https://evil.example.com/x', 'https://user:pw@claude.ai/x', 'https://claude.ai:8443/x', 'javascript:alert(1)']) {
      const bad = setup(() => withArtifactUrl(url))
      await expect(bad.opener.openDigestArtifact(DIGEST), url).rejects.toThrow(OpenRejectedError)
      expect(bad.shell.openExternal).not.toHaveBeenCalled()
    }
    expect(shell.openExternal).not.toHaveBeenCalled()
  })
})
