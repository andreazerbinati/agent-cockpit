import { describe, expect, it } from 'vitest'
import type { SkillsRead } from '@shared/skills'
import { makeSkill } from '../mock/skills'
import { buildSkillsView, NO_SKILL_FILTERS, shortRepository, sourceLabel } from './skills'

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
