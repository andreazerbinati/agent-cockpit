import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Skill, SkillsRead } from '@shared/skills'
import { HOME } from '../../mock/factories'
import { makeSkill } from '../../mock/skills'
import { testSnapshot } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { SkillsView } from './SkillsView'

const store = `${HOME}/.agents/skills`
const personal = `${HOME}/.claude/skills`
const installed = { installedFrom: 'https://gitlab.example.com/tools/skills.git', folder: `${store}/grill` }

const SKILLS: Skill[] = [
  makeSkill({ name: 'grill', isLink: true, ...installed }),
  makeSkill({ name: 'tidy-up', invocation: 'manual' }),
  makeSkill({ name: 'linked', isLink: true, folder: `${HOME}/dev/linked` }),
  makeSkill({ name: 'review', scope: 'project', project: 'alpha' }),
  makeSkill({ name: 'pdf', scope: 'account' }),
  makeSkill({ agent: 'cursor', name: 'canvas', scope: 'built-in' }),
  makeSkill({ agent: 'codex', name: 'grill', ...installed })
]

const readOf = (skills: Skill[]): SkillsRead => ({ skills, readAt: Date.now(), warnings: [] })

async function setup(configure?: (fake: FakeApi) => void) {
  const fake = createFakeApi(testSnapshot(), undefined, readOf(SKILLS))
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<SkillsView onBack={onBack} />, fake)
  await screen.findByText(/^Skill folders read/)
  return { fake, onBack }
}

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const checkbox = (name: string): HTMLInputElement => screen.getByRole('checkbox', { name: `Select ${name}` }) as HTMLInputElement
const checkboxes = (): string[] => screen.queryAllByRole('checkbox').map((box) => box.getAttribute('aria-label') ?? '')
const bar = (): HTMLElement => screen.getByRole('group', { name: 'Selected skills' })
const item = (list: string, index = 0): string =>
  within(screen.getByRole('list', { name: list })).getAllByRole('listitem')[index]?.textContent ?? ''

function openDialog(...names: string[]): HTMLElement {
  fireEvent.click(button('Select'))
  for (const name of names) fireEvent.click(checkbox(name))
  fireEvent.click(button('Delete…'))
  return screen.getByRole('dialog')
}

const confirm = (name: string): Promise<void> => act(async () => void fireEvent.click(button(name)))

