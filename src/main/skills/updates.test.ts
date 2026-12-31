import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updatesInForce } from '@shared/skill-updates'
import type { Skill } from '@shared/skills'
import { findTool } from '../scan/git/runner'
import { git, initRepo } from '../scan/git/testRepos'
import { contentHash, earlierContentHash, isAsInstalled, readFiles } from './files'
import { runUpdate, skillsEnvironment, type SkillsOutput } from './runner'
import { createSkillUpdateChecker, createSkillUpdater } from './updates'

let home: string

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'cockpit-skill-updates-')))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const output = (entries: unknown, rest: Partial<SkillsOutput> = {}): SkillsOutput => ({
  stdout: typeof entries === 'string' ? entries : JSON.stringify(entries),
  stderr: '',
  timedOut: false,
  ...rest
})

const check = (result: SkillsOutput) =>
  createSkillUpdateChecker({ gitPath: null, home, now: () => 42, env: {}, run: () => Promise.resolve(result) }).check()

describe('the environment of the check', () => {
  it('finds the git of the cockpit first, never prompts and sends no telemetry', () => {
    const env = skillsEnvironment({ PATH: '/a:/b', HOME: '/h', GIT_DIR: '/elsewhere', GITHUB_TOKEN: 'secret' }, '/opt/git/bin/git')
    expect(env['PATH']).toMatch(/^\/opt\/git\/bin:\/a:\/b:/)
    expect(env).toMatchObject({ HOME: '/h', GIT_TERMINAL_PROMPT: '0', DO_NOT_TRACK: '1', ELECTRON_RUN_AS_NODE: '1' })
    expect(env).not.toHaveProperty('GIT_DIR')
    expect(env).not.toHaveProperty('GITHUB_TOKEN')
  })

  it('has no empty folder in the PATH, which would be the current one', () => {
    expect(skillsEnvironment({}, null)['PATH']?.split(':')).not.toContain('')
  })
})

describe('the result of the check', () => {
  it('gives the state of each skill by its folder', async () => {
    const { updates, checkedAt } = await check(
      output([
        { name: 'a', status: 'outdated' },
        { name: 'b', status: 'up_to_date' },
        { name: 'c', status: 'skipped', reason: 'Deleted upstream' },
        { name: 'd', status: 'skipped', reason: 'No skill path recorded' },
        { name: 'e', status: 'failed', error: 'Authentication failed\nmore' },
        { name: 'f', status: 'something new' }
      ])
    )
    expect(checkedAt).toBe(42)
    // There is no such folder, so nothing says that its files are those that were installed.
    const unread = { changedLocally: true, asOf: 42 }
    const folder = (name: string): string => join(home, '.agents', 'skills', name)
    expect(updates).toEqual([
      { folder: folder('a'), state: 'available', reason: null, ...unread },
      { folder: folder('b'), state: 'current', reason: null, ...unread },
      { folder: folder('c'), state: 'gone', reason: null, ...unread },
      { folder: folder('d'), state: 'unknown', reason: 'No skill path recorded', ...unread },
      { folder: folder('e'), state: 'unknown', reason: 'Authentication failed', ...unread },
      { folder: folder('f'), state: 'unknown', reason: null, ...unread }
    ])
  })

  it.each([
    ['a timeout', output('', { timedOut: true }), 'the repositories took too long to answer'],
    ['no JSON', output('', { stderr: 'Error: broken\n  at x' }), 'Error: broken'],
    ['nothing at all', output(''), 'the skills package gave no result'],
    ['a failure of the whole check', output([{ status: 'failed', error: 'Invalid lock file' }]), 'Invalid lock file']
  ])('rejects on %s', async (_name, result, message) => {
    await expect(check(result)).rejects.toThrow(message)
  })
})

describe('updatesInForce', () => {
  it('leaves out a skill that was not installed or has changed since the check', () => {
    const update = (folder: string) => ({ folder, state: 'available' as const, reason: null, changedLocally: false, asOf: 100 })
    const read = { updates: ['/a', '/b', '/c', '/gone'].map(update) }
    const skills = [
      { folder: '/a', installedFrom: 'x/y', updatedAt: 100 },
      { folder: '/b', installedFrom: 'x/y', updatedAt: 101 },
      { folder: '/c', installedFrom: null, updatedAt: 1 },
      { folder: '/new', installedFrom: 'x/y', updatedAt: 1 }
    ]
    expect([...updatesInForce(skills, read).keys()]).toEqual(['/a'])
  })
})

