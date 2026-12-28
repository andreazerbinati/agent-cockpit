import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Snapshot } from '@shared/model'
import { fakeSha } from '../../mock/factories'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { ProjectDetail } from './ProjectDetail'

const at = (branch: string) => ({ branch, tip: fakeSha(branch) })

function setup(configure?: (fake: FakeApi) => void) {
  const fake = createFakeApi(testSnapshot())
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<ProjectDetail projectId={P.alpha} onBack={onBack} />, fake)
  return { fake, onBack }
}

const region = (): Promise<HTMLElement> => screen.findByRole('region', { name: 'Branches' })
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const checkbox = (branch: string): HTMLInputElement =>
  screen.getByRole('checkbox', { name: `Select ${branch}` }) as HTMLInputElement
const checkboxes = (): string[] => screen.queryAllByRole('checkbox').map((box) => box.getAttribute('aria-label') ?? '')
const filter = (name: RegExp): HTMLElement =>
  within(screen.getByRole('group', { name: 'Show branches by class' })).getByRole('button', { name })
const bar = (): HTMLElement => screen.getByRole('group', { name: 'Selected branches' })

async function startSelecting(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Select' }))
}

/** Selects the branches and opens the dialog, once the lost commits are counted. */
async function openDialog(...branches: string[]): Promise<HTMLElement> {
  await startSelecting()
  for (const branch of branches) fireEvent.click(checkbox(branch))
  fireEvent.click(button('Delete…'))
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect(dialog.textContent).not.toContain('Counting'))
  return dialog
}

/** The test snapshot without some branches of the project. */
function without(...names: string[]): Snapshot {
  const snapshot = testSnapshot()
  return {
    ...snapshot,
    projects: snapshot.projects.map((p) =>
      p.id === P.alpha ? { ...p, branches: p.branches.filter((b) => !names.includes(b.name)) } : p
    )
  }
}