describe('the selection mode', () => {
  it('has a checkbox on the personal skills only', async () => {
    await setup()
    expect(checkboxes()).toEqual([])
    fireEvent.click(button('Select'))
    expect(document.activeElement).toBe(bar())
    expect(checkboxes()).toEqual([
      'Select grill of Claude Code',
      'Select tidy-up of Claude Code',
      'Select linked of Claude Code',
      'Select grill of Codex'
    ])
    expect(button('Delete…').disabled).toBe(true)
  })

  it('is not offered when no skill can be deleted', async () => {
    await setup((f) => f.api.getSkills.mockResolvedValue(readOf([makeSkill({ name: 'pdf', scope: 'account' })])))
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull()
  })

  it('selects together the skills that are one folder, and counts them once', async () => {
    await setup()
    fireEvent.click(button('Select'))
    fireEvent.click(checkbox('grill of Codex'))
    expect(checkbox('grill of Claude Code').checked).toBe(true)
    expect(bar().textContent).toContain('1 selected')
    fireEvent.click(checkbox('grill of Claude Code'))
    expect(checkbox('grill of Codex').checked).toBe(false)
  })

  it('drops from the selection what a filter hides', async () => {
    await setup()
    fireEvent.click(button('Select'))
    fireEvent.click(checkbox('grill of Claude Code'))
    fireEvent.click(checkbox('tidy-up of Claude Code'))
    fireEvent.click(within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name: /Codex/ }))
    expect(bar().textContent).toContain('1 selected')
    fireEvent.click(within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name: /All agents/ }))
    expect(checkbox('grill of Claude Code').checked).toBe(true)
    expect(checkbox('tidy-up of Claude Code').checked).toBe(false)
  })

  it('is left with Escape, which then goes back; in the filter it only clears the text', async () => {
    const { onBack } = await setup()
    fireEvent.click(button('Select'))
    const filter = screen.getByRole('textbox', { name: 'Filter skills' }) as HTMLInputElement
    fireEvent.change(filter, { target: { value: 'grill' } })
    fireEvent.keyDown(filter, { key: 'Escape' })
    expect(filter.value).toBe('')
    expect(bar()).toBeTruthy()

    fireEvent.keyDown(checkbox('tidy-up of Claude Code'), { key: 'Escape' })
    expect(checkboxes()).toEqual([])
    expect(document.activeElement).toBe(button('Select'))
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('the confirmation', () => {
  it('names every agent of an installed skill, also one the filters hide', async () => {
    await setup()
    fireEvent.click(within(screen.getByRole('group', { name: 'Agent' })).getByRole('button', { name: /Claude Code/ }))
    const dialog = openDialog('grill of Claude Code')
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete grill?')
    expect(item('Skills to delete')).toBe(
      'grillClaude Code ~/.claude/skills/grillCodex ~/.agents/skills/grill' +
        'Installed from tools/skills: it is removed for every agent it was installed for, and a copy goes to the Trash'
    )
  })

  it('tells a folder that goes to the Trash from a link whose folder stays', async () => {
    await setup()
    const dialog = openDialog('tidy-up of Claude Code', 'linked of Claude Code')
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete 2 skills?')
    expect(item('Skills to delete', 0)).toContain('The folder goes to the Trash')
    expect(item('Skills to delete', 1)).toContain('Only the link is removed: the folder stays in ~/dev/linked')
  })

  it('has no default button, and deletes nothing when it is closed', async () => {
    const { fake, onBack } = await setup()
    const dialog = openDialog('tidy-up of Claude Code')
    expect(document.activeElement).toBe(within(dialog).getByRole('heading'))
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(bar().textContent).toContain('1 selected')
    expect(fake.api.deleteSkills).not.toHaveBeenCalled()
    expect(onBack).not.toHaveBeenCalled()
  })
})

describe('after the confirmation', () => {
  it('sends each folder with the skills that were shown, reads again and lists what was deleted', async () => {
    const { fake } = await setup()
    openDialog('grill of Codex', 'tidy-up of Claude Code')
    fake.api.getSkills.mockReturnValue(new Promise(() => undefined))
    await confirm('Delete 2 skills')
    expect(fake.api.deleteSkills).toHaveBeenCalledWith([
      { folder: `${store}/grill`, ids: [`claude:${personal}/grill`, `codex:${store}/grill`] },
      { folder: `${personal}/tidy-up`, ids: [`claude:${personal}/tidy-up`] }
    ])
    expect(fake.api.getSkills).toHaveBeenCalledTimes(2)
    // The rows are gone before the new read arrives.
    expect(screen.queryByText('~/.claude/skills/tidy-up')).toBeNull()
    expect(screen.queryByRole('table', { name: 'Skills of Codex' })).toBeNull()
    expect(checkboxes()).toEqual([])
    expect(item('Deleted skills', 0)).toBe('grilla copy is in the Trash; it was installed from tools/skills')
    expect(item('Deleted skills', 1)).toBe('tidy-upin the Trash')
    fireEvent.click(button('Dismiss'))
    expect(screen.queryByRole('list', { name: 'Deleted skills' })).toBeNull()
  })

  it('keeps the refused skills selected, each with its reason', async () => {
    const { fake } = await setup((f) =>
      f.api.deleteSkills.mockResolvedValue([
        { folder: `${personal}/tidy-up`, refusal: 'the Trash is full' },
        { folder: `${HOME}/dev/linked`, refusal: null }
      ])
    )
    openDialog('tidy-up of Claude Code', 'linked of Claude Code')
    fake.api.getSkills.mockResolvedValue(readOf(SKILLS.filter((s) => s.name !== 'linked')))
    await confirm('Delete 2 skills')
    expect(bar().textContent).toContain('1 selected')
    expect(checkbox('tidy-up of Claude Code').closest('tr')?.textContent).toContain('Not deleted: the Trash is full')
    expect(item('Deleted skills')).toBe('linkedthe folder is still in ~/dev/linked')
    fireEvent.click(button('Cancel'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says above the tables why a skill that is no longer on the page was not deleted', async () => {
    const refusal = 'it is no longer among the personal skills'
    const { fake } = await setup((f) => f.api.deleteSkills.mockResolvedValue([{ folder: `${personal}/tidy-up`, refusal }]))
    openDialog('tidy-up of Claude Code')
    fake.api.getSkills.mockResolvedValue(readOf(SKILLS.filter((s) => s.name !== 'tidy-up')))
    await confirm('Delete skill')
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(`~/.claude/skills/tidy-up was not deleted: ${refusal}`)
    )
    expect(bar().textContent).toContain('0 selected')
  })

  it('shows why nothing was deleted when the call fails, and lets the developer try again', async () => {
    await setup((f) => f.api.deleteSkills.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: EACCES")))
    const dialog = openDialog('tidy-up of Claude Code')
    await confirm('Delete skill')
    expect(within(dialog).getByRole('alert').textContent).toBe('EACCES')
    expect(button('Delete skill').disabled).toBe(false)
  })
})
