import { describe, expect, it } from 'vitest'
import type { SkillsRead, SkillWarning } from '@shared/skills'
import { makeSkill } from '../mock/skills'
import { buildSkillsView, groupWarnings, lastUseBracket, NO_SKILL_FILTERS, shortRepository, sourceLabel, sourceOf, warningText } from './skills'

const read: SkillsRead = {
  readAt: 0,
  warnings: [],
  skills: [
    makeSkill({ name: 'tdd', description: 'Test first.', installedFrom: 'mattpocock/skills' }),
    makeSkill({ name: 'tidy-up', description: 'Cleans up branches.', invocation: 'manual' }),
    makeSkill({ name: 'house-style', invocation: 'agent-only' }),
    makeSkill({ agent: 'cursor', name: 'add-icon', invocation: 'manual' }),
    makeSkill({ agent: 'codex', name: 'tdd', description: 'Test first.' })
  ]
}

const names = (view: ReturnType<typeof buildSkillsView>) =>
  view.groups.map((g) => [g.agent, g.skills.map((s) => s.name)])

describe('shortRepository', () => {
  it('keeps an owner/name and shortens a clone URL', () => {
    expect(shortRepository('mattpocock/skills')).toBe('mattpocock/skills')
    expect(shortRepository('https://gitlab.example.com/group/tools/flow.git')).toBe('group/tools/flow')
    expect(shortRepository('git@gitlab.example.com:idp/skills.git')).toBe('idp/skills')
  })
})

describe('sourceLabel', () => {
  it('says where a skill comes from', () => {
    expect(sourceLabel(makeSkill({ name: 'a' }))).toBe('Personal')
    expect(sourceLabel(makeSkill({ name: 'a', installedFrom: 'git@host:idp/skills.git' }))).toBe('Installed from idp/skills')
    expect(sourceLabel(makeSkill({ name: 'a', scope: 'project', project: 'alpha' }))).toBe('Project alpha')
    expect(sourceLabel(makeSkill({ name: 'a', scope: 'account' }))).toBe('Claude account')
    expect(sourceLabel(makeSkill({ name: 'a', scope: 'plugin', plugin: 'notes' }))).toBe('Plugin notes')
    expect(sourceLabel(makeSkill({ name: 'a', scope: 'built-in' }))).toBe('Built-in')
  })
})

describe('sourceOf', () => {
  it('splits the personal skills into written by hand and installed, and keeps the other scopes', () => {
    expect(sourceOf(makeSkill({ name: 'a' }))).toBe('personal')
    expect(sourceOf(makeSkill({ name: 'a', installedFrom: 'owner/repo' }))).toBe('installed')
    // Only a personal skill can be installed: the lock file is about the personal store.
    expect(sourceOf(makeSkill({ name: 'a', scope: 'plugin', plugin: 'p', installedFrom: 'owner/repo' }))).toBe('plugin')
    expect(sourceOf(makeSkill({ name: 'a', scope: 'built-in' }))).toBe('built-in')
  })
})

describe('lastUseBracket', () => {
  const DAY = 24 * 3_600_000
  const now = 1000 * DAY

  it.each([
    [0, 'Last 7 days'],
    [7, 'Last 7 days'],
    [7.1, 'Last 30 days'],
    [30, 'Last 30 days'],
    [30.1, '1–3 months ago'],
    [90, '1–3 months ago'],
    [90.1, 'Over 3 months ago'],
    // A clock set back leaves a last use in the future.
    [-1, 'Last 7 days']
  ])('puts a use %s days ago in "%s"', (days, label) => {
    expect(lastUseBracket(now - days * DAY, now)).toBe(label)
  })
})

describe('groupWarnings', () => {
  const warning = (code: SkillWarning['code'], path: string, agent: SkillWarning['agent'] = 'claude'): SkillWarning => ({
    code,
    agent,
    path
  })

  it('makes one group per kind, agent and skills folder', () => {
    const groups = groupWarnings([
      warning('no-skill-file', '/p/.agents/skills/a', 'codex'),
      warning('broken-link', '/h/.claude/skills/old'),
      warning('no-skill-file', '/p/.agents/skills/b', 'codex'),
      warning('no-skill-file', '/h/.claude/skills/empty'),
      warning('broken-link', '/p/.agents/skills/c', 'codex')
    ])
    expect(groups).toEqual([
      { code: 'no-skill-file', agent: 'codex', dir: '/p/.agents/skills', names: ['a', 'b'] },
      { code: 'broken-link', agent: 'claude', dir: '/h/.claude/skills', names: ['old'] },
      { code: 'no-skill-file', agent: 'claude', dir: '/h/.claude/skills', names: ['empty'] },
      { code: 'broken-link', agent: 'codex', dir: '/p/.agents/skills', names: ['c'] }
    ])
  })

  it('counts a warning about a SKILL.md for the skill folder that holds it', () => {
    expect(
      groupWarnings([
        warning('no-description', '/h/.claude/skills/draft/SKILL.md'),
        warning('no-description', '/h/.claude/skills/other/SKILL.md'),
        warning('unreadable-file', '/h/.claude/skills/locked/SKILL.md')
      ])
    ).toEqual([
      { code: 'no-description', agent: 'claude', dir: '/h/.claude/skills', names: ['draft', 'other'] },
      { code: 'unreadable-file', agent: 'claude', dir: '/h/.claude/skills', names: ['locked'] }
    ])
  })
})

