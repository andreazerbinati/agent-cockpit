import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Project, ProjectGraph } from '@shared/model'
import { fakeSha, makeBranch, makeSession, makeWorktree, verdict } from '../../mock/factories'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { ProjectDetail } from './ProjectDetail'

const WT = `${P.alpha}/.worktrees/search`

function setup(
  projectId = P.alpha,
  graph?: ProjectGraph,
  configure?: (fake: FakeApi) => void
): { fake: FakeApi; onBack: () => void } {
  const fake = createFakeApi(testSnapshot(), graph)
  configure?.(fake)
  const onBack = vi.fn()
  renderWithApi(<ProjectDetail projectId={projectId} onBack={onBack} />, fake)
  return { fake, onBack }
}

/** Renders a project of the test snapshot after `change` was applied to it. */
function setupChanged(projectId: string, change: (project: Project) => Project): FakeApi {
  const snapshot = testSnapshot()
  const fake = createFakeApi({
    ...snapshot,
    projects: snapshot.projects.map((p) => (p.id === projectId ? change(p) : p))
  })
  renderWithApi(<ProjectDetail projectId={projectId} onBack={() => undefined} />, fake)
  return fake
}

async function branchesTable(): Promise<HTMLElement> {
  const region = await screen.findByRole('region', { name: 'Branches' })
  return within(region).getByRole('table')
}

function branchNames(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]?.querySelector('.font-mono')?.textContent ?? '')
}

