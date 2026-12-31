import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import type { SkillUpdate, SkillUpdatesRead } from '@shared/skill-updates'
import type { Skill, SkillsRead } from '@shared/skills'
import { HOME } from '../../mock/factories'
import { makeSkill } from '../../mock/skills'
import { testSnapshot } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { SkillsView } from './SkillsView'

const now = Date.now()
const store = `${HOME}/.agents/skills`
const installed = (name: string, rest: Partial<Skill> = {}): Skill =>
  makeSkill({ name, isLink: true, folder: `${store}/${name}`, installedFrom: 'harbor-labs/skills', updatedAt: now - 1000, ...rest })
const SKILLS = [
  installed('grill'),
  installed('tdd'),
  installed('teach'),
  installed('triage'),
  makeSkill({ name: 'tidy-up' }),
  installed('grill', { agent: 'codex', isLink: false, path: `${store}/grill`, id: `codex:${store}/grill` })
]
const readOf = (skills: Skill[]): SkillsRead => ({ skills, readAt: now, warnings: [] })

const update = (name: string, state: SkillUpdate['state'], reason: string | null = null): SkillUpdate => ({
  folder: `${store}/${name}`,
  state,
  reason,
  changedLocally: false,
  asOf: now
})
const RESULT: SkillUpdatesRead = {
  checkedAt: now,
  updates: [update('grill', 'available'), update('tdd', 'current'), update('teach', 'gone'), update('triage', 'unknown', 'Timed out')]
}

async function setup(skills = SKILLS): Promise<FakeApi> {
  const fake = createFakeApi(testSnapshot(), undefined, readOf(skills))
  fake.api.checkSkillUpdates.mockResolvedValue(RESULT)
  renderWithApi(<SkillsView onBack={() => undefined} />, fake)
  await screen.findByText(/^Skill folders read/)
  return fake
}

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const check = (): Promise<void> => act(async () => void fireEvent.click(button('Check for updates')))
const row = (agent: string, name: string): HTMLElement =>
  within(screen.getByRole('table', { name: `Skills of ${agent}` })).getByText(name).closest('tr') as HTMLElement

describe('the check for updates', () => {
  it('runs only when asked, and is offered only when a skill is installed', async () => {
    const fake = await setup()
    expect(fake.api.checkSkillUpdates).not.toHaveBeenCalled()
    expect(screen.queryByText('Up to date')).toBeNull()
  })

  it('is not offered when no skill is installed', async () => {
    await setup([makeSkill({ name: 'tidy-up' })])
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull()
  })

  it('says the state on every row of an installed skill, and counts a shared folder once', async () => {
    await setup()
    await check()
    expect(row('Claude Code', 'grill').textContent).toContain('Update available')
    expect(row('Codex', 'grill').textContent).toContain('Update available')
    expect(row('Claude Code', 'tdd').textContent).toContain('Up to date')
    expect(row('Claude Code', 'teach').textContent).toContain('No longer in its repository')
    expect(within(row('Claude Code', 'triage')).getByText('Not checked').title).toBe('Timed out')
    expect(row('Claude Code', 'tidy-up').textContent).not.toMatch(/Up to date|Not checked/)
    expect(screen.getByText(/^1 update · checked/)).toBeTruthy()
  })

  it('cannot be started twice, and keeps the earlier states meanwhile', async () => {
    const fake = await setup()
    await check()
    fake.api.checkSkillUpdates.mockReturnValue(new Promise(() => undefined))
    await check()
    expect(button('Check for updates').disabled).toBe(true)
    expect(row('Claude Code', 'tdd').textContent).toContain('Up to date')
  })

  it('drops the state of a skill that changed after the check', async () => {
    const fake = await setup()
    await check()
    fake.api.getSkills.mockResolvedValue(readOf([installed('grill', { updatedAt: now + 1 }), installed('tdd')]))
    await act(async () => void fireEvent.click(button('Refresh')))
    expect(row('Claude Code', 'grill').textContent).not.toContain('Update available')
    expect(row('Claude Code', 'tdd').textContent).toContain('Up to date')
    expect(screen.getByText(/^No updates · checked/)).toBeTruthy()
  })

  it('says why it failed, and can be tried again', async () => {
    const fake = await setup()
    fake.api.checkSkillUpdates.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: the repositories took too long to answer"))
    await check()
    expect(screen.getByRole('alert').textContent).toBe('Could not check for updates: the repositories took too long to answer')
    await check()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(row('Claude Code', 'tdd').textContent).toContain('Up to date')
  })
})

