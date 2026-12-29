import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_SUBCOMMANDS,
  GitNotAllowedError,
  TOOL_FOLDERS,
  assertReadAllowed,
  createGit,
  findTool,
  FETCH_PRUNE_ARGS,
  HARDENING_OPTIONS,
  gitEnvironment,
  isSafeFormat
} from './runner'
import { commit, git as gitSync, initRepo, makeTempDir, removeDir } from './testRepos'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const SHA2 = 'fedcba9876543210fedcba9876543210fedcba98'

describe('assertReadAllowed', () => {
  const allowed: string[][] = [
    // symbolic-ref
    ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'],
    ['symbolic-ref', 'HEAD'],
    ['symbolic-ref', '-q', '--short', 'HEAD'],
    ['symbolic-ref', '--quiet', 'refs/heads/main'],
    // for-each-ref
    ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin'],
    ['for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/remotes/origin/main', 'refs/remotes/origin/develop'],
    ['for-each-ref', '--merged=refs/remotes/origin/main', '--format=%(refname:short)', 'refs/heads'],
    ['for-each-ref', '--no-merged=refs/remotes/origin/main', 'refs/heads'],
    ['for-each-ref', `--contains=${SHA}`, '--format=%(refname)', 'refs/remotes/origin/main'],
    ['for-each-ref', '--format=%(refname:lstrip=2)%00%(upstream:short)%00%(upstream:track)%00%(committerdate:unix)%00%(worktreepath)', 'refs/heads'],
    // worktree
    ['worktree', 'list', '--porcelain'],
    ['worktree', 'list'],
    // status, rev-parse
    ['status', '--porcelain'],
    ['status'],
    ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'],
    ['rev-parse', '--absolute-git-dir'],
    // rev-list
    ['rev-list', '--count', SHA, '--not', '--remotes'],
    ['rev-list', '--count', 'HEAD', '--not', '--remotes'],
    ['rev-list', '--count', `${SHA}..${SHA2}`],
    ['rev-list', '--count', `^${SHA}`, 'refs/heads/main'],
    ['rev-list', '--count', 'refs/heads/main', '--not', SHA],
    ['rev-list', '--count', 'refs/remotes/origin/main', '--not', SHA],
    ['rev-list', '--count', SHA, '--not', '--exclude=refs/heads/a', '--exclude=refs/heads/b/c', '--all'],
    ['rev-list', '--count', SHA, '--not', SHA2, '--single-worktree', '--all'],
    ['rev-list', '--count', SHA, '--not', '--single-worktree', '--exclude=refs/heads/a', '--all'],
    // merge-base
    ['merge-base', '--is-ancestor', SHA, SHA2],
    ['merge-base', '--is-ancestor', 'abcd', 'HEAD'],
    // reflog
    ['reflog', 'show', '-1', '--date=unix', '--format=%gd', 'refs/heads/x'],
    ['reflog', 'show', 'refs/stash'],
    // stash
    ['stash', 'list', '--format=%gd%x00%H%x00%ct%x00%gs'],
    ['stash', 'list'],
    // remote
    ['remote', 'get-url', 'origin'],
    // log
    ['log', '--topo-order', '--boundary', '-z', '--no-show-signature', '-n2001', '--format=%m%x1f%H%x1f%P', SHA, SHA2, `^${SHA}`, '--'],
    ['log', '--max-count=5', 'refs/heads/main'],
    ['log', '-z', 'HEAD', '--']
  ]
  it.each(allowed)('accepts %s', (...args) => {
    expect(() => assertReadAllowed(args)).not.toThrow()
  })

  const rejected: string[][] = [
    [],
    ['push', 'origin', 'main'],
    ['fetch', '--prune', 'origin'],
    ['commit', '-m', 'x'],
    ['checkout', 'main'],
    ['branch', '-D', 'x'],
    ['config', 'user.name', 'x'],
    ['gc'],
    ['-c', 'core.pager=evil', 'log'],
    ['--exec-path=/tmp', 'status'],
    ['Log'],
    ['status '],
    ['__proto__'],
    ['constructor'],
    // verbs
    ['worktree', 'add', '/tmp/x'],
    ['worktree', 'remove', '/tmp/x'],
    ['worktree', 'prune'],
    ['worktree'],
    ['stash', 'drop'],
    ['stash', 'pop'],
    ['stash', 'push'],
    ['stash'],
    ['reflog', 'expire', '--all'],
    ['reflog', 'delete', 'HEAD@{0}'],
    ['reflog'],
    ['remote', 'add', 'x', 'url'],
    ['remote', 'remove', 'origin'],
    ['remote', 'set-url', 'origin', 'x'],
    ['remote'],
    // symbolic-ref
    ['symbolic-ref', 'HEAD', 'refs/heads/main'],
    ['symbolic-ref', '--short', 'HEAD', 'refs/heads/main'],
    ['symbolic-ref', '-d', 'HEAD'],
    ['symbolic-ref', '--delete', 'HEAD'],
    ['symbolic-ref', '-m', 'msg', 'HEAD'],
    ['symbolic-ref'],
    ['symbolic-ref', '--short'],
    ['symbolic-ref', 'main'],
    // --output
    ['log', '--output=/tmp/out'],
    ['rev-list', '--output', '/tmp/out', 'HEAD'],
    // --exclude
    ['rev-list', '--count', SHA, '--not', '--exclude=refs/heads/*', '--all'],
    ['rev-list', '--count', SHA, '--not', '--exclude=a', '--all'],
    ['rev-list', '--count', SHA, '--not', '--exclude=', '--all'],
    ['log', '--exclude=refs/heads/a', 'HEAD'],
    ['for-each-ref', '--output=x', 'refs/heads'],
    // log
    ['log', '-p', '--ext-diff'],
    ['log', '--ext-diff'],
    ['log', '--textconv'],
    ['log', '-p'],
    ['log', '--show-signature'],
    ['log', '--exec=/bin/sh'],
    ['log', '--upload-pack=/bin/sh'],
    ['log', '--format=%H', '--all'],
    ['log', '--format=%G?'],
    ['log', '--format=%GS%x00%H'],
    ['log', '--pretty=format:%GG'],
    ['log', '--format='],
    ['log', '-n'],
    ['log', '-nx'],
    ['log', '--max-count=x'],
    ['log', '--', 'refs/heads/main'],
    ['log', '--', '--'],
    ['log', '--', '--', 'x'],
    ['log', 'main'],
    ['log', 'origin/main'],
    ['log', '/etc/passwd'],
    ['log', '../x'],
    ['log', 'refs/heads/a..b'],
    ['log', 'refs/heads/x@{1}'],
    ['log', `${SHA}...${SHA2}`],
    ['log', `${SHA}..`],
    ['log', '^refs/heads/main'],
    ['log', 'xyz1'],
    ['log', 'abc'],
    ['log', ''],
    // option-looking and path-looking positionals
    ['log', '--output=x'],
    ['rev-list', '--count', '--output=x'],
    ['for-each-ref', 'refs/heads/a b'],
    ['for-each-ref', 'refs/heads/a~1'],
    ['for-each-ref', 'refs/heads/a^'],
    ['for-each-ref', 'refs/heads/a:b'],
    ['for-each-ref', 'refs/heads/*'],
    ['for-each-ref', 'heads/main'],
    ['for-each-ref', 'HEAD'],
    ['for-each-ref', 'origin'],
    // for-each-ref
    ['for-each-ref', '--format=%(signature)', 'refs/heads'],
    ['for-each-ref', '--format=%(signature:grade)', 'refs/heads'],
    ['for-each-ref', '--format=%(refname) %G?', 'refs/heads'],
    ['for-each-ref', '--shell', 'refs/heads'],
    ['for-each-ref', '--count=1', 'refs/heads'],
    ['for-each-ref', '--merged=main', 'refs/heads'],
    ['for-each-ref', '--merged=', 'refs/heads'],
    ['for-each-ref', '--merged', 'refs/remotes/origin/main', 'refs/heads'],
    ['for-each-ref', '--contains=--output', 'refs/heads'],
    ['for-each-ref', '--points-at=HEAD', 'refs/heads'],
    ['for-each-ref', '--sort=-committerdate', 'refs/heads'],
    // rev-list
    ['rev-list', '--count', 'main'],
    ['rev-list', '--all'],
    ['rev-list', '--max-count=1', 'HEAD'],
    ['rev-list', '--exec=x', 'HEAD'],
    ['rev-list', '--', 'x'],
    ['rev-list', '--count', 'origin/main'],
    // merge-base, status, rev-parse
    ['merge-base', '--is-ancestor', 'a', 'b'],
    ['merge-base', '--independent', SHA, SHA2],
    ['merge-base', '--is-ancestor', SHA, '--output=x'],
    ['status', '--ignored=matching'],
    ['status', '--porcelain', '--', 'x'],
    ['status', '--porcelain=v2'],
    ['status', '-uall'],
    ['status', '--untracked-files=all'],
    ['rev-parse', '--git-dir'],
    ['rev-parse', '--verify', 'HEAD'],
    ['rev-parse', 'HEAD'],
    ['rev-parse', '--absolute-git-dir', 'x'],
    // worktree, stash, reflog, remote
    ['worktree', 'list', '--verbose'],
    ['worktree', 'list', '/tmp/x'],
    ['worktree', 'remove', '/tmp/x'],
    ['worktree', 'remove', '--force', '--', '/tmp/x'],
    ['worktree', 'unlock', '/tmp/x'],
    ['stash', 'list', '-p'],
    ['stash', 'list', '--show-signature'],
    ['stash', 'list', '--format=%GG'],
    ['stash', 'list', 'refs/stash'],
    ['reflog', 'show', '--ext-diff', 'refs/heads/x'],
    ['reflog', 'show', 'stash'],
    ['reflog', 'show', 'HEAD@{0}'],
    ['reflog', 'show', '--format=%G?', 'refs/heads/x'],
    ['reflog', 'show', '-x'],
    ['reflog', 'show', '--date', 'unix', 'refs/heads/x'],
    ['reflog', 'show', '--date=', 'refs/heads/x'],
    ['reflog', 'show', '--date=iso', 'refs/heads/x'],
    ['reflog', 'show', '--date=unix-local', 'refs/heads/x'],
    ['reflog', 'show', '--date=format:%s', 'refs/heads/x'],
    ['reflog', 'expire', '--date=unix', 'refs/heads/x'],
    ['stash', 'list', '--date=unix'],
    ['log', '--date=unix', 'refs/heads/main'],
    ['for-each-ref', '--date=unix', 'refs/heads'],
    ['remote', 'get-url', 'upstream'],
    ['remote', 'get-url', '--push', 'origin'],
    ['remote', 'get-url', '--all', 'origin'],
    ['remote', 'get-url', 'origin', 'extra'],
    ['remote', 'get-url']
  ]
  it.each(rejected)('rejects %s', (...args) => {
    expect(() => assertReadAllowed(args)).toThrow(GitNotAllowedError)
  })

  it('treats a branch named like an option as a positional, and rejects it', () => {
    expect(() => assertReadAllowed(['log', '--output=x', '--'])).toThrow(GitNotAllowedError)
    expect(() => assertReadAllowed(['for-each-ref', 'refs/heads/--output=x'])).not.toThrow()
    expect(() => assertReadAllowed(['for-each-ref', '--output=x'])).toThrow(GitNotAllowedError)
    expect(() => assertReadAllowed(['rev-list', '--count', '-n', 'refs/heads/main'])).toThrow(GitNotAllowedError)
  })

  it('lists the allowlist', () => {
    expect([...ALLOWED_SUBCOMMANDS].sort()).toEqual(
      ['for-each-ref', 'log', 'merge-base', 'reflog', 'remote', 'rev-list', 'rev-parse', 'stash', 'status', 'symbolic-ref', 'worktree'].sort()
    )
  })
})