describe('ProjectDetail header', () => {
  it('shows the project, its default and long-lived branches and the age of its data', async () => {
    setup()
    expect(await screen.findByRole('heading', { level: 1, name: 'alpha' })).toBeTruthy()
    expect(screen.getByText('~/dev/alpha')).toBeTruthy()
    expect(screen.getByText('origin/develop')).toBeTruthy()
    expect(screen.getByText('Merge requests read 2 h ago')).toBeTruthy()
  })

  it('has the theme switch in the header', async () => {
    setup()
    expect(await screen.findByRole('switch', { name: 'Light theme' })).toBeTruthy()
  })

  it('opens the main checkout in the editor, the terminal and the Finder', async () => {
    const { fake } = setup()
    const group = await screen.findByRole('group', { name: 'Open the main checkout' })
    fireEvent.click(within(group).getByRole('button', { name: 'Editor' }))
    fireEvent.click(within(group).getByRole('button', { name: 'Terminal' }))
    fireEvent.click(within(group).getByRole('button', { name: 'Finder' }))
    expect(fake.api.openPath.mock.calls).toEqual([
      [P.alpha, 'editor'],
      [P.alpha, 'terminal'],
      [P.alpha, 'finder']
    ])
  })

  it('refreshes this project only', async () => {
    const { fake } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
    expect(fake.api.refreshLocal).toHaveBeenCalledWith(P.alpha)
    fireEvent.click(screen.getByRole('button', { name: 'Fetch & merge requests' }))
    expect(fake.api.refreshNetwork).toHaveBeenCalledWith(P.alpha)
  })

  it('goes back with the button and with Escape', async () => {
    const { onBack } = setup()
    fireEvent.click(await screen.findByRole('button', { name: /Projects/ }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(2)
  })

  it('shows the errors of a project that failed to read', async () => {
    const snapshot = testSnapshot()
    const fake = createFakeApi({
      ...snapshot,
      projects: snapshot.projects.map((p) =>
        p.id === P.delta
          ? {
              ...p,
              local: { state: 'failed' as const, error: 'fatal: bad object HEAD' },
              notes: [{ code: 'fetch-failed', detail: 'timeout' }]
            }
          : p
      )
    })
    renderWithApi(<ProjectDetail projectId={P.delta} onBack={() => undefined} />, fake)
    const problems = await screen.findByRole('list', { name: 'Notes and errors' })
    expect(within(problems).getByText('The local read failed')).toBeTruthy()
    expect(within(problems).getByText('fatal: bad object HEAD')).toBeTruthy()
    expect(within(problems).getByText('git fetch failed')).toBeTruthy()
  })

  it('says a failed read once: the notes an error already says are not listed again', async () => {
    setupChanged(P.delta, (p) => ({
      ...p,
      local: { state: 'failed', error: 'fatal: bad object HEAD' },
      network: { ...p.network, fetchError: 'timeout', mergeRequestsError: 'HTTP 502' },
      notes: [
        { code: 'read-failed', detail: 'fatal: bad object HEAD' },
        { code: 'fetch-failed', detail: 'timeout' },
        { code: 'merge-requests-unavailable', detail: 'HTTP 502' },
        { code: 'merge-requests-partial' }
      ]
    }))
    const problems = await screen.findByRole('list', { name: 'Notes and errors' })
    const lines = within(problems)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(lines).toEqual([
      'The local read failed' + 'fatal: bad object HEAD',
      'git fetch failed' + 'timeout',
      'Merge requests could not be read' + 'HTTP 502',
      'Only some merge requests were read'
    ])
    expect(within(problems).queryByText('The project could not be read')).toBeNull()
  })

  it('keeps a note when no error of its own says it', async () => {
    setupChanged(P.delta, (p) => ({ ...p, notes: [{ code: 'fetch-failed', detail: 'timeout' }] }))
    const problems = await screen.findByRole('list', { name: 'Notes and errors' })
    expect(within(problems).getByText('git fetch failed')).toBeTruthy()
  })

  it('warns that the data may be old when the last read failed', async () => {
    setupChanged(P.delta, (p) => ({ ...p, local: { state: 'failed', error: 'boom' } }))
    await screen.findByRole('heading', { level: 1, name: 'delta' })
    const main = screen.getByRole('main')
    expect(main.firstElementChild?.getAttribute('role')).toBe('status')
    const banner = within(main).getAllByRole('status')[0]!
    expect(banner.textContent).toMatch(
      /^The last read of this project failed\. What is shown below comes from the last successful read, .+ ago\.$/
    )
    expect(banner.querySelector('span')?.getAttribute('title')).toBeTruthy()
  })

  it('names the age of the earlier read in the banner', async () => {
    const readAt = Date.now() - 3 * 24 * 3_600_000
    setupChanged(P.delta, (p) => ({ ...p, readAt, local: { state: 'failed', error: 'boom' } }))
    await screen.findByRole('heading', { level: 1, name: 'delta' })
    expect(within(screen.getByRole('main')).getByText('3 d ago')).toBeTruthy()
  })

  it('warns that the data may be incomplete when the failed read gave it', async () => {
    setupChanged(P.delta, (p) => ({
      ...p,
      local: { state: 'failed', error: 'boom' },
      notes: [{ code: 'read-failed', detail: 'boom' }]
    }))
    await screen.findByRole('heading', { level: 1, name: 'delta' })
    expect(within(screen.getByRole('main')).getAllByRole('status')[0]?.textContent).toBe(
      'The last read of this project failed: what is shown below may be incomplete.'
    )
  })

  it('keeps the warning of the earlier read while the project is read again with the error set', async () => {
    setupChanged(P.delta, (p) => ({ ...p, local: { state: 'reading', error: 'boom' } }))
    await screen.findByRole('heading', { level: 1, name: 'delta' })
    expect(within(screen.getByRole('main')).getAllByRole('status')[0]?.textContent).toMatch(
      /comes from the last successful read/
    )
  })

  it('keeps the warning while the project is read again', async () => {
    setupChanged(P.delta, (p) => ({
      ...p,
      local: { state: 'reading', error: null },
      notes: [{ code: 'read-failed', detail: 'fatal: bad object HEAD' }]
    }))
    await screen.findByRole('heading', { level: 1, name: 'delta' })
    expect(within(screen.getByRole('main')).getByText(/may be incomplete\.$/)).toBeTruthy()
  })

  it('keeps the whole detail of a failed read in the tooltip of the shortened error', async () => {
    setupChanged(P.delta, (p) => ({
      ...p,
      local: { state: 'failed', error: 'fatal: bad object' },
      notes: [{ code: 'read-failed', detail: 'fatal: bad object HEAD\nerror: the object file is empty' }]
    }))
    const problems = await screen.findByRole('list', { name: 'Notes and errors' })
    expect(within(problems).getByText('fatal: bad object').getAttribute('title')).toBe(
      'fatal: bad object HEAD\nerror: the object file is empty'
    )
  })

  it('shows no warning when the last read went well', async () => {
    setup()
    await screen.findByRole('heading', { level: 1, name: 'alpha' })
    expect(within(screen.getByRole('main')).queryByText(/last read of this project failed/)).toBeNull()
  })

  it('names the last successful fetch', async () => {
    setupChanged(P.alpha, (p) => ({ ...p, network: { ...p.network, fetchedAt: Date.now() - 2 * 3_600_000 } }))
    expect(await screen.findByText('Last successful fetch 2 h ago')).toBeTruthy()
  })

  it('says when the project was never fetched from here', async () => {
    setup()
    expect(await screen.findByText('Never fetched from here')).toBeTruthy()
  })

  it('gives the keyboard focus to the project name when it opens', async () => {
    setup()
    const heading = await screen.findByRole('heading', { level: 1, name: 'alpha' })
    expect(heading.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement).toBe(heading)
  })

  it('says when the project is gone', async () => {
    setup('/nowhere')
    expect(await screen.findByText('This project is no longer in the list')).toBeTruthy()
  })
})

describe('ProjectDetail sessions', () => {
  it('shows state, detail, last branch, merge requests and opens the session in Claude', async () => {
    const { fake } = setup()
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    const waiting = within(region).getByText('Wire up the search page').closest('tr')!
    expect(within(waiting).getByText('Waiting for you')).toBeTruthy()
    expect(within(waiting).getByText('Waiting for your answer')).toBeTruthy()
    expect(within(waiting).getByText('feat/search')).toBeTruthy()
    expect(within(waiting).getByText('.worktrees/search')).toBeTruthy()
    expect(waiting.textContent).not.toContain('now on')
    fireEvent.click(within(waiting).getByRole('button', { name: /Open merge request 12/ }))
    expect(fake.api.openMergeRequest).toHaveBeenCalledWith('https://gitlab.example.com/acme/alpha/-/merge_requests/12')
    fireEvent.click(within(waiting).getByRole('button', { name: 'Open in Claude: Wire up the search page' }))
    expect(fake.api.openSession).toHaveBeenCalledWith('local_a1')
  })

  it('says when the checkout of the last branch is now on another one', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    const row = within(region).getByText('Profile the index build').closest('tr')!
    expect(within(row).getByText('perf/index')).toBeTruthy()
    expect(row.textContent).toContain('Main checkout, now on another branch')
    expect(within(row).getByTitle('Now on main')).toBeTruthy()
  })

  it('says when the worktree of the last branch was removed, and when no branch is known', async () => {
    const snapshot = testSnapshot()
    const work = {
      local_a1: { branch: 'old', path: `${P.alpha}/.claude/worktrees/old`, missing: true, branchNow: null },
      local_a2: { branch: null, path: P.alpha, missing: false, branchNow: 'main' }
    }
    const fake = createFakeApi({
      ...snapshot,
      sessions: snapshot.sessions.map((s) => ({ ...s, work: work[s.id as keyof typeof work] ?? s.work }))
    })
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    const removed = within(region).getByText('Wire up the search page').closest('tr')!
    expect(removed.textContent).toContain('.claude/worktrees/old, removed')
    const unknown = within(region).getByText('Profile the index build').closest('tr')!
    expect(within(unknown).getByTitle('The branch is not known, or none was checked out')).toBeTruthy()
    expect(unknown.textContent).not.toContain('now on')
  })

  it('lists the waiting session before the running one', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    const rows = within(region).getAllByRole('row').slice(1)
    expect(rows[0]?.textContent).toContain('Wire up the search page')
    expect(rows[1]?.textContent).toContain('Profile the index build')
  })

  it('says when there is none', async () => {
    setup(P.charlie)
    expect(await screen.findByText('No open session in this project.')).toBeTruthy()
  })

  it.each([
    [
      { storeFound: false, warnings: [], cloud: { state: 'read' as const, readAt: 0, partial: false } },
      'The Claude session store was not found, so only sessions with a running process are shown.'
    ],
    [{ storeFound: true, warnings: ['unreadable-record'], cloud: { state: 'read' as const, readAt: 0, partial: false } }, '1 session record skipped, so a session may be missing.'],
    [
      { storeFound: false, warnings: ['unreadable-record', 'unreadable-record'], cloud: { state: 'read' as const, readAt: 0, partial: false } },
      'The Claude session store was not found, so only sessions with a running process are shown. 2 session records skipped, so a session with a running process may be missing too.'
    ]
  ])('does not say there is none when the sessions were not all read: %o', async (read, reason) => {
    const fake = createFakeApi({ ...testSnapshot(), sessionsRead: { readAt: 0, ...read } })
    renderWithApi(<ProjectDetail projectId={P.charlie} onBack={() => undefined} />, fake)
    expect(await screen.findByText(`No open session found in this project. ${reason}`)).toBeTruthy()
    expect(screen.queryByText('No open session in this project.')).toBeNull()
  })

  it('lists the running subagents of a session below it, a nested one after its starter', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    const rows = within(region).getAllByRole('row').slice(1)
    expect(rows.map((row) => row.textContent?.includes('Subagent') ?? false)).toEqual([false, false, true, true])
    expect(rows[1]?.textContent).toContain('Profile the index build')

    const first = rows[2]!
    expect(within(first).getByText('Build the index reader')).toBeTruthy()
    expect(within(first).getByText('implementer, in the background')).toBeTruthy()
    expect(within(first).getByText('.claude/worktrees/agent-1')).toBeTruthy()
    expect(within(first).getByText('worktree-agent-1')).toBeTruthy()
    expect(within(first).getByText('Running for 12 min')).toBeTruthy()
    expect(within(first).getByText('Last activity 30 s ago')).toBeTruthy()

    const nested = rows[3]!
    expect(within(nested).getByText('Find the callers')).toBeTruthy()
    expect(within(nested).getByText('Explore, level 2, started by “Build the index reader”')).toBeTruthy()
    expect(within(nested).getByText('Checkout of the session')).toBeTruthy()
    expect(within(nested).getByText('Running for 8 min')).toBeTruthy()
    expect(within(nested).getByText('No activity for 7 min')).toBeTruthy()
    const indent = (row: HTMLElement): number => Number.parseInt(row.querySelector('td')!.style.paddingLeft, 10)
    expect(indent(nested)).toBeGreaterThan(indent(first))
  })

  it('opens in Claude the session that runs a subagent', async () => {
    const { fake } = setup()
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    fireEvent.click(
      within(region).getByRole('button', { name: 'Open in Claude the session of the subagent: Find the callers' })
    )
    expect(fake.api.openSession).toHaveBeenCalledWith('local_a2')
  })

  it('offers no Claude button for the subagents of a CLI session', async () => {
    const snapshot = testSnapshot()
    const fake = createFakeApi({
      ...snapshot,
      sessions: snapshot.sessions.map((s) => (s.id === 'local_a2' ? { ...s, source: 'cli' as const } : s))
    })
    renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
    const region = await screen.findByRole('region', { name: 'Open sessions' })
    expect(within(region).getByText('Find the callers')).toBeTruthy()
    expect(within(region).queryByRole('button', { name: /the session of the subagent/ })).toBeNull()
  })
})

