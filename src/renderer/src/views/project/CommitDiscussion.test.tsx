import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { GraphCommit, Project, ProjectGraph } from '@shared/model'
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
  renderWithApi(<CommitDiscussion project={alpha()} graph={GRAPH} hash={hash} />, fake)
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
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'open')
    await waitFor(() => expect(fake.api.discussCommit).toHaveResolved())
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('copies the prompt and says so', async () => {
    const fake = setup(SEARCH_FIRST)
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }))
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'copy')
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
    expect(fake.api.discussCommit).toHaveBeenCalledExactlyOnceWith(P.alpha, SEARCH_FIRST, 'open')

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
