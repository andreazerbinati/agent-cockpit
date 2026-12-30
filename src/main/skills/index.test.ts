import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Skill } from '@shared/skills'
import { createSkillReader } from './index'

let home: string

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'cockpit-skills-')))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

/** Writes `<dir>/SKILL.md` with the given front matter lines. */
async function skill(dir: string, lines: string[] = ['description: Does things.']): Promise<void> {
  await write(join(dir, 'SKILL.md'), `---\n${lines.join('\n')}\n---\n\n# Body\n`)
}

const read = (projects: { id: string; name: string; path: string }[] = []) =>
  createSkillReader({ home, now: () => 42 }).read(projects)

const named = (skills: Skill[], agent: string, name: string): Skill => {
  const found = skills.filter((s) => s.agent === agent && s.name === name)
  expect(found).toHaveLength(1)
  return found[0] as Skill
}

describe('createSkillReader', () => {
  it('reads nothing from an empty home', async () => {
    expect(await read()).toEqual({ skills: [], readAt: 42, warnings: [] })
  })

  it('reads a personal Claude Code skill with the facts of its file', async () => {
    const dir = join(home, '.claude', 'skills', 'tidy-up')
    await skill(dir, ['name: tidy-up', 'description: "Cleans   up\n  finished work."'])
    await utimes(join(dir, 'SKILL.md'), 1000, 2000)

    const { skills, warnings } = await read()
    expect(warnings).toEqual([])
    expect(skills).toEqual([
      {
        id: `claude:${dir}`,
        agent: 'claude',
        scope: 'personal',
        name: 'tidy-up',
        description: 'Cleans up finished work.',
        invocation: 'auto',
        path: dir,
        project: null,
        projectId: null,
        plugin: null,
        isLink: false,
        folder: dir,
        installedFrom: null,
        updatedAt: 2_000_000,
        usage: null
      }
    ])
  })

  it('names a skill after its folder when the front matter has no name', async () => {
    await skill(join(home, '.claude', 'skills', 'folder-name'))
    expect((await read()).skills[0]?.name).toBe('folder-name')
  })

  it('tells who can start a Claude Code skill', async () => {
    const base = join(home, '.claude', 'skills')
    await skill(join(base, 'a-auto'))
    await skill(join(base, 'b-manual'), ['description: x', 'disable-model-invocation: true'])
    await skill(join(base, 'c-agent'), ['description: x', 'user-invocable: false'])
    await skill(join(base, 'd-both'), ['description: x', 'disable-model-invocation: true', 'user-invocable: false'])
    await skill(join(base, 'e-explicit'), ['description: x', 'disable-model-invocation: false', 'user-invocable: true'])

    expect((await read()).skills.map((s) => [s.name, s.invocation])).toEqual([
      ['a-auto', 'auto'],
      ['b-manual', 'manual'],
      ['c-agent', 'agent-only'],
      ['d-both', 'manual'],
      ['e-explicit', 'auto']
    ])
  })

  it('follows a link into the shared store and says where the skill was installed from', async () => {
    const store = join(home, '.agents', 'skills')
    await skill(join(store, 'tdd'), ['name: tdd', 'description: Test first.'])
    await skill(join(store, 'unlocked'))
    await write(
      join(home, '.agents', '.skill-lock.json'),
      JSON.stringify({ version: 3, skills: { tdd: { source: 'mattpocock/skills', sourceType: 'github' } } })
    )
    await mkdir(join(home, '.claude', 'skills'), { recursive: true })
    await symlink('../../.agents/skills/tdd', join(home, '.claude', 'skills', 'tdd'))

    const { skills, warnings } = await read()
    expect(warnings).toEqual([])
    const claude = named(skills, 'claude', 'tdd')
    expect(claude.path).toBe(join(home, '.claude', 'skills', 'tdd'))
    expect(claude.installedFrom).toBe('mattpocock/skills')
    expect(claude).toMatchObject({ isLink: true, folder: join(store, 'tdd') })
    expect(named(skills, 'codex', 'tdd')).toMatchObject({ isLink: false, folder: join(store, 'tdd') })
    // Codex reads the shared store itself.
    expect(named(skills, 'codex', 'tdd')).toMatchObject({ scope: 'personal', installedFrom: 'mattpocock/skills' })
    expect(named(skills, 'codex', 'unlocked').installedFrom).toBeNull()
    expect(skills.filter((s) => s.agent === 'claude')).toHaveLength(1)
  })

  it('survives a lock file that is not what it expects', async () => {
    await skill(join(home, '.agents', 'skills', 'a'))
    await write(join(home, '.agents', '.skill-lock.json'), '{"skills": ["not", "a", "map"]')
    expect((await read()).skills.map((s) => s.installedFrom)).toEqual([null])
  })

  it('reads the skills synced from the Claude account, not the folder that holds them', async () => {
    const bucket = join(home, '.claude', 'skills', 'synced', 'acc_org')
    await skill(join(bucket, 'pdf'), ['name: pdf', 'description: Works with PDF files.'])
    await write(join(bucket, 'manifest.json'), '{}')
    await mkdir(join(home, '.claude', 'skills', 'synced', '.bucket-acc_org'))

    const { skills, warnings } = await read()
    expect(warnings).toEqual([])
    expect(skills.map((s) => [s.scope, s.name])).toEqual([['account', 'pdf']])
  })

  it('reads the skills a plugin lists in its manifest and those of its default folder', async () => {
    const plugin = join(home, '.claude', 'plugins', 'synced', 'acc_org', '58da')
    await write(
      join(plugin, '.claude-plugin', 'plugin.json'),
      JSON.stringify({
        name: 'matt-skills',
        skills: ['./skills/engineering/tdd', './skills/productivity', '../../outside', './skills/engineering/tdd']
      })
    )
    await skill(join(plugin, 'skills', 'engineering', 'tdd'), ['name: tdd', 'description: Test first.'])
    await skill(join(plugin, 'skills', 'engineering', 'not-listed'))
    await skill(join(plugin, 'skills', 'productivity', 'grilling'), ['name: grilling', 'description: Asks.'])
    await skill(join(plugin, 'skills', 'direct'), ['name: direct', 'description: In the default folder.'])
    await skill(join(plugin, '.claude', 'skills', 'verify'))
    await skill(join(home, '.claude', 'plugins', 'synced', 'outside'))

    const { skills, warnings } = await read()
    expect(warnings).toEqual([])
    expect(skills.map((s) => [s.scope, s.plugin, s.name])).toEqual([
      ['plugin', 'matt-skills', 'direct'],
      ['plugin', 'matt-skills', 'grilling'],
      ['plugin', 'matt-skills', 'tdd']
    ])
  })

  it('reads a plugin that is one skill, and skips a folder with no manifest', async () => {
    const bucket = join(home, '.claude', 'plugins', 'synced', 'acc_org')
    await write(join(bucket, 'single', '.claude-plugin', 'plugin.json'), '{}')
    await skill(join(bucket, 'single'), ['description: The whole plugin.'])
    await skill(join(bucket, 'no-manifest', 'skills', 'x'))
    await write(join(bucket, 'only-mcp', '.claude-plugin', 'plugin.json'), '{"name":"gitlab"}')

    expect((await read()).skills.map((s) => [s.plugin, s.name])).toEqual([['single', 'single']])
  })

  it('reads the Cursor folders, with the built-in ones apart', async () => {
    await skill(join(home, '.cursor', 'skills', 'update-ds'), ['description: x', 'disable-model-invocation: true'])
    await skill(join(home, '.cursor', 'skills-cursor', 'canvas'))
    await write(join(home, '.cursor', 'skills-cursor', '.sync-manifest.json'), '{}')

    const { skills, warnings } = await read()
    expect(warnings).toEqual([])
    expect(skills.map((s) => [s.agent, s.scope, s.name, s.invocation])).toEqual([
      ['cursor', 'personal', 'update-ds', 'manual'],
      ['cursor', 'built-in', 'canvas', 'auto']
    ])
  })

  it('reads the Codex folders and the policy beside each skill', async () => {
    const system = join(home, '.codex', 'skills', '.system')
    await skill(join(system, 'imagegen'), ['name: "imagegen"', 'description: "Makes images."'])
    await write(join(system, 'imagegen', 'agents', 'openai.yaml'), 'interface:\n  display_name: "Image"\n')
    await skill(join(home, '.codex', 'skills', 'mine'), ['description: x', 'disable-model-invocation: true'])
    await write(
      join(home, '.codex', 'skills', 'explicit', 'agents', 'openai.yaml'),
      'policy:\n  allow_implicit_invocation: false\n'
    )
    await skill(join(home, '.codex', 'skills', 'explicit'))

    expect((await read()).skills.map((s) => [s.agent, s.scope, s.name, s.invocation])).toEqual([
      ['codex', 'personal', 'explicit', 'manual'],
      // The front matter key of the other agents means nothing to Codex.
      ['codex', 'personal', 'mine', 'auto'],
      ['codex', 'built-in', 'imagegen', 'auto']
    ])
  })

  it('reads the skill folders of the projects it is given, per agent', async () => {
    const project = { id: join(home, 'dev', 'alpha'), name: 'alpha', path: join(home, 'dev', 'alpha') }
    await skill(join(project.path, '.claude', 'skills', 'review'))
    await skill(join(project.path, '.cursor', 'skills', 'fe-qa'))
    await skill(join(project.path, '.agents', 'skills', 'grill-me'))
    await skill(join(home, 'dev', 'bravo', '.claude', 'skills', 'not-asked'))

    const { skills } = await read([project])
    expect(skills.map((s) => [s.agent, s.scope, s.name, s.project, s.projectId])).toEqual([
      ['claude', 'project', 'review', 'alpha', project.id],
      ['cursor', 'project', 'fe-qa', 'alpha', project.id],
      ['codex', 'project', 'grill-me', 'alpha', project.id]
    ])
  })

  it('gives each Claude Code skill the uses recorded under the name it is started with', async () => {
    const claude = join(home, '.claude')
    const plugin = join(claude, 'plugins', 'synced', 'acct', 'p1')
    await skill(join(claude, 'skills', 'grill'))
    await skill(join(claude, 'skills', 'unused'))
    await skill(join(claude, 'skills', 'synced', 'acct', 'docs'))
    await write(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes' }))
    await skill(join(plugin, 'skills', 'grill'))
    await skill(join(home, '.agents', 'skills', 'grill'))
    await write(
      join(home, '.claude.json'),
      JSON.stringify({
        skillUsage: {
          grill: { usageCount: 3, lastUsedAt: 9000 },
          'anthropic-skills:docs': { usageCount: 4, lastUsedAt: 8000 },
          'notes:grill': { usageCount: 1, lastUsedAt: 7000 }
        }
      })
    )

    expect((await read()).skills.map((s) => [s.agent, s.scope, s.name, s.usage])).toEqual([
      ['claude', 'personal', 'grill', { count: 3, lastUsedAt: 9000 }],
      ['claude', 'personal', 'unused', null],
      ['claude', 'account', 'docs', { count: 4, lastUsedAt: 8000 }],
      ['claude', 'plugin', 'grill', { count: 1, lastUsedAt: 7000 }],
      // The record is Claude Code's: it says nothing about the other agents.
      ['codex', 'personal', 'grill', null]
    ])
  })

  it('orders by agent, then scope, then name', async () => {
    await skill(join(home, '.codex', 'skills', 'a'))
    await skill(join(home, '.cursor', 'skills-cursor', 'a'))
    await skill(join(home, '.cursor', 'skills', 'z'))
    await skill(join(home, '.claude', 'skills', 'synced', 'b', 'a'))
    await skill(join(home, '.claude', 'skills', 'z'))
    await skill(join(home, '.claude', 'skills', 'b'))

    expect((await read()).skills.map((s) => `${s.agent}/${s.scope}/${s.name}`)).toEqual([
      'claude/personal/b',
      'claude/personal/z',
      'claude/account/a',
      'cursor/personal/z',
      'cursor/built-in/a',
      'codex/personal/a'
    ])
  })

  it('warns about what does not load, by code and path', async () => {
    const base = join(home, '.claude', 'skills')
    await mkdir(join(base, 'empty-folder'), { recursive: true })
    await symlink(join(home, 'gone'), join(base, 'dangling'))
    await write(join(base, 'no-front-matter', 'SKILL.md'), '# Just a title\n')
    await write(join(base, 'README.md'), 'not a skill')
    await write(join(base, '.DS_Store'), '')
    await mkdir(join(home, '.cursor', 'skills-cursor', 'assets'), { recursive: true })

    const { skills, warnings } = await read()
    expect(warnings).toEqual([
      { code: 'broken-link', agent: 'claude', path: join(base, 'dangling') },
      { code: 'no-skill-file', agent: 'claude', path: join(base, 'empty-folder') },
      { code: 'no-description', agent: 'claude', path: join(base, 'no-front-matter', 'SKILL.md') }
    ])
    // A skill file with no description is still a skill the agent lists.
    expect(skills.map((s) => [s.name, s.description])).toEqual([['no-front-matter', null]])
  })
})