describe('ProjectDetail digests', () => {
  it('shows the digests of this project, after the open sessions', async () => {
    setup()
    const region = await screen.findByRole('region', { name: /Digests/ })
    const titles = within(region)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]!.firstElementChild!.textContent)
    expect(titles).toEqual([
      'Search ranking decisions',
      'Index build profile',
      'Cache spike dead ends',
      'Release checklist',
      'Legacy importer'
    ])
    expect(within(region).queryByText('Config loader migration')).toBeNull()
    expect(within(region).queryByText('Vendor API quirks')).toBeNull()
    const sessions = screen.getByRole('region', { name: 'Open sessions' })
    expect(sessions.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows only the digest of another project there', async () => {
    setup(P.bravo)
    const region = await screen.findByRole('region', { name: /Digests/ })
    expect(within(region).getByText('Config loader migration')).toBeTruthy()
    expect(within(region).queryByText('Search ranking decisions')).toBeNull()
  })

  it('says so when the project has no digest', async () => {
    setup(P.charlie)
    expect(await screen.findByText('No digest about this project.')).toBeTruthy()
  })

  it('opens the artifact and the file of a digest through the API', async () => {
    const { fake } = setup()
    const region = await screen.findByRole('region', { name: /Digests/ })
    fireEvent.click(within(region).getByRole('button', { name: 'Open the artifact of Search ranking decisions' }))
    expect(fake.api.openDigestArtifact).toHaveBeenCalledWith(testSnapshot().digests[0]!.path)
    fireEvent.click(within(region).getByRole('button', { name: 'Open the digest Release checklist in the editor' }))
    expect(fake.api.openDigest).toHaveBeenCalledWith(expect.stringContaining('release-checklist.md'), 'editor')
  })
})