describe('the selection mode', () => {
  it('shows the safe branches too, and puts the filter back when it is left', async () => {
    setup()
    await region()
    expect(checkboxes()).toEqual([])
    await startSelecting()
    expect(checkboxes()).toEqual(['Select feat/search', 'Select spike/cache', 'Select fix/typo'])
    expect(document.activeElement).toBe(bar())
    expect(button('Delete…').disabled).toBe(true)

    fireEvent.click(button('Cancel'))
    expect(checkboxes()).toEqual([])
    expect(filter(/^Safe to clean/).getAttribute('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(button('Select'))
  })

  it('has no checkbox on a long-lived branch', async () => {
    setup()
    await startSelecting()
    fireEvent.click(filter(/^Keep/))
    expect(within(await region()).getByText('main', { selector: 'td span.font-mono' })).toBeTruthy()
    expect(checkboxes()).not.toContain('Select main')
  })

  it('selects all the safe branches at once, on top of those picked, and no other', async () => {
    setup()
    await startSelecting()
    fireEvent.click(checkbox('spike/cache'))
    fireEvent.click(button('Select all safe to clean (1)'))
    expect(bar().textContent).toContain('2 selected')
    expect(checkbox('fix/typo').checked).toBe(true)
    expect(checkbox('feat/search').checked).toBe(false)
  })

  it('drops from the selection what the filter or a new snapshot hides', async () => {
    const { fake } = setup()
    await startSelecting()
    fireEvent.click(checkbox('spike/cache'))
    fireEvent.click(checkbox('fix/typo'))
    fireEvent.click(filter(/^Safe to clean/))
    expect(bar().textContent).toContain('1 selected')
    fireEvent.click(filter(/^Safe to clean/))
    expect(checkbox('fix/typo').checked).toBe(false)

    act(() => fake.push(without('spike/cache')))
    expect(bar().textContent).toContain('0 selected')
  })

  it('is left with Escape, which then goes back to the overview', async () => {
    const { onBack } = setup()
    await startSelecting()
    fireEvent.keyDown(bar(), { key: 'Escape' })
    expect(checkboxes()).toEqual([])
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('the confirmation', () => {
  it('sets the branches that are not safe apart, with their reason and the commits that would be lost', async () => {
    const { fake } = setup((f) =>
      f.api.countLostCommits.mockResolvedValue([
        { branch: 'spike/cache', commits: 3 },
        { branch: 'fix/typo', commits: 0 }
      ])
    )
    const dialog = await openDialog('fix/typo', 'spike/cache')
    expect(fake.api.countLostCommits).toHaveBeenCalledWith(P.alpha, [at('spike/cache'), at('fix/typo')])
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete 2 local branches?')
    const unsafe = within(dialog).getByRole('region', { name: 'Not safe to clean yet' })
    expect(unsafe.textContent).toContain('You are about to delete a branch that is not safe to clean yet')
    expect(unsafe.textContent).toContain('spike/cache')
    expect(unsafe.textContent).toContain('Needs a look')
    expect(unsafe.textContent).toContain('Remote branch deleted')
    expect(unsafe.textContent).toContain('3 commits would be lost')
    const safe = within(dialog).getByRole('region', { name: 'Safe to clean' })
    expect(safe.textContent).toContain('fix/typo')
    expect(safe.textContent).not.toContain('lost')
  })

  it('asks for a safe branch too, without the warning', async () => {
    const { fake } = setup()
    const dialog = await openDialog('fix/typo')
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete this local branch?')
    expect(dialog.textContent).not.toContain('not safe')
    expect(fake.api.deleteBranches).not.toHaveBeenCalled()
  })

  it('has no default button, and waits for the count before it can be confirmed', async () => {
    let answer!: (counts: { branch: string; commits: number | null }[]) => void
    setup((f) => f.api.countLostCommits.mockReturnValue(new Promise((resolve) => (answer = resolve))))
    await startSelecting()
    fireEvent.click(checkbox('spike/cache'))
    fireEvent.click(button('Delete…'))
    expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByRole('heading'))
    expect(button('Delete branch').disabled).toBe(true)
    await act(async () => answer([{ branch: 'spike/cache', commits: null }]))
    expect(button('Delete branch').disabled).toBe(false)
    expect(screen.getByRole('dialog').textContent).toContain('could not be counted')
  })

  it('says that nothing could be counted when the count fails', async () => {
    setup((f) => f.api.countLostCommits.mockRejectedValue(new Error('boom')))
    expect((await openDialog('fix/typo')).textContent).toContain('could not be counted')
  })

  it.each(['Cancel', 'Escape'])('deletes nothing and keeps the selection with %s', async (way) => {
    const { fake, onBack } = setup()
    const dialog = await openDialog('spike/cache')
    if (way === 'Cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    else fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(checkbox('spike/cache').checked).toBe(true)
    expect(fake.api.deleteBranches).not.toHaveBeenCalled()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('deletes the commit the developer saw, not the one of a later snapshot', async () => {
    const { fake } = setup()
    await openDialog('spike/cache')
    const moved = testSnapshot()
    for (const p of moved.projects) for (const b of p.branches) b.sha = 'f'.repeat(40)
    act(() => fake.push(moved))
    await act(async () => fireEvent.click(button('Delete branch')))
    expect(fake.api.deleteBranches).toHaveBeenCalledWith(P.alpha, [at('spike/cache')])
  })
})

describe('after the confirmation', () => {
  it('lists the hash of each deleted branch until dismissed, and leaves the selection mode', async () => {
    const { fake } = setup()
    await openDialog('spike/cache', 'fix/typo')
    await act(async () => fireEvent.click(button('Delete 2 branches')))
    act(() => fake.push(without('spike/cache', 'fix/typo')))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(checkboxes()).toEqual([])
    const list = screen.getByRole('list', { name: 'Deleted branches' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      `spike/cache${fakeSha('spike/cache')}`,
      `fix/typo${fakeSha('fix/typo')}`
    ])
    fireEvent.click(button('Dismiss'))
    expect(screen.queryByRole('list', { name: 'Deleted branches' })).toBeNull()
  })

  it('keeps the refused branches selected, each with its reason', async () => {
    const { fake } = setup((f) =>
      f.api.deleteBranches.mockResolvedValue([
        { ...at('feat/search'), refusal: "cannot delete branch 'feat/search' used by worktree at '/wt'" },
        { ...at('fix/typo'), refusal: null }
      ])
    )
    await openDialog('feat/search', 'fix/typo')
    await act(async () => fireEvent.click(button('Delete 2 branches')))
    act(() => fake.push(without('fix/typo')))
    expect(bar().textContent).toContain('1 selected')
    expect(checkbox('feat/search').checked).toBe(true)
    expect(checkbox('feat/search').closest('tr')?.textContent).toContain(
      "Not deleted: cannot delete branch 'feat/search' used by worktree at '/wt'"
    )
    expect(screen.getByRole('list', { name: 'Deleted branches' }).textContent).toContain('fix/typo')
    fireEvent.click(button('Cancel'))
    expect((await region()).textContent).not.toContain('Not deleted')
  })

  it('says above the table why a branch that is no longer on the page was not deleted', async () => {
    const { fake } = setup((f) =>
      f.api.deleteBranches.mockResolvedValue([{ ...at('fix/typo'), refusal: 'the branch no longer exists' }])
    )
    await openDialog('fix/typo')
    await act(async () => fireEvent.click(button('Delete branch')))
    act(() => fake.push(without('fix/typo')))
    expect(bar().textContent).toContain('0 selected')
    expect(screen.getByRole('alert').textContent).toBe('fix/typo was not deleted: the branch no longer exists')
    fireEvent.click(button('Cancel'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows why nothing was deleted when the call fails, and lets the developer try again', async () => {
    setup((f) =>
      f.api.deleteBranches.mockRejectedValueOnce(
        new Error("Error invoking remote method 'x': Error: Unknown project: /a")
      )
    )
    const dialog = await openDialog('fix/typo')
    await act(async () => fireEvent.click(button('Delete branch')))
    expect(within(dialog).getByRole('alert').textContent).toBe('Unknown project: /a')
    expect(button('Delete branch').disabled).toBe(false)
  })

  it('cannot be closed while it deletes', async () => {
    const { onBack } = setup((f) => f.api.deleteBranches.mockReturnValue(new Promise(() => undefined)))
    const dialog = await openDialog('fix/typo')
    fireEvent.click(button('Delete branch'))
    expect(dialog.textContent).toContain('Deleting…')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(onBack).not.toHaveBeenCalled()
  })
})
