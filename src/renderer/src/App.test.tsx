import { describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { App } from './App'
import { makeTree, makeWorktree } from './mock/factories'
import { testSnapshot, P } from './test/fixtures'
import { createFakeApi } from './test/fakeApi'
import { renderWithApi } from './test/render'

describe('App', () => {
  it('opens a project from the overview and comes back with the filter kept', async () => {
    const fake = createFakeApi(testSnapshot())
    renderWithApi(<App />, fake)

    const filter = await screen.findByRole('textbox', { name: 'Filter projects' })
    fireEvent.change(filter, { target: { value: 'alpha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open project alpha' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'alpha' })).toBeTruthy()
    expect(fake.api.getGraph).toHaveBeenCalledWith(P.alpha, false)

    fireEvent.click(screen.getByRole('button', { name: /Projects/ }))
    const back = await screen.findByRole('textbox', { name: 'Filter projects' })
    expect((back as HTMLInputElement).value).toBe('alpha')
    expect(screen.queryByRole('button', { name: 'Open project bravo' })).toBeNull()
  })

  it('goes back with Escape', async () => {
    renderWithApi(<App />, createFakeApi(testSnapshot()))
    fireEvent.click(await screen.findByRole('button', { name: 'Open project bravo' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'bravo' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Agent Cockpit' })).toBeTruthy()
  })

  it('opens the worktrees of every project from the top bar and comes back', async () => {
    renderWithApi(<App />, createFakeApi(testSnapshot()))
    fireEvent.click(await screen.findByRole('button', { name: 'Worktrees' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Worktrees' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement).value).toBe('')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Agent Cockpit' })).toBeTruthy()
  })

  it('opens the worktrees behind the numbers of a project', async () => {
    const snapshot = testSnapshot()
    const dirty = makeWorktree({ path: '/w/dirty', branch: 'a', tree: makeTree({ modified: 1 }) })
    const projects = snapshot.projects.map((p) =>
      p.id === P.alpha ? { ...p, worktrees: [dirty, makeWorktree({ path: '/w/clean', branch: 'b' })] } : p
    )
    renderWithApi(<App />, createFakeApi({ ...snapshot, projects }))
    const pressed = () => screen.getByRole('button', { name: /^Dirty only/ }).getAttribute('aria-pressed')

    fireEvent.click(await screen.findByRole('button', { name: 'Show the 2 extra worktrees of alpha' }))
    expect(((await screen.findByRole('combobox', { name: 'Project' })) as HTMLSelectElement).value).toBe(P.alpha)
    expect(pressed()).toBe('false')
    expect(screen.getAllByRole('row')).toHaveLength(3)

    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(await screen.findByRole('button', { name: 'Show the 1 dirty worktree of alpha' }))
    await screen.findByRole('combobox', { name: 'Project' })
    expect(pressed()).toBe('true')
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  it('opens the skill inspector from the top bar and comes back', async () => {
    const fake = createFakeApi(testSnapshot())
    renderWithApi(<App />, fake)
    fireEvent.click(await screen.findByRole('button', { name: 'Skills' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Skills' })).toBeTruthy()
    expect(fake.api.getSkills).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Agent Cockpit' })).toBeTruthy()
  })

  it('opens the settings from the top bar and comes back', async () => {
    const fake = createFakeApi(testSnapshot())
    renderWithApi(<App />, fake)
    const button = await screen.findByRole('button', { name: 'Settings' })
    expect(button.title).toBe('The scanned folders, the long-lived branches, the automatic fetch and the applications the cockpit opens')
    fireEvent.click(button)
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy()
    expect(fake.api.getSettings).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Agent Cockpit' })).toBeTruthy()
  })

  it('puts the keyboard focus back on the project button after returning', async () => {
    renderWithApi(<App />, createFakeApi(testSnapshot()))
    fireEvent.click(await screen.findByRole('button', { name: 'Open project bravo' }))
    await screen.findByRole('heading', { level: 1, name: 'bravo' })
    fireEvent.keyDown(window, { key: 'Escape' })
    await screen.findByRole('heading', { level: 1, name: 'Agent Cockpit' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open project bravo' }))
  })
})