describe('ProjectDetail checkouts', () => {
  it('shows the main checkout and each extra worktree', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Checkouts' })
    const rows = within(region).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)

    const main = rows[0]!
    expect(within(main).getByText('Main checkout')).toBeTruthy()
    expect(within(main).getByText('Clean')).toBeTruthy()
    expect(within(main).queryByText('Keep')).toBeNull()

    const wt = rows[1]!
    expect(within(wt).getByText('.worktrees/search')).toBeTruthy()
    expect(within(wt).getByText('feat/search')).toBeTruthy()
    expect(within(wt).getByText('2 modified, 1 untracked')).toBeTruthy()
    expect(within(wt).getByText('Rebase in progress')).toBeTruthy()
    expect(within(wt).getByText('Created by the Claude app')).toBeTruthy()
    expect(within(wt).getByText('Keep')).toBeTruthy()
    expect(within(wt).getByText('Wire up the search page')).toBeTruthy()
  })

  it('shows a missing worktree as missing and does not offer to open it', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Checkouts' })
    const missing = within(region).getByText('Missing: the folder is gone').closest('tr')!
    expect(within(missing).getByText('Needs a look')).toBeTruthy()
    for (const button of within(missing).getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it('opens a worktree with the right path and target', async () => {
    const { fake } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Open worktree .worktrees/search in the terminal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open worktree .worktrees/search in the editor' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show worktree .worktrees/search in the Finder' }))
    expect(fake.api.openPath.mock.calls).toEqual([
      [WT, 'terminal'],
      [WT, 'editor'],
      [WT, 'finder']
    ])
  })

  it('opens the main checkout from its row', async () => {
    const { fake } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Show the main checkout in the Finder' }))
    expect(fake.api.openPath).toHaveBeenCalledWith(P.alpha, 'finder')
  })
})