const write = async (dir: string, body: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${dir.split('/').pop()}\ndescription: x\n---\n${body}\n`)
}

describe('isAsInstalled', () => {
  it('knows the tree id git gives to the folder, and any change to it', async () => {
    const repository = join(home, 'repository')
    const folder = join(repository, 'skills', 'a')
    await write(folder, 'One')
    // Git orders `lib/` after `lib-x` and before `lib0`.
    for (const path of ['lib/deep/x.md', 'lib-x', 'lib0', 'run.sh']) {
      await mkdir(join(folder, path, '..'), { recursive: true })
      await writeFile(join(folder, path), path)
    }
    await chmod(join(folder, 'run.sh'), 0o755)
    await symlink('SKILL.md', join(folder, 'link.md'))
    initRepo(repository)
    git(repository, 'add', '.')
    git(repository, 'commit', '-qm', 'one')
    const hash = git(repository, 'rev-parse', 'HEAD:skills/a')
    expect(await isAsInstalled(folder, hash)).toBe(true)
    await writeFile(join(folder, '.DS_Store'), 'x')
    expect(await isAsInstalled(folder, hash)).toBe(true)
    await writeFile(join(folder, 'mine.md'), 'x')
    expect(await isAsInstalled(folder, hash)).toBe(false)
  })

  it('knows both hashes of the files, and says false when it cannot tell', async () => {
    const folder = join(home, 'a')
    await write(folder, 'One\r\nTwo')
    const files = await readFiles(folder)
    const hashes = [contentHash(files), earlierContentHash(files)]
    for (const hash of hashes) expect(await isAsInstalled(folder, hash)).toBe(true)
    await writeFile(join(folder, 'SKILL.md'), 'Mine')
    for (const hash of [...hashes, '', 'f'.repeat(64)]) expect(await isAsInstalled(folder, hash)).toBe(false)
    expect(await isAsInstalled(join(home, 'none'), hashes[0]!)).toBe(false)
  })
})

describe('the update', () => {
  const store = (name: string): string => join(home, '.agents', 'skills', name)

  /** `a` and `b` are as they were installed, `mine` has a change. */
  async function setup(result: SkillsOutput = output([])) {
    const skills: Record<string, unknown> = {}
    for (const name of ['a', 'b', 'mine']) {
      await write(store(name), 'One')
      skills[name] = { sourceType: 'github', skillFolderHash: earlierContentHash(await readFiles(store(name))) }
    }
    await write(store('mine'), 'Mine')
    await writeFile(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills }))
    const run = vi.fn<(names: readonly string[]) => Promise<SkillsOutput>>(() => Promise.resolve(result))
    const trashed: string[] = []
    const trash = vi.fn(async (path: string) => void trashed.push(await readFile(join(path, 'SKILL.md'), 'utf8')))
    const readSkills = async () => ['a', 'b', 'mine'].map((n) => ({ folder: store(n), installedFrom: 'x/y' }) as Skill)
    const { updateSkills } = createSkillUpdater({ gitPath: null, home, env: {}, run, trash, readSkills })
    return { updateSkills, run, trash, trashed }
  }

  it('updates the skills in one run, and says why one was not', async () => {
    const { updateSkills, run, trash } = await setup(
      output([
        { name: 'a', status: 'updated' },
        { name: 'b', status: 'failed', error: 'Authentication failed\nmore' }
      ])
    )
    const targets = ['b', 'a', 'b'].map((name) => ({ folder: store(name), overwrite: false }))
    const [b, a] = [
      { folder: store('b'), refusal: 'Authentication failed', copyInTrash: false },
      { folder: store('a'), refusal: null, copyInTrash: false }
    ]
    expect(await updateSkills(targets)).toEqual([b, a, b])
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toEqual(['b', 'a'])
    expect(trash).not.toHaveBeenCalled()
  })

  it('puts a copy of a changed skill in the Trash before it updates', async () => {
    const { updateSkills, run, trash, trashed } = await setup(output([{ name: 'mine', status: 'updated' }]))
    run.mockImplementation(() => {
      expect(trashed).toHaveLength(1)
      return Promise.resolve(output([{ name: 'mine', status: 'updated' }]))
    })
    expect(await updateSkills([{ folder: store('mine'), overwrite: true }])).toEqual([
      { folder: store('mine'), refusal: null, copyInTrash: true }
    ])
    expect(trashed[0]).toContain('Mine')
    expect(trash.mock.calls[0]?.[0]).toMatch(/\/mine$/)
    expect(trash.mock.calls[0]?.[0]).not.toBe(store('mine'))
  })

  it('leaves a changed skill when the developer was not told, or its copy cannot be made', async () => {
    const { updateSkills, run, trash } = await setup()
    expect(await updateSkills([{ folder: store('mine'), overwrite: false }])).toEqual([
      { folder: store('mine'), refusal: 'its files have changed since the check', copyInTrash: false }
    ])
    trash.mockRejectedValue(new Error('the Trash is full'))
    expect(await updateSkills([{ folder: store('mine'), overwrite: true }])).toEqual([
      { folder: store('mine'), refusal: 'the Trash is full', copyInTrash: false }
    ])
    expect(run).not.toHaveBeenCalled()
  })

  it('never names a folder that is not an installed skill', async () => {
    const { updateSkills, run } = await setup()
    const [outcome] = await updateSkills([{ folder: '/etc', overwrite: true }])
    expect(outcome?.refusal).toBe('it is no longer an installed skill')
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['gone from its repository', output([{ name: 'a', status: 'skipped', reason: 'Deleted upstream' }]), 'its repository no longer has it'],
    ['not in the result', output([]), 'the update gave no result']
  ])('refuses a skill that is %s', async (_name, result, refusal) => {
    const { updateSkills } = await setup(result)
    expect((await updateSkills([{ folder: store('a'), overwrite: false }]))[0]?.refusal).toBe(refusal)
  })

  it('never runs the package without names, which would update every skill, or with an option', async () => {
    await expect(runUpdate([], {})).rejects.toThrow()
    await expect(runUpdate(['a', '--all'], {})).rejects.toThrow()
  })
})

describe('the skills package', () => {
  it('compares the lock file with a repository without changing it, then updates', async () => {
    const gitPath = await findTool('git')
    const repository = join(home, 'repository')
    const names = ['same', 'edited', 'behind', 'removed']
    for (const name of names) {
      await write(join(repository, 'skills', name), 'One')
      await write(join(home, '.agents', 'skills', name), 'One')
    }
    initRepo(repository)
    git(repository, 'add', '.')
    git(repository, 'commit', '-qm', 'one')
    // The package takes no path in a `file:` address.
    const url = 'https://git.example.com/tools/skills.git'
    await writeFile(join(home, '.gitconfig'), `[url "file://${repository}"]\n\tinsteadOf = ${url}\n`)
    const installedHash = async (name: string): Promise<string> =>
      earlierContentHash(await readFiles(join(home, '.agents', 'skills', name)))
    const hashes = new Map(await Promise.all(names.map(async (name) => [name, await installedHash(name)] as const)))
    const skills = Object.fromEntries(
      names.map((name) => [
        name,
        {
          source: url,
          sourceType: 'git',
          sourceUrl: url,
          skillPath: `skills/${name}/SKILL.md`,
          // As an earlier version of the package computed it: this one finds every such skill outdated.
          skillFolderHash: hashes.get(name),
          installedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }
      ])
    )
    const lockFile = join(home, '.agents', '.skill-lock.json')
    await writeFile(lockFile, JSON.stringify({ version: 3, skills }))
    await write(join(home, '.agents', 'skills', 'edited'), 'Mine')
    await write(join(repository, 'skills', 'behind'), 'Two\r\nlines')
    await mkdir(join(repository, 'skills', 'behind', 'references'))
    await writeFile(join(repository, 'skills', 'behind', 'references', 'More.md'), 'More')
    await writeFile(join(repository, 'skills', 'behind', 'metadata.json'), '{}')
    await rm(join(repository, 'skills', 'removed'), { recursive: true })
    git(repository, 'add', '-A')
    git(repository, 'commit', '-qm', 'two')

    const before = await readFile(lockFile, 'utf8')
    const env = { ...process.env, HOME: home }
    const checker = createSkillUpdateChecker({ gitPath, home, env })
    const read = async () =>
      Object.fromEntries((await checker.check()).updates.map((u) => [basename(u.folder), [u.state, u.changedLocally]]))
    expect(await read()).toEqual({
      same: ['current', false],
      edited: ['available', true],
      behind: ['available', false],
      removed: ['gone', false]
    })
    expect(await readFile(lockFile, 'utf8')).toBe(before)

    const folder = (name: string): string => join(home, '.agents', 'skills', name)
    const updater = createSkillUpdater({
      gitPath,
      home,
      env,
      readSkills: async () => names.map((name) => ({ folder: folder(name), installedFrom: 'x' }) as Skill),
      trash: (path) => rename(path, join(home, 'trashed'))
    })
    const asked = ['edited', 'behind', 'removed'].map((name) => ({ folder: folder(name), overwrite: name === 'edited' }))
    expect(await updater.updateSkills(asked)).toEqual([
      { folder: folder('edited'), refusal: null, copyInTrash: true },
      { folder: folder('behind'), refusal: null, copyInTrash: false },
      { folder: folder('removed'), refusal: 'its repository no longer has it', copyInTrash: false }
    ])
    expect(await readFile(join(home, 'trashed', 'SKILL.md'), 'utf8')).toContain('Mine')
    expect(await readFile(join(folder('edited'), 'SKILL.md'), 'utf8')).toContain('One')
    expect(await readFile(join(folder('behind'), 'references', 'More.md'), 'utf8')).toBe('More')
    // The hash that this version writes is one the cockpit knows.
    expect(await read()).toMatchObject({ edited: ['current', false], behind: ['current', false], same: ['current', false] })
  }, 30_000)
})
