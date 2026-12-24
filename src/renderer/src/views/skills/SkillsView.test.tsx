import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { SkillsRead } from '@shared/skills'
import { makeSkill } from '../../mock/skills'
import { testSnapshot } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { SkillsView } from './SkillsView'

const HOUR = 3_600_000

function skillsRead(now = Date.now()): SkillsRead {
  return {
    readAt: now,
    warnings: [],
    skills: [
      makeSkill({ name: 'tdd', description: 'Test first.', installedFrom: 'mattpocock/skills', updatedAt: now - 3 * HOUR, usage: { count: 12, lastUsedAt: now - 5 * HOUR } }),
      makeSkill({ name: 'tidy-up', description: 'Cleans up branches.', invocation: 'manual' }),
      makeSkill({ name: 'house-style', description: null, invocation: 'agent-only' }),
      makeSkill({ name: 'review', scope: 'project', project: 'alpha' }),
      makeSkill({ agent: 'cursor', name: 'add-icon', invocation: 'manual', scope: 'built-in' }),
      makeSkill({ agent: 'codex', name: 'tdd', description: 'Test first.' })
    ]
  }
}

async function setup(read: SkillsRead = skillsRead(), onBack = vi.fn()): Promise<{ fake: FakeApi; onBack: typeof onBack }> {
  const fake = createFakeApi(testSnapshot(), undefined, read)
  renderWithApi(<SkillsView onBack={onBack} />, fake)
  await screen.findByText(/^Skill folders read/)
  return { fake, onBack }
}

const table = (agent: string) => screen.getByRole('table', { name: `Skills of ${agent}` })
const rowOf = (agent: string, name: string) => within(table(agent)).getByText(name).closest('tr') as HTMLElement