describe('ProjectDetail branches', () => {
  it('hides the safe and keep branches by default', async () => {
    setup()
    const table = await branchesTable()
    expect(branchNames(table)).toEqual(['feat/search', 'spike/cache'])
  })

  it('toggles a class with the chips, which show the counts', async () => {
    setup()
    const table = await branchesTable()
    const group = screen.getByRole('group', { name: 'Show branches by class' })
    const safe = within(group).getByRole('button', { name: /Safe to clean/ })
    expect(safe.getAttribute('aria-pressed')).toBe('false')
    expect(safe.textContent).toContain('1')

    fireEvent.click(safe)
    expect(safe.getAttribute('aria-pressed')).toBe('true')
    expect(branchNames(table)).toContain('fix/typo')

    fireEvent.click(within(group).getByRole('button', { name: /Pending/ }))
    expect(branchNames(table).join()).not.toContain('feat/search')

    fireEvent.click(within(group).getByRole('button', { name: /Keep/ }))
    expect(branchNames(table)).toContain('main')
  })

  it('explains an empty selection', async () => {
    setup()
    const table = await branchesTable()
    const group = screen.getByRole('group', { name: 'Show branches by class' })
    fireEvent.click(within(group).getByRole('button', { name: /Pending/ }))
    fireEvent.click(within(group).getByRole('button', { name: /Needs a look/ }))
    expect(
      within(table).getByText('No class is selected. Hidden: 1 Pending, 1 Needs a look, 1 Safe to clean, 1 Keep.')
    ).toBeTruthy()
  })

  it('names what is hidden when no branch of the shown classes exists', async () => {
    setupChanged(P.alpha, (p) => ({
      ...p,
      branches: [
        makeBranch({ name: 'k1', verdict: verdict('keep', 'long-lived') }),
        makeBranch({ name: 's1', verdict: verdict('safe', 'merged-into-long-lived', { target: 'origin/main' }) }),
        makeBranch({ name: 's2', verdict: verdict('safe', 'merged-into-long-lived', { target: 'origin/main' }) })
      ]
    }))
    const table = await branchesTable()
    expect(
      within(table).getByText('No Pending or Needs a look branch. Hidden: 2 Safe to clean, 1 Keep.')
    ).toBeTruthy()
  })

  it('counts the shown branches against all of them, and shows all with one button', async () => {
    setup()
    const table = await branchesTable()
    const region = screen.getByRole('region', { name: 'Branches' })
    const heading = within(region).getByRole('heading', { name: 'Branches' })
    expect(heading.nextElementSibling?.textContent).toBe('2 of 4')

    fireEvent.click(within(region).getByRole('button', { name: 'Show all' }))
    expect(branchNames(table)).toHaveLength(4)
    expect(heading.nextElementSibling?.textContent).toBe('4')
    expect(within(region).queryByRole('button', { name: 'Show all' })).toBeNull()

    const group = within(region).getByRole('group', { name: 'Show branches by class' })
    fireEvent.click(within(group).getByRole('button', { name: /Keep/ }))
    expect(within(region).getByRole('button', { name: 'Show all' })).toBeTruthy()
    expect(heading.nextElementSibling?.textContent).toBe('3 of 4')
  })

  it('offers no "Show all" when the classes that are off have no branch', async () => {
    setupChanged(P.alpha, (p) => ({
      ...p,
      branches: p.branches.filter((b) => b.verdict.class === 'pending' || b.verdict.class === 'review')
    }))
    const region = await screen.findByRole('region', { name: 'Branches' })
    const group = within(region).getByRole('group', { name: 'Show branches by class' })
    expect(within(group).getByRole('button', { name: /Keep/ }).getAttribute('aria-pressed')).toBe('false')
    expect(within(region).queryByRole('button', { name: 'Show all' })).toBeNull()
  })

  it('puts the merge request and the sessions before the worktree', async () => {
    setup()
    const table = await branchesTable()
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent)
    expect(headers).toEqual([
      'Branch',
      'Branch class',
      'Reason',
      'In long-lived',
      'Merge request',
      'Sessions',
      'Worktree',
      'Ahead / local only',
      'Upstream',
      'Tip'
    ])
  })

  it('marks, for each long-lived branch, whether it has the work of the branch', async () => {
    setupChanged(P.alpha, (p) => ({
      ...p,
      branches: p.branches.map((b) =>
        b.name === 'spike/cache'
          ? {
              ...b,
              longLivedMerges: [
                { longLived: 'origin/main', state: 'no' },
                { longLived: 'origin/develop', state: 'merge-request', iid: 9 }
              ]
            }
          : b
      )
    }))
    const table = await branchesTable()
    fireEvent.click(within(screen.getByRole('region', { name: 'Branches' })).getByRole('button', { name: 'Show all' }))

    const typo = within(table).getByText('fix/typo').closest('tr')!
    expect(within(typo).getByTitle('In origin/main').textContent).toBe('main')
    expect(within(typo).getByTitle('Not in origin/develop').textContent).toBe('–develop')

    const spike = within(table).getByText('spike/cache').closest('tr')!
    expect(within(spike).getByTitle('Not in origin/main')).toBeTruthy()
    expect(within(spike).getByTitle('In origin/develop through merge request !9').textContent).toBe('develop!9')

    const feat = within(table).getByText('feat/search').closest('tr')!
    expect(within(feat).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual([
      'Not in origin/main',
      'Not in origin/develop'
    ])
  })

  it('shows the sessions of the checkout where the branch is checked out', async () => {
    setup()
    const table = await branchesTable()
    const feat = within(table).getByText('feat/search').closest('tr')!
    expect(within(feat).getByText('Wire up the search page')).toBeTruthy()
    expect(within(feat).queryByText('Profile the index build')).toBeNull()
    const spike = within(table).getByText('spike/cache').closest('tr')!
    expect(within(spike).queryByText('Wire up the search page')).toBeNull()
    expect(within(spike).queryByText('Profile the index build')).toBeNull()

    fireEvent.click(within(screen.getByRole('region', { name: 'Branches' })).getByRole('button', { name: 'Show all' }))
    const main = within(table).getByText('main', { selector: 'span' }).closest('tr')!
    expect(within(main).getByText('Profile the index build')).toBeTruthy()
    expect(within(main).queryByText('Wire up the search page')).toBeNull()
  })

  it('shows the worktree path on one line, with the full path in the tooltip', async () => {
    setup()
    const table = await branchesTable()
    const feat = within(table).getByText('feat/search').closest('tr')!
    const path = within(feat).getByText('.worktrees/search')
    expect(path.className).toContain('truncate')
    expect(path.getAttribute('title')).toBe(WT)
  })

  it('marks unmerged branches and shows reason, upstream and merge request', async () => {
    const { fake } = setup()
    const table = await branchesTable()
    const feat = within(table).getByText('feat/search').closest('tr')!
    expect(within(feat).getByText('Unmerged')).toBeTruthy()
    expect(within(feat).getByText('Pending')).toBeTruthy()
    expect(within(feat).getByText('2 ahead')).toBeTruthy()
    expect(within(feat).getByText('origin/feat/search')).toBeTruthy()
    expect(within(feat).getByText('draft')).toBeTruthy()
    expect(within(feat).getByText('conflicts')).toBeTruthy()
    fireEvent.click(within(feat).getByRole('button', { name: /Open merge request 12/ }))
    expect(fake.api.openMergeRequest).toHaveBeenCalledOnce()

    const spike = within(table).getByText('spike/cache').closest('tr')!
    expect(within(spike).getByText('upstream gone')).toBeTruthy()
    expect(within(spike).getByText('3 local only')).toBeTruthy()
  })
})

