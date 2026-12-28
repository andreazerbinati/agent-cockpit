import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { BranchReference, GraphCommit, Project, ProjectGraph, Snapshot } from '@shared/model'
import { fakeSha } from '../../mock/factories'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { CommitDiscussion } from './CommitDiscussion'
import { ProjectDetail } from './ProjectDetail'

const BASE = fakeSha('base')
const SEARCH_TIP = fakeSha('search-2')
const SEARCH_FIRST = fakeSha('search-1')
const LOOSE_TIP = fakeSha('loose-1')

function commit(hash: string, parents: string[], subject: string, boundary = false): GraphCommit {
  return { hash, parents, refs: [], authorName: 'Ada', authorDate: 0, committerDate: 0, subject, boundary }
}

/** `feat/search` has a worktree in the test snapshot; `feat/loose` is checked out nowhere. */
const GRAPH: ProjectGraph = {
  projectId: P.alpha,
  commits: [
    commit(SEARCH_TIP, [SEARCH_FIRST], 'Rank the results'),
    commit(SEARCH_FIRST, [BASE], 'Add the search index'),
    commit(LOOSE_TIP, [BASE], 'Try another parser'),
    commit(BASE, [], 'Merge the release', true)
  ],
  tips: [
    { label: 'feat/search', kind: 'branch', sha: SEARCH_TIP, class: 'pending' },
    { label: 'feat/loose', kind: 'branch', sha: LOOSE_TIP, class: 'review' }
  ],
  longLived: [{ name: 'origin/main', sha: BASE }],
  truncated: false,
  readAt: 0
}

function alpha(): Project {
  const project = testSnapshot().projects.find((p) => p.id === P.alpha)
  if (!project) throw new Error('alpha is missing from the test snapshot')
  return project
}

function setup(hash: string | null, configure?: (fake: FakeApi) => void): FakeApi {
  const fake = createFakeApi(testSnapshot(), GRAPH)
  configure?.(fake)
  renderWithApi(<CommitDiscussion project={alpha()} graph={GRAPH} hash={hash} onKeep={() => {}} />, fake)
  return fake
}

