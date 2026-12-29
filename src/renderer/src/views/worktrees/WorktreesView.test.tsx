import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Snapshot, Worktree } from '@shared/model'
import { fakeSha, makeInspection, makeSession, makeTree, makeWorktree, verdict } from '../../mock/factories'
import { P, testSnapshot } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { EVERY_WORKTREE, WorktreesView, type WorktreesEntry } from './WorktreesView'

const at = (name: string): string => `/wt/${name}`
const ref = (projectId: string, name: string) => ({ projectId, path: at(name) })

/** alpha: a dirty one on a branch, one with a running session. bravo: a safe one and a locked one. */
function snapshotWith(...without: string[]): Snapshot {
  const snapshot = testSnapshot()
  const worktrees: Record<string, Worktree[]> = {
    [P.alpha]: [
      makeWorktree({
        path: at('dirty'),
        branch: 'feat/search',
        tree: makeTree({ modified: 2, untracked: 1 }),
        verdict: verdict('pending', 'uncommitted-work', { modified: 2, untracked: 1 })
      }),
      makeWorktree({ path: at('busy'), detached: true, verdict: verdict('safe', 'detached-on-remote') })
    ],
    [P.bravo]: [
      makeWorktree({ path: at('done'), detached: true, verdict: verdict('safe', 'detached-on-remote') }),
      makeWorktree({
        path: at('locked'),
        detached: true,
        locked: true,
        lockReason: 'usb disk',
        verdict: verdict('keep', 'locked', { lockReason: 'usb disk' })
      })
    ]
  }
  return {
    ...snapshot,
    projects: snapshot.projects.map((p) => ({
      ...p,
      worktrees: (worktrees[p.id] ?? []).filter((w) => !without.includes(w.path))
    })),
    sessions: [
      makeSession({ id: 'local_run', title: 'Runs here', cwd: at('busy'), state: 'running' }),
      makeSession({ id: 'local_wait', title: 'Waits here', cwd: at('dirty'), state: 'waiting' })
    ]
  }
}

function setup(configure?: (fake: FakeApi) => void, entry: WorktreesEntry = EVERY_WORKTREE) {
  const fake = createFakeApi(snapshotWith())
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<WorktreesView entry={entry} onBack={onBack} />, fake)
  return { fake, onBack }
}

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const checkbox = (name: string): HTMLInputElement =>
  screen.getByRole('checkbox', { name: `Select ${name}` }) as HTMLInputElement
const bar = (): HTMLElement => screen.getByRole('group', { name: 'Selected worktrees' })
/** The folder of each row, in order. */
const folders = (): string[] =>
  screen
    .getAllByRole('row')
    .slice(1)
    .flatMap((row) => row.querySelector('[title^="/wt/"]')?.textContent ?? [])

async function startSelecting(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Select' }))
}

async function openDialog(...names: string[]): Promise<HTMLElement> {
  await startSelecting()
  for (const name of names) fireEvent.click(checkbox(name))
  fireEvent.click(button('Delete…'))
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect(dialog.textContent).not.toContain('Reading what'))
  return dialog
}