describe('the update of the selection', () => {
  const MIXED: SkillUpdatesRead = {
    checkedAt: now,
    updates: [
      { ...update('grill', 'available'), changedLocally: true },
      update('tdd', 'available'),
      update('teach', 'current'),
      update('triage', 'gone')
    ]
  }
  const click = (name: string): Promise<void> => act(async () => void fireEvent.click(button(name)))
  const pick = (name: string): boolean =>
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name} of Claude Code` }))

  async function selecting(): Promise<FakeApi> {
    const fake = await setup()
    fake.api.checkSkillUpdates.mockResolvedValue(MIXED)
    await check()
    await click('Select')
    return fake
  }

  it('needs a check, and a selected skill that has an update', async () => {
    await setup()
    await click('Select')
    pick('grill')
    expect(button('Update…').disabled).toBe(true)
    expect(button('Update…').title).toBe('Check for updates first')
    await check()
    expect(button('Update…').disabled).toBe(false)
    pick('grill')
    pick('tidy-up')
    expect(button('Update…').disabled).toBe(true)
  })

  it('marks the skills with local changes, and warns of those only', async () => {
    const fake = await selecting()
    expect(row('Claude Code', 'grill').textContent).toContain('Changed locally')
    expect(row('Claude Code', 'tdd').textContent).not.toContain('Changed locally')
    await click('Select 2 with an update')
    pick('teach')
    await click('Update…')
    const dialog = screen.getByRole('dialog', { name: 'Update 2 skills?' })
    expect(dialog.textContent).toContain('1 skill has local changes that will be overwritten')
    const names = (label: string): string[] =>
      within(within(dialog).getByRole('list', { name: label })).getAllByRole('listitem').map((li) => li.firstElementChild?.textContent ?? '')
    expect(names('Skills with local changes')).toEqual(['grill'])
    expect(names('Skills to update')).toEqual(['tdd'])
    expect(dialog.textContent).toContain('Another selected skill has no update to install')
    expect(fake.api.updateSkills).not.toHaveBeenCalled()
  })

  it('has no warning when no skill has local changes', async () => {
    await selecting()
    pick('tdd')
    await click('Update…')
    expect(screen.getByRole('dialog', { name: 'Update tdd?' }).textContent).not.toContain('local changes')
  })

  it('says what was updated, shows it as up to date, and ends the selection', async () => {
    const fake = await selecting()
    await click('Select 2 with an update')
    await click('Update…')
    await click('Update 2 skills')
    expect(fake.api.updateSkills).toHaveBeenCalledWith([
      { folder: `${store}/grill`, overwrite: true },
      { folder: `${store}/tdd`, overwrite: false }
    ])
    const items = within(screen.getByRole('list', { name: 'Updated skills' })).getAllByRole('listitem')
    expect(items[0]?.textContent).toContain('a copy with your changes is in the Trash')
    expect(items[1]?.textContent).not.toContain('Trash')
    expect(row('Codex', 'grill').textContent).toContain('Up to date')
    expect(fake.api.getSkills).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('leaves selected the skill that was not updated, with the reason', async () => {
    const fake = await selecting()
    fake.api.updateSkills.mockResolvedValue([
      { folder: `${store}/grill`, refusal: 'Authentication failed', copyInTrash: true },
      { folder: `${store}/tdd`, refusal: null, copyInTrash: false }
    ])
    await click('Select 2 with an update')
    await click('Update…')
    await click('Update 2 skills')
    expect(row('Claude Code', 'grill').textContent).toContain('Not updated: Authentication failed')
    expect(row('Claude Code', 'grill').textContent).toContain('Update available')
    expect(screen.getByText('1 selected')).toBeTruthy()
    expect(screen.getByText('Updated 1 skill.')).toBeTruthy()
  })

  it('stays open with the reason when the update gives no result, and reads the skills again', async () => {
    const fake = await selecting()
    fake.api.updateSkills.mockRejectedValue(new Error('the repositories took too long to answer'))
    pick('tdd')
    await click('Update…')
    await click('Update skill')
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('the repositories took too long to answer')
    expect(fake.api.getSkills).toHaveBeenCalledTimes(2)
  })
})