describe('ProjectDetail branch and worktree classes', () => {
  it('names the columns after what they classify', async () => {
    setup()
    const checkouts = await screen.findByRole('region', { name: 'Checkouts' })
    expect(within(checkouts).getByRole('columnheader', { name: 'Worktree class' })).toBeTruthy()
    expect(within(checkouts).queryByRole('columnheader', { name: 'Class' })).toBeNull()
  })

  it('adds the class of the branch under a worktree whose class differs', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Checkouts' })
    const wt = within(region).getByText('.worktrees/search').closest('tr')!
    const line = within(wt).getByText('Branch', { exact: false, selector: 'div' })
    expect(line.textContent).toContain('Branch')
    expect(within(line).getByText('Pending')).toBeTruthy()
    expect(line.textContent).toContain('MR !12 is open')
  })

  it('adds nothing when the classes are equal or the worktree has no branch', async () => {
    setupChanged(P.alpha, (p) => ({
      ...p,
      branches: p.branches.map((b) => (b.name === 'feat/search' ? { ...b, verdict: verdict('keep', 'long-lived') } : b)),
      worktrees: [
        ...p.worktrees,
        makeWorktree({ path: `${P.alpha}/.worktrees/detached`, detached: true, verdict: verdict('safe', 'merged-into-long-lived', { target: 'origin/main' }) })
      ]
    }))
    const region = await screen.findByRole('region', { name: 'Checkouts' })
    const rows = within(region).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(4)
    expect(within(rows[3]!).getByText('.worktrees/detached')).toBeTruthy()
    for (const row of rows) {
      expect(within(row).queryByText('Branch', { exact: false, selector: 'div' })).toBeNull()
    }
  })
})