describe('CommitDiscussion', () => {
  it('asks for a selection and offers nothing without one', () => {
    setup(null)
    expect(screen.getByText('Select a commit to discuss its branch in Claude')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says which branch and which folder the session is about', () => {
    setup(SEARCH_FIRST)
    const group = screen.getByRole('group', { name: 'Discuss the selected commit' })
    expect(group.textContent).toContain(`${SEARCH_FIRST.slice(0, 7)} on feat/search`)
    expect(group.textContent).toContain('/alpha/.worktrees/search (the worktree of the branch)')
    expect(within(group).getByTitle(`${P.alpha}/.worktrees/search`)).toBeTruthy()
  })

  it('says when the branch is checked out nowhere', () => {
    setup(LOOSE_TIP)
    const group = screen.getByRole('group', { name: 'Discuss the selected commit' })
    expect(group.textContent).toContain('on feat/loose')
    expect(group.textContent).toContain('(the main checkout; the branch is not checked out anywhere)')
  })

  it('opens the discussion in Claude with the project and the full hash', async () => {
    const fake = setup(SEARCH_FIRST)
    fireEvent.click(screen.getByRole('button', { name: 'Discuss in Claude' }))
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'open', false)
    await waitFor(() => expect(fake.api.discussCommit).toHaveResolved())
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('copies the prompt and says so', async () => {
    const fake = setup(SEARCH_FIRST)
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }))
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'copy', false)
    expect((await screen.findByRole('status')).textContent).toBe('Prompt copied')
  })

  it('says why a fork point cannot be discussed and offers nothing', () => {
    setup(BASE)
    expect(screen.getByText(/A fork point on a long-lived branch is not unmerged work/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows the error when the discussion could not start', async () => {
    setup(SEARCH_FIRST, (fake) => fake.api.discussCommit.mockRejectedValueOnce(new Error('The commit is no longer in the graph')))
    fireEvent.click(screen.getByRole('button', { name: 'Discuss in Claude' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not start the discussion: The commit is no longer in the graph'
    )
  })
})

describe('ProjectGraphPanel with a selected commit', () => {
  it('offers the discussion of the commit selected in the lane graph', async () => {
    const fake = createFakeApi(testSnapshot(), GRAPH)
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    const subject = await screen.findByText('Add the search index')
    expect(screen.getByText('Select a commit to discuss its branch in Claude')).toBeTruthy()

    const row = subject.closest('[role="option"]')
    if (!row) throw new Error('the commit is not in a row of the graph')
    fireEvent.click(row)
    fireEvent.click(await screen.findByRole('button', { name: 'Discuss in Claude' }))
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'open', false)

    fireEvent.click(row)
    expect(screen.getByText('Select a commit to discuss its branch in Claude')).toBeTruthy()
  })

  it('stays one panel, with its selection, when a new snapshot arrives', async () => {
    const fake = createFakeApi(testSnapshot(), GRAPH)
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    const subject = await screen.findByText('Add the search index')
    fireEvent.click(subject.closest('[role="option"]') as HTMLElement)
    await screen.findByRole('button', { name: 'Discuss in Claude' })

    for (let i = 0; i < 3; i++) act(() => fake.push({ ...testSnapshot(), generatedAt: Date.now() + i }))

    expect(screen.getAllByRole('region', { name: 'Unmerged work' })).toHaveLength(1)
    expect(screen.getAllByRole('region', { name: /^Branches/ })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Discuss in Claude' })).toHaveLength(1)
  })
})

describe('ProjectGraphPanel and the branches kept as reference', () => {
  const SPIKE = 'spike/cache'
  const TIP = fakeSha('spike-tip')
  const WITH_SPIKE: ProjectGraph = {
    ...GRAPH,
    commits: [commit(TIP, [BASE], 'Try a cache'), ...GRAPH.commits],
    tips: [{ label: SPIKE, kind: 'branch', sha: TIP, class: 'review' }, ...GRAPH.tips]
  }

  /** The test snapshot with the mark of the spike, read `readAt`: another one reads the graph again. */
  function snapshot(reference: BranchReference | null, readAt = 1): Snapshot {
    const base = testSnapshot()
    return {
      ...base,
      projects: base.projects.map((p) =>
        p.id === P.alpha
          ? { ...p, readAt, branches: p.branches.map((b) => (b.name === SPIKE ? { ...b, reference } : b)) }
          : p
      )
    }
  }

  function show(graph: ProjectGraph, reference: BranchReference | null = null): FakeApi {
    const fake = createFakeApi(snapshot(reference), graph)
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    return fake
  }

  const panel = (): HTMLElement => screen.getByRole('region', { name: 'Unmerged work' })

  async function select(subject: string): Promise<void> {
    const row = (await screen.findByText(subject)).closest('[role="option"]')
    if (!row) throw new Error('the commit is not in a row of the graph')
    fireEvent.click(row)
  }

  it('keeps the branch of the selected commit on the tip drawn, and it then leaves the graph', async () => {
    const fake = show(WITH_SPIKE)
    await select('Try a cache')
    fireEvent.click(within(panel()).getByRole('button', { name: 'Keep as reference' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(SPIKE)).toBeTruthy()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Two caches' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }))
    expect(fake.api.keepAsReference).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE, TIP, 'Two caches')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fake.api.getGraph.mockResolvedValue(GRAPH)
    act(() => fake.push(snapshot({ note: 'Two caches', held: true }, 2)))
    await waitFor(() => expect(screen.queryByText('Try a cache')).toBeNull())
    expect(within(panel()).getByText('Select a commit to discuss its branch in Claude')).toBeTruthy()
    expect(panel().textContent).toContain(`Kept as reference, not drawn: ${SPIKE}`)
  })

  it('does not offer it for a branch with an open merge request', async () => {
    show(WITH_SPIKE)
    await select('Add the search index')
    expect(within(panel()).getByRole('button', { name: 'Discuss in Claude' })).toBeTruthy()
    expect(within(panel()).queryByRole('button', { name: 'Keep as reference' })).toBeNull()
  })

  it('names the branches it does not draw also when there is nothing to draw', async () => {
    show({ ...GRAPH, commits: [], tips: [] }, { note: '', held: true })
    expect(await screen.findByText('No unmerged branches')).toBeTruthy()
    expect(panel().textContent).toContain(SPIKE)
  })

  it('does not name a branch whose mark no longer holds', async () => {
    show(WITH_SPIKE, { note: 'Before it moved', held: false })
    await screen.findByText('Try a cache')
    expect(panel().textContent).not.toContain('Kept as reference')
  })

  it('shows the kept branches on request, with the action to stop keeping, and hides them again', async () => {
    const fake = show(GRAPH, { note: 'Two caches', held: true })
    fake.api.getGraph.mockImplementation((_id: string, withKept?: boolean) =>
      Promise.resolve(withKept ? WITH_SPIKE : GRAPH)
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Show in the graph' }))
    await select('Try a cache')
    expect(within(panel()).queryByRole('button', { name: 'Keep as reference' })).toBeNull()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Copy prompt' }))
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, TIP, 'copy', true)

    fake.api.stopKeeping.mockRejectedValueOnce(new Error('Read-only file'))
    fireEvent.click(within(panel()).getByRole('button', { name: 'Stop keeping' }))
    expect(fake.api.stopKeeping).toHaveBeenCalledExactlyOnceWith(P.alpha, SPIKE)
    expect((await within(panel()).findByRole('alert')).textContent).toBe(
      `Could not stop keeping ${SPIKE}: Read-only file`
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hide from the graph' }))
    await waitFor(() => expect(screen.queryByText('Try a cache')).toBeNull())
    expect(screen.getByRole('button', { name: 'Show in the graph' })).toBeTruthy()
  })

  it('hides the next branch kept after the last one shown stopped being kept', async () => {
    const fake = show(GRAPH, { note: '', held: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Show in the graph' }))
    await waitFor(() => expect(fake.api.getGraph).toHaveBeenLastCalledWith(P.alpha, true))
    act(() => fake.push(snapshot(null, 2)))
    await waitFor(() => expect(fake.api.getGraph).toHaveBeenLastCalledWith(P.alpha, false))
    act(() => fake.push(snapshot({ note: '', held: true }, 3)))
    expect(await screen.findByRole('button', { name: 'Show in the graph' })).toBeTruthy()
  })

  it('offers to keep a branch whose name no prompt can carry', async () => {
    const name = 'spike/#12'
    const base = snapshot(null)
    const fake = createFakeApi(
      {
        ...base,
        projects: base.projects.map((p) => ({
          ...p,
          branches: p.branches.map((b) => (b.name === SPIKE ? { ...b, name } : b))
        }))
      },
      { ...WITH_SPIKE, tips: WITH_SPIKE.tips.map((t) => (t.label === SPIKE ? { ...t, label: name } : t)) }
    )
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    await select('Try a cache')
    expect(within(panel()).queryByRole('button', { name: 'Discuss in Claude' })).toBeNull()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Keep as reference' }))
    expect(within(screen.getByRole('dialog')).getByText(name)).toBeTruthy()
  })
})