describe('warningText', () => {
  it('counts when there is more than one', () => {
    expect(warningText('no-skill-file', 1)).toBe('A folder with no SKILL.md')
    expect(warningText('no-skill-file', 22)).toBe('22 folders with no SKILL.md')
    expect(warningText('broken-link', 2)).toBe('2 links to skill folders that are gone')
  })
})

describe('buildSkillsView', () => {
  it('groups by agent and counts, with no filter', () => {
    const view = buildSkillsView(read, NO_SKILL_FILTERS)
    expect(names(view)).toEqual([
      ['claude', ['tdd', 'tidy-up', 'house-style']],
      ['cursor', ['add-icon']],
      ['codex', ['tdd']]
    ])
    expect(view.counts).toEqual({ all: 5, claude: 3, cursor: 1, codex: 1 })
    expect(view.automatic).toBe(3)
    expect(view.shown).toBe(5)
    expect(view.filtered).toBe(false)
  })

  it('keeps one agent', () => {
    const view = buildSkillsView(read, { ...NO_SKILL_FILTERS, agent: 'codex' })
    expect(names(view)).toEqual([['codex', ['tdd']]])
    expect(view.counts.all).toBe(5)
    expect(view.filtered).toBe(false)
  })

  it('keeps the skills the agent may start by itself, or only the manual ones', () => {
    expect(names(buildSkillsView(read, { ...NO_SKILL_FILTERS, invocation: 'auto' }))).toEqual([
      ['claude', ['tdd', 'house-style']],
      ['codex', ['tdd']]
    ])
    const manual = buildSkillsView(read, { ...NO_SKILL_FILTERS, invocation: 'manual' })
    expect(names(manual)).toEqual([
      ['claude', ['tidy-up']],
      ['cursor', ['add-icon']]
    ])
    expect(manual.filtered).toBe(true)
    expect(manual.groups[0]?.total).toBe(3)
  })

  it('counts the skills of each source and keeps one source', () => {
    const mixed: SkillsRead = {
      ...read,
      skills: [...read.skills, makeSkill({ name: 'pdf', scope: 'account' }), makeSkill({ agent: 'cursor', name: 'canvas', scope: 'built-in' })]
    }
    expect(buildSkillsView(mixed, NO_SKILL_FILTERS).sources).toEqual({
      personal: 4,
      installed: 1,
      project: 0,
      account: 1,
      plugin: 0,
      'built-in': 1
    })

    const personal = buildSkillsView(mixed, { ...NO_SKILL_FILTERS, source: 'personal' })
    expect(names(personal)).toEqual([
      ['claude', ['tidy-up', 'house-style']],
      ['cursor', ['add-icon']],
      ['codex', ['tdd']]
    ])
    expect(personal.filtered).toBe(true)
    expect(personal.groups[0]?.total).toBe(4)
    expect(names(buildSkillsView(mixed, { ...NO_SKILL_FILTERS, source: 'installed' }))).toEqual([['claude', ['tdd']]])
    expect(names(buildSkillsView(mixed, { ...NO_SKILL_FILTERS, source: 'personal', invocation: 'auto', agent: 'claude' }))).toEqual([
      ['claude', ['house-style']]
    ])
  })

  it('matches every word of the text against name, description, source and path', () => {
    const by = (text: string) => names(buildSkillsView(read, { ...NO_SKILL_FILTERS, text }))
    expect(by('  TIDY ')).toEqual([['claude', ['tidy-up']]])
    expect(by('test first')).toEqual([
      ['claude', ['tdd']],
      ['codex', ['tdd']]
    ])
    expect(by('mattpocock')).toEqual([['claude', ['tdd']]])
    expect(by('.cursor/skills')).toEqual([['cursor', ['add-icon']]])
    expect(by('tdd branches')).toEqual([])
  })

  it('shows nothing for an agent with no skills', () => {
    const view = buildSkillsView({ ...read, skills: read.skills.filter((s) => s.agent !== 'cursor') }, { ...NO_SKILL_FILTERS, agent: 'cursor' })
    expect(view.groups).toEqual([])
    expect(view.shown).toBe(0)
  })
})