describe('ProjectDetail stashes', () => {
  it('collapses the stash list', async () => {
    setup()
    const region = await screen.findByRole('region', { name: 'Stashes' })
    const details = region.querySelector('details')!
    expect(details.open).toBe(false)
    expect(within(region).getByText('stash@{0}')).toBeTruthy()
    expect(within(region).getByText('On main: scratch')).toBeTruthy()
  })
})

describe('ProjectGraphPanel', () => {
  const graph: ProjectGraph = {
    projectId: P.alpha,
    commits: [
      {
        hash: fakeSha('c1'),
        parents: [],
        refs: ['feat/search'],
        authorName: 'Ada',
        authorDate: Date.now() - 3_600_000,
        committerDate: Date.now() - 3_600_000,
        subject: 'Add the search index',
        boundary: false
      }
    ],
    tips: [],
    longLived: [],
    truncated: false,
    readAt: 0
  }

  it('draws the commits in the lane graph', async () => {
    const { fake } = setup(P.alpha, graph)
    expect(await screen.findByText('Add the search index')).toBeTruthy()
    expect(screen.getAllByText('feat/search').length).toBeGreaterThan(0)
    expect(fake.api.getGraph).toHaveBeenCalledWith(P.alpha, false)
  })

  it('shows a loading state, then the empty state', async () => {
    let resolve: (graph: ProjectGraph) => void = () => undefined
    const { fake } = setup(P.charlie, undefined, (f) =>
      f.api.getGraph.mockReturnValue(new Promise<ProjectGraph>((r) => (resolve = r)))
    )
    expect((await screen.findByRole('status')).textContent).toMatch(/Reading the commits/)
    resolve({ projectId: P.charlie, commits: [], tips: [], longLived: [], truncated: false, readAt: 0 })
    expect(await screen.findByText('No unmerged branches')).toBeTruthy()
    expect(fake.api.getGraph).toHaveBeenCalledTimes(1)
  })

  it('shows an error and tries again', async () => {
    const { fake } = setup(P.alpha, undefined, (f) =>
      f.api.getGraph.mockRejectedValueOnce(new Error('git log failed'))
    )
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('git log failed')
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByText('No unmerged branches')).toBeTruthy())
    expect(fake.api.getGraph).toHaveBeenCalledTimes(2)
  })

  it('reads the graph again when the project is read again', async () => {
    const { fake } = setup()
    await screen.findByText('No unmerged branches')
    const snapshot = testSnapshot()
    fake.push({
      ...snapshot,
      projects: snapshot.projects.map((p) => (p.id === P.alpha ? { ...p, readAt: p.readAt + 1 } : p))
    })
    await waitFor(() => expect(fake.api.getGraph).toHaveBeenCalledTimes(2))
  })

  it('tells when the commit list was truncated', async () => {
    setup(P.alpha, { ...graph, truncated: true })
    expect(await screen.findByRole('note')).toBeTruthy()
  })
})

describe('ProjectDetail cloud sessions', () => {
  it('shows a cloud session with its branch, and opens it on claude.ai', async () => {
    const snapshot = testSnapshot()
    const cloud = makeSession({
      id: 'session_01x',
      source: 'cloud',
      title: 'Cloud work',
      cwd: null,
      repository: 'gitlab.example.com/acme/charlie',
      branch: 'claude/feat',
      projectId: P.charlie
    })
    const fake = createFakeApi({ ...snapshot, sessions: [cloud] })
    renderWithApi(<ProjectDetail projectId={P.charlie} onBack={() => undefined} />, fake)
    const row = within(await screen.findByRole('region', { name: 'Open sessions' })).getByText('Cloud work').closest('tr')!
    expect(within(row).getByText('Claude Code in the cloud')).toBeTruthy()
    expect(within(row).getByText('claude/feat')).toBeTruthy()
    expect(within(row).getByText('In the cloud')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Open on claude.ai: Cloud work' }))
    expect(fake.api.openSession).toHaveBeenCalledWith('session_01x')
  })
})
