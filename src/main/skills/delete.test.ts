import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { deletableSkills, type SkillFolder } from '@shared/skill-deletion'
import type { Skill } from '@shared/skills'
import { createSkillDeleter, type SkillDeleter, type SkillDeleterDeps } from './delete'
import { createSkillReader } from './index'
import { createSkillInstaller } from './installer'

// The `skills` package finds the home folder by itself, once, when it is loaded: one home for the file.
let home: string
let before: string | undefined

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'cockpit-delete-skills-')))
  before = process.env.HOME
  process.env.HOME = home
  // These tests delete for good: never in the real home.
  if (homedir() !== home) throw new Error('The home folder could not be replaced')
})

afterAll(async () => {
  process.env.HOME = before
  await rm(home, { recursive: true, force: true })
})

beforeEach(async () => {
  for (const name of await readdir(home)) await rm(join(home, name), { recursive: true, force: true })
  for (const dir of ['.claude/skills', '.cursor/skills', '.agents/skills', '.pi/agent/skills', 'trash']) {
    await mkdir(join(home, dir), { recursive: true })
  }
})

const lockFile = (): string => join(home, '.agents/.skill-lock.json')

async function skill(path: string, body = 'Body'): Promise<string> {
  const dir = join(home, path)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\ndescription: Does things.\n---\n\n${body}\n`)
  return dir
}

async function link(path: string, target: string): Promise<void> {
  await mkdir(dirname(join(home, path)), { recursive: true })
  await symlink(target, join(home, path))
}

/** Skills installed in the shared store, with a link for Claude Code and one for Pi. */
async function install(...names: string[]): Promise<void> {
  const skills: Record<string, unknown> = {}
  for (const name of names) {
    await skill(`.agents/skills/${name}`)
    await link(`.claude/skills/${name}`, `../../.agents/skills/${name}`)
    await link(`.pi/agent/skills/${name}`, `../../../.agents/skills/${name}`)
    skills[name] = {
      source: 'harbor-labs/skills',
      sourceType: 'github',
      sourceUrl: 'https://github.com/harbor-labs/skills.git',
      skillPath: `skills/${name}/SKILL.md`,
      skillFolderHash: 'abc',
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  }
  await writeFile(lockFile(), JSON.stringify({ version: 3, skills, dismissed: { findSkillsPrompt: true } }))
}

const readSkills = async (): Promise<Skill[]> => (await createSkillReader({ home }).read([])).skills
const inTrash = (): Promise<string[]> => readdir(join(home, 'trash'))
const lock = async () => JSON.parse(await readFile(lockFile(), 'utf8')) as { skills: object; dismissed: object }
const exists = (path: string): Promise<boolean> => lstat(join(home, path)).then(() => true, () => false)

/** What the interface sends for the folders that hold these paths. */
async function shown(...paths: string[]): Promise<SkillFolder[]> {
  const deletable = [...deletableSkills(await readSkills()).values()]
  return paths.map((path) => {
    const found = deletable.find(({ skills }) => skills.some((s) => s.path === join(home, path)))
    if (!found) throw new Error(`${path} cannot be deleted`)
    return { folder: found.folder, ids: found.skills.map((s) => s.id) }
  })
}

function deleter(overrides: Partial<SkillDeleterDeps> = {}): SkillDeleter {
  return createSkillDeleter({
    readSkills,
    trash: (path) => rename(path, join(home, 'trash', basename(path))),
    installer: createSkillInstaller(),
    ...overrides
  })
}

const refusals = async (targets: SkillFolder[], from = deleter()): Promise<(string | null)[]> =>
  (await from.deleteSkills(targets)).map((d) => d.refusal)

describe('deleting a skill the developer wrote', () => {
  it('moves its folder to the Trash, and touches nothing else', async () => {
    await skill('.claude/skills/tidy-up')
    await skill('.claude/skills/other')
    expect(await refusals(await shown('.claude/skills/tidy-up'))).toEqual([null])
    expect(await inTrash()).toEqual(['tidy-up'])
    expect((await readSkills()).map((s) => s.name)).toEqual(['other'])
  })

  it('takes the links of the other agents with the folder', async () => {
    await skill('.agents/skills/mine')
    await link('.claude/skills/mine', '../../.agents/skills/mine')
    expect(await refusals(await shown('.claude/skills/mine'))).toEqual([null])
    expect(await inTrash()).toEqual(['mine'])
    expect(await exists('.claude/skills/mine')).toBe(false)
  })

  it('removes only the links to a folder that is elsewhere', async () => {
    await skill('dev/mine')
    await link('.claude/skills/mine', '../../dev/mine')
    await link('.cursor/skills/mine', '../../dev/mine')
    expect(await refusals(await shown('.claude/skills/mine'))).toEqual([null])
    expect(await inTrash()).toEqual([])
    expect(await exists('dev/mine/SKILL.md')).toBe(true)
    expect(await readSkills()).toEqual([])
  })
})

describe('deleting an installed skill', () => {
  it('removes it for every agent and from the lock file, and leaves a copy in the Trash', async () => {
    await install('grill', 'tdd')
    expect(await refusals(await shown('.claude/skills/grill'))).toEqual([null])
    expect(await inTrash()).toEqual(['grill'])
    expect(await exists('trash/grill/SKILL.md')).toBe(true)
    for (const dir of ['.agents/skills', '.claude/skills', '.pi/agent/skills']) {
      expect(await readdir(join(home, dir))).toEqual(['tdd'])
    }
    const { skills, dismissed } = await lock()
    expect(Object.keys(skills)).toEqual(['tdd'])
    expect(dismissed).toEqual({ findSkillsPrompt: true })
  })

  it('deletes nothing when the copy cannot go to the Trash', async () => {
    await install('grill')
    const from = deleter({ trash: () => Promise.reject(new Error('the Trash is full')) })
    expect(await refusals(await shown('.claude/skills/grill'), from)).toEqual(['the Trash is full'])
    expect(await exists('.agents/skills/grill/SKILL.md')).toBe(true)
    expect(await exists('.claude/skills/grill')).toBe(true)
    expect(Object.keys((await lock()).skills)).toEqual(['grill'])
  })

  it('refuses when the installer would delete a folder that only has the same name', async () => {
    await install('grill')
    await rm(join(home, '.claude/skills/grill'))
    await skill('.claude/skills/grill', 'By hand')
    expect(await refusals(await shown('.agents/skills/grill'))).toEqual([
      `${join(home, '.claude/skills/grill')} has the same name and would be deleted with it`
    ])
    expect(await readFile(join(home, '.claude/skills/grill/SKILL.md'), 'utf8')).toContain('By hand')
    expect(await exists('.agents/skills/grill')).toBe(true)
    expect(await inTrash()).toEqual([])
  })

  it('deletes both when the one with the same name was selected too', async () => {
    await install('grill')
    await rm(join(home, '.claude/skills/grill'))
    await skill('.claude/skills/grill', 'By hand')
    const targets = await shown('.agents/skills/grill', '.claude/skills/grill')
    const trash = vi.fn((path: string) => rm(path, { recursive: true }))
    expect(await deleter({ trash }).deleteSkills(targets)).toEqual(targets.map(({ folder }) => ({ folder, refusal: null })))
    expect(trash).toHaveBeenCalledTimes(2)
    expect(await readSkills()).toEqual([])
  })

  it('says why the installer did not remove it', async () => {
    await install('grill')
    const installer = { remove: () => Promise.resolve('the lock file is busy'), findNamesake: () => Promise.resolve(null) }
    expect(await refusals(await shown('.claude/skills/grill'), deleter({ installer }))).toEqual(['the lock file is busy'])
  })
})

describe('what is no longer as it was shown', () => {
  it('refuses a folder that is not a personal skill, and deletes the others', async () => {
    await skill('.claude/skills/mine')
    await skill('.claude/skills/synced/acct/pdf')
    const [mine] = await shown('.claude/skills/mine')
    const outside = ['.claude/skills/synced/acct/pdf', '.claude', 'nowhere'].map((path) => ({ folder: join(home, path), ids: [] }))
    const refusal = 'it is no longer among the personal skills'
    expect(await refusals([...outside, mine!])).toEqual([refusal, refusal, refusal, null])
    expect(await inTrash()).toEqual(['mine'])
    expect(await exists('.claude/skills/synced/acct/pdf')).toBe(true)
  })

  it('refuses a folder that another agent has started to use', async () => {
    await skill('.agents/skills/mine')
    const targets = await shown('.agents/skills/mine')
    await link('.claude/skills/mine', '../../.agents/skills/mine')
    expect(await refusals(targets)).toEqual(['another agent has started to use it since it was shown'])
    expect(await exists('.agents/skills/mine')).toBe(true)
  })

  it('deletes a folder named twice once', async () => {
    await skill('.claude/skills/mine')
    const [mine] = await shown('.claude/skills/mine')
    const trash = vi.fn((path: string) => rm(path, { recursive: true }))
    expect(await refusals([mine!, mine!], deleter({ trash }))).toEqual([null, null])
    expect(trash).toHaveBeenCalledTimes(1)
  })
})