describe('SkillsView', () => {
  it('says it is reading, then lists the skills of each agent', async () => {
    const fake = createFakeApi(testSnapshot(), undefined, skillsRead())
    renderWithApi(<SkillsView onBack={() => undefined} />, fake)
    expect(screen.getByRole('status').textContent).toContain('Reading the skill folders')

    expect(await screen.findByRole('table', { name: 'Skills of Claude Code' })).toBeTruthy()
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(5)
    expect(within(table('Cursor')).getAllByRole('row')).toHaveLength(2)
    expect(within(table('Codex')).getAllByRole('row')).toHaveLength(2)
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Skills' }))
  })

  it('counts the skills and those the agent may start by itself', async () => {
    await setup()
    expect(screen.getByText(/^6 skills/).textContent).toBe('6 skills · 4 the agent may start by itself')
  })

  it('shows what a skill does, how it starts, where it comes from, when it was last used and when it changed', async () => {
    await setup()
    const cells = within(rowOf('Claude Code', 'tdd')).getAllByRole('cell').map((c) => c.textContent)
    expect(cells).toEqual(['tdd~/.claude/skills/tdd', 'Test first.', 'Automatic', 'Installed from mattpocock/skills', 'Last 7 days', '3 h ago'])
    expect(within(rowOf('Claude Code', 'tdd')).getByText('Last 7 days').title).toMatch(/ · 12 uses in all$/)

    expect(within(rowOf('Claude Code', 'tidy-up')).getByText('Manual').title).toBe('It starts only when you name it')
    expect(within(rowOf('Claude Code', 'house-style')).getByText('Agent only')).toBeTruthy()
    expect(within(rowOf('Claude Code', 'house-style')).getByText('No description')).toBeTruthy()
    expect(within(rowOf('Claude Code', 'review')).getByText('Project alpha')).toBeTruthy()
    expect(within(rowOf('Cursor', 'add-icon')).getByText('Built-in')).toBeTruthy()
  })

  it('tells a Claude Code skill never used from an agent whose uses are not read', async () => {
    await setup()
    expect(within(rowOf('Claude Code', 'tidy-up')).getByText('Never')).toBeTruthy()
    expect(within(rowOf('Codex', 'tdd')).getByTitle('The uses of Codex are not read').textContent).toBe('—')
  })

  it('keeps one agent when its button is pressed', async () => {
    await setup()
    const agents = screen.getByRole('group', { name: 'Agent' })
    expect(within(agents).getByRole('button', { name: 'All agents 6' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(agents).getByRole('button', { name: 'Codex 1' }))
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(table('Codex')).toBeTruthy()
    expect(within(agents).getByRole('button', { name: 'Codex 1' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the automatic or the manual skills, and says how many of each agent are shown', async () => {
    await setup()
    const invocation = screen.getByRole('group', { name: 'Invocation' })
    fireEvent.click(within(invocation).getByRole('button', { name: 'Manual' }))
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(2)
    expect(screen.getByRole('region', { name: 'Claude Code' }).textContent).toContain('1 of 4')
    expect(screen.queryByRole('table', { name: 'Skills of Codex' })).toBeNull()

    fireEvent.click(within(invocation).getByRole('button', { name: 'Automatic' }))
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(4)
    expect(screen.queryByRole('table', { name: 'Skills of Cursor' })).toBeNull()
  })

  it('keeps the skills of one source, and offers only the sources that have a skill', async () => {
    await setup()
    const source = screen.getByRole('group', { name: 'Source' })
    expect(within(source).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All sources',
      'Personal 3',
      'Installed 1',
      'Project 1',
      'Built-in 1'
    ])

    fireEvent.click(within(source).getByRole('button', { name: 'Personal 3' }))
    expect(within(source).getByRole('button', { name: 'Personal 3' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('region', { name: 'Claude Code' }).textContent).toContain('2 of 4')
    expect(within(table('Claude Code')).queryByText('tdd')).toBeNull()
    expect(within(table('Codex')).getByText('tdd')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Skills of Cursor' })).toBeNull()

    fireEvent.click(within(source).getByRole('button', { name: 'Installed 1' }))
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(within(rowOf('Claude Code', 'tdd')).getByText('Installed from mattpocock/skills')).toBeTruthy()
  })

  it('filters by text and offers to clear filters without results', async () => {
    await setup()
    const filter = screen.getByRole('textbox', { name: 'Filter skills' })
    fireEvent.change(filter, { target: { value: 'tidy' } })
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(2)

    fireEvent.change(filter, { target: { value: 'nothing-like-this' } })
    expect(screen.queryByRole('table')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filters' }))
    expect(screen.getAllByRole('table')).toHaveLength(3)
    expect((filter as HTMLInputElement).value).toBe('')
  })

  it('reads again on Refresh and keeps the earlier read on screen meanwhile', async () => {
    const { fake } = await setup()
    let finish: (read: SkillsRead) => void = () => undefined
    fake.api.getSkills.mockImplementationOnce(() => new Promise<SkillsRead>((resolve) => (finish = resolve)))

    const refresh = screen.getByRole('button', { name: 'Refresh' })
    fireEvent.click(refresh)
    expect(fake.api.getSkills).toHaveBeenCalledTimes(2)
    expect((refresh as HTMLButtonElement).disabled).toBe(true)
    expect(table('Claude Code')).toBeTruthy()

    finish({ readAt: Date.now(), warnings: [], skills: [makeSkill({ name: 'only-one' })] })
    await waitFor(() => expect((refresh as HTMLButtonElement).disabled).toBe(false))
    expect(within(table('Claude Code')).getAllByRole('row')).toHaveLength(2)
    expect(screen.queryByRole('table', { name: 'Skills of Codex' })).toBeNull()
  })

  it('lists the warnings of the read with the agent and the path', async () => {
    await setup({
      ...skillsRead(),
      warnings: [{ code: 'broken-link', agent: 'claude', path: '/Users/alex/.claude/skills/old-flow' }]
    })
    const warnings = screen.getByRole('list', { name: 'Warnings' })
    expect(within(warnings).getByRole('listitem').textContent).toBe(
      'A link to a skill folder that is goneClaude Code~/.claude/skills/old-flow'
    )
  })

  it('shows the warnings about one skills folder as one line with the names', async () => {
    const dir = '/Users/alex/dev/alpha/.agents/skills'
    await setup({
      ...skillsRead(),
      warnings: ['ask', 'tdd', 'teach'].map((name) => ({ code: 'no-skill-file', agent: 'codex', path: `${dir}/${name}` }))
    })
    const items = within(screen.getByRole('list', { name: 'Warnings' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      '3 folders with no SKILL.mdCodex~/dev/alpha/.agents/skillsask, tdd, teach'
    ])
  })

  it('says so when there is no skill at all', async () => {
    await setup({ readAt: Date.now(), warnings: [], skills: [] })
    expect(screen.getByText('No skills found')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows a failed read and tries again', async () => {
    const fake = createFakeApi(testSnapshot(), undefined, skillsRead())
    fake.api.getSkills.mockImplementationOnce(() => Promise.reject(new Error('EACCES')))
    renderWithApi(<SkillsView onBack={() => undefined} />, fake)
    expect((await screen.findByRole('alert')).textContent).toContain('Could not read the skills: EACCES')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('table', { name: 'Skills of Claude Code' })).toBeTruthy()
  })

  it('goes back with the button and with Escape, but not while typing in the filter', async () => {
    const { onBack } = await setup()
    const filter = screen.getByRole('textbox', { name: 'Filter skills' })
    fireEvent.change(filter, { target: { value: 'tdd' } })
    fireEvent.keyDown(filter, { key: 'Escape' })
    expect((filter as HTMLInputElement).value).toBe('')
    expect(onBack).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    expect(onBack).toHaveBeenCalledTimes(2)
  })

  it('focuses the filter on "/"', async () => {
    await setup()
    fireEvent.keyDown(window, { key: '/' })
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Filter skills' }))
  })
})