describe('isSafeFormat', () => {
  it('accepts the templates of the callers', () => {
    for (const format of [
      '%(refname:short)',
      '%(refname)%00%(objectname)',
      '%gd%x00%H%x00%ct%x00%gs',
      '%m%x1f%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%ct%x1f%s',
      '%gd'
    ]) {
      expect(isSafeFormat(format)).toBe(true)
    }
  })
  it('rejects placeholders that verify a signature, control characters and empty or huge templates', () => {
    for (const format of ['%G?', '%GG', '%GS', '%(signature)', '%(signature:signer)', '%H %G?', '', 'a\nb', 'a\0b', 'x'.repeat(2001)]) {
      expect(isSafeFormat(format)).toBe(false)
    }
  })
})

describe('createGit', () => {
  let dir: string
  beforeAll(() => {
    dir = makeTempDir()
  })
  afterAll(() => removeDir(dir))

  it('rejects a call outside the allowlist without starting a process', async () => {
    // The binary does not exist: an allowed call would resolve with code 127, a rejected one rejects.
    const git = createGit('/nonexistent/git')
    await expect(git.read(dir, ['push'])).rejects.toBeInstanceOf(GitNotAllowedError)
    await expect(git.read(dir, ['stash', 'drop'])).rejects.toBeInstanceOf(GitNotAllowedError)
    await expect(git.read(dir, ['status'])).resolves.toMatchObject({ code: 127 })
  })

  it('runs an allowed call and returns a failure as a result, not a rejection', async () => {
    const gitPath = await findTool('git')
    expect(gitPath).not.toBeNull()
    const git = createGit(gitPath as string)
    const repo = join(dir, 'r')
    initRepo(repo)
    const ok = await git.read(repo, ['rev-parse', '--absolute-git-dir'])
    expect(ok.code).toBe(0)
    expect(ok.stdout.trim().endsWith('.git')).toBe(true)
    const failed = await git.read(repo, ['rev-list', '--count', 'deadbeef'])
    expect(failed.code).not.toBe(0)
  })

  it('puts the hardening options before the subcommand of a read, of a fetch and of a deletion', async () => {
    const script = join(dir, 'args-git')
    const out = join(dir, 'args.txt')
    writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$@" > '${out}'\n`)
    chmodSync(script, 0o755)
    const git = createGit(script)
    const expectedHead = [...HARDENING_OPTIONS, '-C', dir]

    await git.read(dir, ['status', '--porcelain'])
    expect(readFileSync(out, 'utf8').trimEnd().split('\n')).toEqual([...expectedHead, 'status', '--porcelain'])

    await git.fetchPrune(dir)
    expect(readFileSync(out, 'utf8').trimEnd().split('\n')).toEqual([...expectedHead, ...FETCH_PRUNE_ARGS])

    await git.deleteBranch(dir, 'feat/a')
    expect(readFileSync(out, 'utf8').trimEnd().split('\n')).toEqual([...expectedHead, 'branch', '-D', '--', 'feat/a'])
    expect(HARDENING_OPTIONS).toContain('core.fsmonitor=false')
    expect(HARDENING_OPTIONS).toContain('core.hooksPath=/dev/null')
  })

  it('does not run the program a repository configures as core.fsmonitor', async () => {
    const gitPath = (await findTool('git')) as string
    const repo = join(dir, 'fsmonitor')
    initRepo(repo)
    commit(repo, 'a.txt', 'a\n', 'first')
    const marker = join(dir, 'fsmonitor-marker')
    const hook = join(dir, 'fsmonitor-hook')
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`)
    chmodSync(hook, 0o755)
    gitSync(repo, 'config', 'core.fsmonitor', hook)

    // The repository really would run it: a plain git does (this call is why the marker check below means something).
    gitSync(repo, 'status', '--porcelain')
    expect(existsSync(marker)).toBe(true)
    rmSync(marker)

    const result = await createGit(gitPath).read(repo, ['status', '--porcelain'])
    expect(result.code).toBe(0)
    expect(existsSync(marker)).toBe(false)
  })

  it('stops a call that exceeds the timeout', async () => {
    const script = join(dir, 'slow-git')
    writeFileSync(script, '#!/bin/sh\nsleep 5\n')
    chmodSync(script, 0o755)
    const git = createGit(script, { timeoutMs: 100 })
    const started = Date.now()
    const result = await git.read(dir, ['status'])
    expect(result.code).toBe(124)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('limits the processes running at the same time', async () => {
    const script = join(dir, 'count-git')
    writeFileSync(script, '#!/bin/sh\nsleep 0.3\n')
    chmodSync(script, 0o755)
    const git = createGit(script, { maxConcurrent: 2 })
    const started = Date.now()
    await Promise.all([1, 2, 3, 4].map(() => git.read(dir, ['status'])))
    // four 0.3 s calls, two at a time: at least two rounds
    expect(Date.now() - started).toBeGreaterThanOrEqual(550)
  })
})

describe('gitEnvironment', () => {
  it('sets a non-interactive, untranslated, uncoloured environment', () => {
    const env = gitEnvironment({ PATH: '/x' })
    expect(env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      LC_ALL: 'C',
      NO_COLOR: '1',
      PATH: '/x'
    })
  })
  it('drops every other GIT_ variable of the parent', () => {
    const env = gitEnvironment({
      PATH: '/x',
      HOME: '/home/x',
      GIT_DIR: '/elsewhere/.git',
      GIT_WORK_TREE: '/elsewhere',
      GIT_CONFIG_GLOBAL: '/evil',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.fsmonitor',
      GIT_CONFIG_VALUE_0: '/evil',
      GIT_EXEC_PATH: '/evil',
      GIT_ASKPASS: '/evil',
      git_dir: '/lower'
    })
    expect(Object.keys(env).filter((name) => name.toUpperCase().startsWith('GIT_')).sort()).toEqual([
      'GIT_OPTIONAL_LOCKS',
      'GIT_SSH_COMMAND',
      'GIT_TERMINAL_PROMPT'
    ])
    expect(env['PATH']).toBe('/x')
    expect(env['HOME']).toBe('/home/x')
  })
  it('keeps a GIT_SSH_COMMAND that is set', () => {
    expect(gitEnvironment({ GIT_SSH_COMMAND: 'ssh -i key' })['GIT_SSH_COMMAND']).toBe('ssh -i key')
  })
})

describe('findTool', () => {
  let root: string

  beforeEach(() => {
    root = makeTempDir()
  })
  afterEach(() => removeDir(root))

  /** A folder of `root` that holds a `git` with the given mode; returns the folder. */
  function folderWithGit(name: string, mode = 0o755): string {
    const folder = join(root, name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'git'), '#!/bin/sh\n')
    chmodSync(join(folder, 'git'), mode)
    return folder
  }

  const find = (path: readonly string[], fallbackFolders: readonly string[] = []): Promise<string | null> =>
    findTool('git', { env: { PATH: path.join(delimiter) }, fallbackFolders })

  it('names the usual install folders', () => {
    expect(TOOL_FOLDERS).toEqual(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])
  })

  it('takes the first folder of the PATH that has the tool', async () => {
    const first = folderWithGit('first')
    const second = folderWithGit('second')
    expect(await find([join(root, 'missing'), first, second])).toBe(join(first, 'git'))
    expect(await find([second, first])).toBe(join(second, 'git'))
  })

  it('prefers the PATH to the fallback folders', async () => {
    const onPath = folderWithGit('on-path')
    const fallback = folderWithGit('fallback')
    expect(await find([onPath], [fallback])).toBe(join(onPath, 'git'))
  })

  it('uses the fallback folders, in order, when the PATH lacks the tool or is not set', async () => {
    const first = folderWithGit('first')
    const second = folderWithGit('second')
    expect(await find([join(root, 'missing')], [first, second])).toBe(join(first, 'git'))
    expect(await findTool('git', { env: {}, fallbackFolders: [second, first] })).toBe(join(second, 'git'))
  })

  it('reads the PATH of the process by default', async () => {
    const folder = folderWithGit('default')
    vi.stubEnv('PATH', folder)
    try {
      expect(await findTool('git')).toBe(join(folder, 'git'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ignores the PATH entries that are not absolute', async () => {
    const folder = folderWithGit('cwd')
    folderWithGit('cwd/bin')
    folderWithGit('cwd/~/bin')
    const previous = process.cwd()
    // From here each of these entries would reach an executable `git` if it were followed.
    process.chdir(folder)
    try {
      for (const entry of ['', '.', 'bin', './bin', '~/bin']) expect(await find([entry]), entry).toBeNull()
    } finally {
      process.chdir(previous)
    }
  })

  it('ignores the PATH entries inside a node_modules folder', async () => {
    const dependency = folderWithGit('project/node_modules/.bin')
    const chosen = folderWithGit('chosen')
    expect(await find([dependency, chosen])).toBe(join(chosen, 'git'))
    expect(await find([dependency, join(root, 'project/node_modules')])).toBeNull()
    const similar = folderWithGit('my_node_modules')
    expect(await find([similar])).toBe(join(similar, 'git'))
  })

  it('skips a folder and a file that is not executable', async () => {
    const asFolder = join(root, 'as-folder')
    mkdirSync(join(asFolder, 'git'), { recursive: true })
    const notExecutable = folderWithGit('not-executable', 0o644)
    const good = folderWithGit('good')
    expect(await find([asFolder, notExecutable, good])).toBe(join(good, 'git'))
    expect(await find([asFolder], [notExecutable])).toBeNull()
  })

  it('follows a link to an executable file', async () => {
    const target = folderWithGit('target')
    const linked = join(root, 'linked')
    mkdirSync(linked)
    symlinkSync(join(target, 'git'), join(linked, 'git'))
    expect(await find([linked])).toBe(join(linked, 'git'))
  })

  it('returns null when nothing is found', async () => {
    expect(await find([join(root, 'missing')], [join(root, 'also-missing')])).toBeNull()
  })
})

describe('fetchPrune', () => {
  let root: string
  let origin: string
  let project: string
  let other: string
  let git: ReturnType<typeof createGit>

  /** `origin` (bare) with `main`, a `project` that only pushed to it, and `other`, a second clone to push from. */
  beforeEach(async () => {
    root = makeTempDir()
    origin = join(root, 'origin.git')
    project = join(root, 'project')
    other = join(root, 'other')
    initRepo(origin, true)
    initRepo(project)
    commit(project, 'a.txt', 'one\n', 'first')
    gitSync(project, 'remote', 'add', 'origin', origin)
    gitSync(project, 'push', '-q', '-u', 'origin', 'main')
    gitSync(root, 'clone', '-q', origin, other)
    gitSync(other, 'config', 'user.name', 'Other')
    gitSync(other, 'config', 'user.email', 'other@example.invalid')
    gitSync(other, 'config', 'commit.gpgsign', 'false')
    git = createGit((await findTool('git')) as string)
  })
  afterEach(() => removeDir(root))

  const ref = (name: string): string | null => {
    try {
      return gitSync(project, 'rev-parse', '--verify', '-q', name)
    } catch {
      return null
    }
  }

  it('uses the flags that keep the fetch to remote-tracking refs', () => {
    expect(FETCH_PRUNE_ARGS).toEqual([
      'fetch',
      '--prune',
      '--quiet',
      '--no-auto-gc',
      '--no-auto-maintenance',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      '--refmap=',
      '--upload-pack=git-upload-pack',
      'origin',
      '+refs/heads/*:refs/remotes/origin/*'
    ])
  })

  it('brings a new remote branch under refs/remotes/origin', async () => {
    gitSync(other, 'checkout', '-q', '-b', 'newb')
    const tip = commit(other, 'n.txt', 'n\n', 'new branch')
    gitSync(other, 'push', '-q', 'origin', 'newb')
    expect(ref('refs/remotes/origin/newb')).toBeNull()

    const result = await git.fetchPrune(project)

    expect(result.code).toBe(0)
    expect(ref('refs/remotes/origin/newb')).toBe(tip)
  })

  it('prunes a remote branch that was deleted', async () => {
    gitSync(other, 'push', '-q', 'origin', 'main:doomed')
    expect((await git.fetchPrune(project)).code).toBe(0)
    expect(ref('refs/remotes/origin/doomed')).not.toBeNull()

    gitSync(other, 'push', '-q', 'origin', '--delete', 'doomed')
    expect((await git.fetchPrune(project)).code).toBe(0)
    expect(ref('refs/remotes/origin/doomed')).toBeNull()
    expect(ref('refs/remotes/origin/main')).not.toBeNull()
  })

  it('does not create a remote tag locally, not even one that points into the fetched history', async () => {
    gitSync(other, 'checkout', '-q', '-b', 'tagged')
    commit(other, 't.txt', 't\n', 'tagged work')
    gitSync(other, 'tag', 'v1')
    gitSync(other, 'push', '-q', 'origin', 'tagged', 'v1')

    expect((await git.fetchPrune(project)).code).toBe(0)

    expect(ref('refs/remotes/origin/tagged')).not.toBeNull()
    expect(gitSync(project, 'tag', '--list')).toBe('')
  })

  it('does not write FETCH_HEAD', async () => {
    gitSync(other, 'push', '-q', 'origin', 'main:another')
    expect(existsSync(join(project, '.git', 'FETCH_HEAD'))).toBe(false)
    expect((await git.fetchPrune(project)).code).toBe(0)
    expect(ref('refs/remotes/origin/another')).not.toBeNull()
    expect(existsSync(join(project, '.git', 'FETCH_HEAD'))).toBe(false)
  })

  it('does not touch local branches when the repository is configured to fetch into them', async () => {
    gitSync(project, 'config', '--replace-all', 'remote.origin.fetch', '+refs/heads/*:refs/heads/*')
    gitSync(project, 'branch', 'side', 'main')
    const mainBefore = ref('refs/heads/main')
    const sideBefore = ref('refs/heads/side')
    gitSync(other, 'push', '-q', 'origin', 'main:side')
    gitSync(other, 'checkout', '-q', '-b', 'brandnew')
    const moved = commit(other, 'm.txt', 'm\n', 'moves main')
    gitSync(other, 'push', '-q', 'origin', 'brandnew', 'brandnew:main')

    const result = await git.fetchPrune(project)

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(ref('refs/remotes/origin/main')).toBe(moved)
    expect(ref('refs/remotes/origin/brandnew')).toBe(moved)
    expect(ref('refs/heads/main')).toBe(mainBefore)
    expect(ref('refs/heads/side')).toBe(sideBefore)
    expect(ref('refs/heads/brandnew')).toBeNull()
  })

  it('does not run the program that remote.origin.uploadpack names', async () => {
    const marker = join(root, 'uploadpack-marker')
    const program = join(root, 'uploadpack')
    writeFileSync(program, `#!/bin/sh\ntouch '${marker}'\nexec git-upload-pack "$@"\n`)
    chmodSync(program, 0o755)
    gitSync(project, 'config', 'remote.origin.uploadpack', program)
    gitSync(other, 'push', '-q', 'origin', 'main:viaprogram')

    const result = await git.fetchPrune(project)

    expect(result.code).toBe(0)
    expect(existsSync(marker)).toBe(false)
    expect(ref('refs/remotes/origin/viaprogram')).not.toBeNull()
  })
})