describe('the list', () => {
  it('has the extra worktrees of every project, and no main checkout', async () => {
    setup()
    await screen.findByRole('table')
    expect(folders()).toEqual(['/wt/dirty', '/wt/busy', '/wt/done', '/wt/locked'])
    expect(screen.getByText('4 extra worktrees in 2 projects')).toBeTruthy()
    expect(screen.queryByText('Main checkout')).toBeNull()
  })

  it('is narrowed by project, by class and to the dirty ones', async () => {
    setup()
    await screen.findByRole('table')
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: P.bravo } })
    expect(folders()).toEqual(['/wt/done', '/wt/locked'])
    fireEvent.click(button(/^Keep/))
    expect(folders()).toEqual(['/wt/done'])
    fireEvent.click(button('Show all'))
    fireEvent.click(button(/^Dirty only/))
    expect(folders()).toEqual(['/wt/dirty'])
  })

  it('opens on the worktrees behind a number of the overview', async () => {
    setup(undefined, { projectId: P.alpha, dirtyOnly: true })
    await screen.findByRole('table')
    expect(folders()).toEqual(['/wt/dirty'])
  })

  it('goes back with Escape, but leaves the selection mode first', async () => {
    const { onBack } = setup()
    await startSelecting()
    fireEvent.keyDown(bar(), { key: 'Escape' })
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('the selection', () => {
  it('cannot take a locked worktree or one where a session runs, and says why', async () => {
    setup()
    await startSelecting()
    expect(checkbox('alpha /wt/busy').disabled).toBe(true)
    expect(checkbox('bravo /wt/locked').disabled).toBe(true)
    expect(checkbox('alpha /wt/dirty').disabled).toBe(false)
    expect(screen.getByText('Cannot be deleted: a session is running in it')).toBeTruthy()
    expect(screen.getByText(/Cannot be deleted: it is locked \(usb disk\)/)).toBeTruthy()
    fireEvent.click(button('Select all safe to clean (1)'))
    expect(checkbox('bravo /wt/done').checked).toBe(true)
    expect(bar().textContent).toContain('1 selected')
  })

  it('drops a worktree where a session starts to run', async () => {
    const { fake } = setup()
    await startSelecting()
    fireEvent.click(checkbox('alpha /wt/dirty'))
    const next = snapshotWith()
    act(() => fake.push({ ...next, sessions: next.sessions.map((s) => ({ ...s, state: 'running' as const })) }))
    expect(bar().textContent).toContain('0 selected')
  })
})

describe('the confirmation', () => {
  it('names every worktree with its project, and says what would be lost', async () => {
    const { fake } = setup((f) =>
      f.api.inspectWorktrees.mockResolvedValue([
        makeInspection({
          ...ref(P.alpha, 'dirty'),
          verdict: verdict('pending', 'uncommitted-work', { modified: 2, untracked: 1 }),
          modified: 2,
          untracked: 1,
          ops: ['rebase'],
          ignoredFiles: { names: ['.env', 'a.log'], total: 5 },
          ignoredFolders: { names: ['node_modules'], total: 1 }
        }),
        makeInspection({ ...ref(P.bravo, 'done'), verdict: verdict('safe', 'detached-on-remote') })
      ])
    )
    const dialog = await openDialog('alpha /wt/dirty', 'bravo /wt/done')
    expect(fake.api.inspectWorktrees).toHaveBeenCalledWith([ref(P.alpha, 'dirty'), ref(P.bravo, 'done')])
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete 2 worktrees?')
    const unsafe = within(dialog).getByRole('region', { name: 'Not safe to clean' }).textContent
    for (const text of [
      'alpha',
      '/wt/dirty',
      'Pending',
      '2 modified and 1 untracked would be lost, and cannot be brought back',
      'Rebase in progress: it would be lost',
      'Ignored by git and lost too: .env, a.log and 3 more',
      'With the ignored folders: node_modules',
      'An open session still points to it: Waits here'
    ]) {
      expect(unsafe).toContain(text)
    }
    const safe = within(dialog).getByRole('region', { name: 'Safe to clean' }).textContent
    expect(safe).toContain('bravo')
    expect(safe).not.toContain('lost')
  })

  it('goes by the class of now, and leaves out what cannot be deleted any more', async () => {
    const { fake } = setup((f) =>
      f.api.inspectWorktrees.mockResolvedValue([
        makeInspection({ ...ref(P.alpha, 'dirty'), verdict: verdict('pending', 'x'), refusal: 'a session is running in it' }),
        makeInspection({ ...ref(P.bravo, 'done'), verdict: verdict('pending', 'detached-local-commits', { commits: 2 }), lostCommits: 2 })
      ])
    )
    const dialog = await openDialog('alpha /wt/dirty', 'bravo /wt/done')
    expect(within(dialog).getByRole('region', { name: 'Cannot be deleted' }).textContent).toContain('a session is running in it')
    expect(within(dialog).getByRole('region', { name: 'Not safe to clean' }).textContent).toContain('2 commits would be lost')
    await act(async () => fireEvent.click(button('Delete worktree')))
    expect(fake.api.deleteWorktrees).toHaveBeenCalledWith([
      { ...ref(P.bravo, 'done'), state: 'state of /wt/done', branch: null }
    ])
    // The one left out stays selected, with its reason.
    expect(checkbox('alpha /wt/dirty').checked).toBe(true)
    expect(checkbox('alpha /wt/dirty').closest('tr')?.textContent).toContain('Not deleted: a session is running in it')
  })

  it('deletes the branch only when the developer turns that on, and counts its commits then', async () => {
    const branch = { branch: 'feat/search', tip: fakeSha('feat/search') }
    const { fake } = setup((f) =>
      f.api.inspectWorktrees.mockResolvedValue([
        makeInspection({ ...ref(P.alpha, 'dirty'), verdict: verdict('pending', 'x'), branch, lostCommitsWithBranches: 3 })
      ])
    )
    const dialog = await openDialog('alpha /wt/dirty')
    const option = within(dialog).getByRole('checkbox', { name: 'Also delete its local branch' }) as HTMLInputElement
    expect(option.checked).toBe(false)
    expect(dialog.textContent).not.toContain('3 commits')
    fireEvent.click(option)
    expect(dialog.textContent).toContain('3 commits would be lost')
    expect(dialog.textContent).toContain('Commits may be lost with this branch: feat/search')
    await act(async () => fireEvent.click(button('Delete worktree')))
    expect(fake.api.deleteWorktrees).toHaveBeenCalledWith([
      { ...ref(P.alpha, 'dirty'), state: 'state of /wt/dirty', branch }
    ])
    expect(screen.getByRole('list', { name: 'Deleted worktrees' }).textContent).toContain(branch.tip)
  })

  it('has no option for a long-lived branch', async () => {
    setup()
    const dialog = await openDialog('alpha /wt/dirty')
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
  })

  it('cannot be confirmed before it is read, nor when the read fails', async () => {
    let fail!: (error: Error) => void
    setup((f) => f.api.inspectWorktrees.mockReturnValue(new Promise((_resolve, reject) => (fail = reject))))
    await startSelecting()
    fireEvent.click(checkbox('bravo /wt/done'))
    fireEvent.click(button('Delete…'))
    expect(button('Delete worktree').disabled).toBe(true)
    await act(async () => fail(new Error('git was not found')))
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('git was not found')
    expect(button('Delete worktree').disabled).toBe(true)
  })
})

describe('after the confirmation', () => {
  it('lists what was deleted, and keeps a refused worktree selected with its reason', async () => {
    const head = 'e'.repeat(40)
    const { fake } = setup((f) =>
      f.api.deleteWorktrees.mockResolvedValue([
        { ...ref(P.alpha, 'dirty'), refusal: 'it has changed since', head: null, branch: null },
        { ...ref(P.bravo, 'done'), refusal: null, head, branch: null }
      ])
    )
    await openDialog('alpha /wt/dirty', 'bravo /wt/done')
    await act(async () => fireEvent.click(button('Delete 2 worktrees')))
    act(() => fake.push(snapshotWith(at('done'))))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(checkbox('alpha /wt/dirty').checked).toBe(true)
    expect(checkbox('alpha /wt/dirty').closest('tr')?.textContent).toContain('Not deleted: it has changed since')
    const list = screen.getByRole('list', { name: 'Deleted worktrees' })
    expect(list.textContent).toContain('bravo')
    expect(list.textContent).toContain(head)
    fireEvent.click(button('Dismiss'))
    expect(screen.queryByRole('list', { name: 'Deleted worktrees' })).toBeNull()
  })

  it('says when the worktree went and its branch did not', async () => {
    const branch = { branch: 'feat/search', tip: 'abc' }
    setup((f) =>
      f.api.deleteWorktrees.mockResolvedValue([
        { ...ref(P.alpha, 'dirty'), refusal: null, head: 'abc', branch: { ...branch, refusal: 'the branch has moved since' } }
      ])
    )
    await openDialog('alpha /wt/dirty')
    await act(async () => fireEvent.click(button('Delete worktree')))
    expect(screen.getByRole('alert').textContent).toBe('Its branch feat/search was not deleted: the branch has moved since')
    expect(screen.queryByRole('group', { name: 'Selected worktrees' })).toBeNull()
  })

  it('says above the table why a worktree that is no longer listed was refused', async () => {
    const { fake } = setup((f) =>
      f.api.deleteWorktrees.mockResolvedValue([
        { ...ref(P.bravo, 'done'), refusal: "failed to delete '/wt/done'", head: null, branch: null }
      ])
    )
    await openDialog('bravo /wt/done')
    await act(async () => fireEvent.click(button('Delete worktree')))
    act(() => fake.push(snapshotWith(at('done'))))
    expect(screen.getByRole('alert').textContent).toBe("bravo /wt/done was not deleted: failed to delete '/wt/done'")
  })
})
