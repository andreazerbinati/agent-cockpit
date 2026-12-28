import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Branch, BranchReference, Snapshot } from '@shared/model'
import { MAX_REFERENCE_NOTE } from '@shared/references'
import { fakeSha, verdict } from '../../mock/factories'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { ProjectDetail } from './ProjectDetail'

const SPIKE = 'spike/cache'
const TIP = fakeSha(SPIKE)

/** The test snapshot with `change` applied to the unmerged branch without a merge request. */
function withSpike(change: Partial<Branch>): Snapshot {
  const snapshot = testSnapshot()
  return {
    ...snapshot,
    projects: snapshot.projects.map((p) =>
      p.id === P.alpha
        ? { ...p, branches: p.branches.map((b) => (b.name === SPIKE ? { ...b, ...change } : b)) }
        : p
    )
  }
}

const kept = (note: string): Partial<Branch> => ({
  verdict: verdict('keep', 'kept-as-reference'),
  reference: { note, held: true }
})

function setup(change: Partial<Branch> = {}, configure?: (fake: FakeApi) => void) {
  const fake = createFakeApi(withSpike(change))
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<ProjectDetail projectId={P.alpha} onBack={onBack} />, fake)
  return { fake, onBack }
}

async function branchesTable(): Promise<HTMLElement> {
  const region = await screen.findByRole('region', { name: 'Branches' })
  return within(region).getByRole('table')
}

/** The Branch cell of a branch of the table. */
async function cellOf(name: string): Promise<HTMLElement> {
  const table = await branchesTable()
  const cell = within(table).getByText(name, { selector: 'span.font-mono' }).closest('td')
  if (!cell) throw new Error(`no cell for ${name}`)
  return cell
}

async function showKeep(): Promise<void> {
  const group = await screen.findByRole('group', { name: 'Show branches by class' })
  fireEvent.click(within(group).getByRole('button', { name: /^Keep/ }))
}

async function open(action: 'Keep as reference' | 'Edit note'): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `${action}: ${SPIKE}` }))
  return screen.getByRole('dialog')
}

const field = (dialog: HTMLElement): HTMLTextAreaElement =>
  within(dialog).getByRole('textbox', { name: /Why keep it\?/ }) as HTMLTextAreaElement

const type = (dialog: HTMLElement, text: string): void => {
  fireEvent.change(field(dialog), { target: { value: text } })
}

/** A call that the test settles when it wants. */
function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('the actions on a branch', () => {
  it('offers to keep an unmerged branch without an open merge request, and no other', async () => {
    setup()
    await showKeep()
    const cell = await cellOf(SPIKE)
    expect(within(cell).getByRole('button', { name: `Keep as reference: ${SPIKE}` }).textContent).toBe(
      'Keep as reference'
    )
    for (const name of ['feat/search', 'main']) {
      expect(within(await cellOf(name)).queryByRole('button')).toBeNull()
    }
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the note of a kept branch with its line breaks, and the actions to change it', async () => {
    setup(kept('Two caches.\nThe second one leaked.'))
    await showKeep()
    const cell = await cellOf(SPIKE)
    const note = within(cell).getByText(/Two caches\./)
    expect(note.textContent).toBe('Two caches.\nThe second one leaked.')
    expect(note.className).toContain('whitespace-pre-wrap')
    expect(within(cell).getByRole('button', { name: `Edit note: ${SPIKE}` })).toBeTruthy()
    expect(within(cell).getByRole('button', { name: `Stop keeping: ${SPIKE}` })).toBeTruthy()
    expect(within(cell).queryByRole('button', { name: /^Keep as reference/ })).toBeNull()
    expect(within(cell).getByText('Unmerged')).toBeTruthy()
  })

  it('shows no empty note', async () => {
    setup(kept(''))
    await showKeep()
    const cell = await cellOf(SPIKE)
    expect(cell.querySelector('p')).toBeNull()
    expect(within(cell).getByRole('button', { name: `Edit note: ${SPIKE}` })).toBeTruthy()
  })

  it('does not show the note of a mark that no longer holds', async () => {
    const reference: BranchReference = { note: 'Before it moved', held: false }
    setup({ reference })
    const cell = await cellOf(SPIKE)
    expect(within(cell).queryByText('Before it moved')).toBeNull()
    expect(within(cell).getByRole('button', { name: `Keep as reference: ${SPIKE}` })).toBeTruthy()
  })
})

describe('keeping a branch', () => {
  it('asks why in a field that is optional, limited and focused', async () => {
    setup()
    const dialog = await open('Keep as reference')
    expect(dialog.getAttribute('popover')).toBe('auto')
    expect(field(dialog).value).toBe('')
    expect(field(dialog).maxLength).toBe(MAX_REFERENCE_NOTE)
    expect(within(dialog).getByText('optional')).toBeTruthy()
    expect(document.activeElement).toBe(field(dialog))
  })

  it('anchors the popover to the action, outside the table that would clip it', async () => {
    const show = vi.spyOn(HTMLElement.prototype, 'showPopover')
    try {
      setup()
      const dialog = await open('Keep as reference')
      const source = screen.getByRole('button', { name: `Keep as reference: ${SPIKE}` })
      expect(show).toHaveBeenCalledExactlyOnceWith({ source })
      expect((await branchesTable()).contains(dialog)).toBe(false)
    } finally {
      show.mockRestore()
    }
  })

  it('keeps without a note, and closes', async () => {
    const { fake } = setup()
    const dialog = await open('Keep as reference')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }))
    expect(fake.api.keepAsReference).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE, TIP, '')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps with a note on Cmd+Enter, and not on Enter alone', async () => {
    const { fake } = setup()
    const dialog = await open('Keep as reference')
    type(dialog, 'Cache layout')
    fireEvent.keyDown(field(dialog), { key: 'Enter' })
    expect(fake.api.keepAsReference).not.toHaveBeenCalled()
    fireEvent.keyDown(field(dialog), { key: 'Enter', metaKey: true })
    expect(fake.api.keepAsReference).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE, TIP, 'Cache layout')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('offers the note of a lapsed mark again', async () => {
    setup({ reference: { note: 'Before it moved', held: false } })
    const dialog = await open('Keep as reference')
    expect(field(dialog).value).toBe('Before it moved')
    expect(within(dialog).getByRole('button', { name: 'Keep' })).toBeTruthy()
  })

  it('keeps the text typed across a snapshot, and sends the tip seen at the opening', async () => {
    const { fake } = setup()
    const dialog = await open('Keep as reference')
    type(dialog, 'Half a sentence')
    act(() => fake.push(withSpike({ sha: fakeSha('moved') })))
    expect(field(dialog).value).toBe('Half a sentence')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }))
    expect(fake.api.keepAsReference).toHaveBeenCalledWith(P.alpha, SPIKE, TIP, 'Half a sentence')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('starts from the saved note at each opening', async () => {
    setup()
    const dialog = await open('Keep as reference')
    type(dialog, 'Thrown away')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(field(await open('Keep as reference')).value).toBe('')
  })

  it('closes on Escape without leaving the project', async () => {
    const { fake, onBack } = setup()
    const dialog = await open('Keep as reference')
    fireEvent.keyDown(field(dialog), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onBack).not.toHaveBeenCalled()
    expect(fake.api.keepAsReference).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('does not take the Escape that cancels a composition', async () => {
    const { onBack } = setup()
    const dialog = await open('Keep as reference')
    fireEvent.keyDown(field(dialog), { key: 'Escape', isComposing: true })
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(onBack).not.toHaveBeenCalled()
  })

  it('keeps the text typed when the branch leaves the table', async () => {
    const { fake } = setup()
    const dialog = await open('Keep as reference')
    type(dialog, 'Half a sentence')
    act(() => fake.push(withSpike({ verdict: verdict('keep', 'in-sync') })))
    expect(screen.queryByRole('button', { name: `Keep as reference: ${SPIKE}` })).toBeNull()
    expect(field(screen.getByRole('dialog')).value).toBe('Half a sentence')
  })

  it('says why it was refused also when the popover was closed meanwhile, and offers the text again', async () => {
    const call = deferred()
    setup({}, (f) => f.api.keepAsReference.mockReturnValueOnce(call.promise))
    const dialog = await open('Keep as reference')
    type(dialog, 'Cache layout')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    await act(async () => call.reject(new Error('The branch has moved')))
    const region = screen.getByRole('region', { name: 'Branches' })
    expect(within(region).getByRole('alert').textContent).toBe(
      `${SPIKE} was not kept as reference: The branch has moved`
    )
    expect(field(await open('Keep as reference')).value).toBe('Cache layout')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('waits for the call, then says why it was refused and stays open', async () => {
    const call = deferred()
    const { fake } = setup({}, (f) => f.api.keepAsReference.mockReturnValue(call.promise))
    const dialog = await open('Keep as reference')
    type(dialog, 'Cache layout')
    const button = within(dialog).getByRole('button', { name: 'Keep' }) as HTMLButtonElement
    fireEvent.click(button)
    expect(button.disabled).toBe(true)
    expect(document.activeElement).toBe(field(dialog))
    fireEvent.keyDown(field(dialog), { key: 'Enter', metaKey: true })
    expect(fake.api.keepAsReference).toHaveBeenCalledOnce()

    await act(async () =>
      call.reject(new Error("Error invoking remote method 'x': Error: The branch has moved"))
    )
    expect(within(dialog).getByRole('alert').textContent).toBe('The branch has moved')
    expect(field(dialog).value).toBe('Cache layout')
    expect(button.disabled).toBe(false)
  })

  it('closes when the call ends, also when the branch kept has already left the table', async () => {
    const call = deferred()
    const { fake } = setup({}, (f) => f.api.keepAsReference.mockReturnValue(call.promise))
    const dialog = await open('Keep as reference')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }))
    act(() => fake.push(withSpike(kept(''))))
    await act(async () => call.resolve())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('has one button for both actions, so that it can get the focus back', async () => {
    const { fake } = setup()
    await showKeep()
    const button = await screen.findByRole('button', { name: `Keep as reference: ${SPIKE}` })
    act(() => fake.push(withSpike(kept(''))))
    expect(screen.getByRole('button', { name: `Edit note: ${SPIKE}` })).toBe(button)
  })
})

describe('a kept branch', () => {
  it('saves a new note from the one it has', async () => {
    const { fake } = setup(kept('Old words'))
    await showKeep()
    const dialog = await open('Edit note')
    expect(field(dialog).value).toBe('Old words')
    expect(within(dialog).queryByRole('button', { name: 'Keep' })).toBeNull()
    type(dialog, 'New words')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(fake.api.keepAsReference).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE, TIP, 'New words')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('starts from the note saved after a refusal, not from the one refused', async () => {
    const { fake } = setup(kept('Old words'), (f) =>
      f.api.keepAsReference.mockRejectedValueOnce(new Error('Read-only file'))
    )
    await showKeep()
    const dialog = await open('Edit note')
    type(dialog, 'First text')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await within(dialog).findByRole('alert')
    type(dialog, 'Corrected text')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    act(() => fake.push(withSpike(kept('Corrected text'))))
    expect(field(await open('Edit note')).value).toBe('Corrected text')
  })

  it('stops being kept', async () => {
    const { fake } = setup(kept('Old words'))
    await showKeep()
    fireEvent.click(await screen.findByRole('button', { name: `Stop keeping: ${SPIKE}` }))
    expect(fake.api.stopKeeping).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE)
    await waitFor(() => expect(fake.api.stopKeeping).toHaveResolved())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says next to the action that it could not stop keeping', async () => {
    setup(kept('Old words'), (f) =>
      f.api.stopKeeping.mockRejectedValue(new Error("Error invoking remote method 'x': Error: Read-only file"))
    )
    await showKeep()
    fireEvent.click(await screen.findByRole('button', { name: `Stop keeping: ${SPIKE}` }))
    const cell = await cellOf(SPIKE)
    expect((await within(cell).findByRole('alert')).textContent).toBe('Read-only file')
    await open('Edit note')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
