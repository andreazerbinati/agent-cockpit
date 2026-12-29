import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import type { PerimeterFolder, Project, Snapshot } from '@shared/model'
import { makeSnapshot } from '../../mock/factories'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { makeSession } from '../../mock/factories'
import { renderWithApi } from '../../test/render'
import { Overview, type OverviewUi } from './Overview'

function Harness({
  onOpen = () => undefined,
  onOpenSettings = () => undefined
}: {
  onOpen?: (id: string) => void
  onOpenSettings?: () => void
}) {
  const [filter, setFilter] = useState('')
  const [quietOpen, setQuietOpen] = useState(false)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const scrollTopRef = useRef(0)
  const ui: OverviewUi = { filter, setFilter, quietOpen, setQuietOpen, snoozedOpen, setSnoozedOpen, scrollTopRef }
  return <Overview ui={ui} onOpenProject={onOpen} onOpenWorktrees={() => undefined} onOpenSkills={() => undefined} onOpenSettings={onOpenSettings} />
}

function FocusHarness({ id }: { id: string }) {
  const [filter, setFilter] = useState('')
  const [quietOpen, setQuietOpen] = useState(false)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const scrollTopRef = useRef(0)
  const ui: OverviewUi = { filter, setFilter, quietOpen, setQuietOpen, snoozedOpen, setSnoozedOpen, scrollTopRef }
  return <Overview ui={ui} onOpenProject={() => undefined} onOpenWorktrees={() => undefined} onOpenSkills={() => undefined} onOpenSettings={() => undefined} focusProjectId={id} />
}

async function setup(snapshot: Snapshot = testSnapshot(), onOpen?: (id: string) => void, onOpenSettings?: () => void): Promise<FakeApi> {
  const fake = createFakeApi(snapshot)
  renderWithApi(<Harness onOpen={onOpen} onOpenSettings={onOpenSettings} />, fake)
  await screen.findByRole('heading', { name: 'Agent Cockpit' })
  return fake
}

function withProject(snapshot: Snapshot, id: string, change: (p: Project) => Project): Snapshot {
  return { ...snapshot, projects: snapshot.projects.map((p) => (p.id === id ? change(p) : p)) }
}

function rowNames(): string[] {
  const list = screen.getByRole('region', { name: 'Active projects' })
  return within(list)
    .getAllByRole('button', { name: /^Open project / })
    .map((b) => b.textContent ?? '')
}

describe('Overview', () => {
  it('shows one row per active project, waiting first', async () => {
    await setup()
    expect(rowNames()).toEqual(['alpha', 'bravo', 'foxtrot', 'charlie', 'delta'])
  })

  it('has the theme switch in the top bar', async () => {
    await setup()
    expect(screen.getByRole('switch', { name: 'Light theme' })).toBeTruthy()
  })

  it('leads the summary with what waits for the developer', async () => {
    await setup()
    expect(screen.getByText('1 session waiting for you')).toBeTruthy()
    expect(screen.getByText('2 running')).toBeTruthy()
    expect(screen.getByText('4 active projects')).toBeTruthy()
    expect(screen.getByText('1 project with errors')).toBeTruthy()
  })

  it('says so when nothing waits', async () => {
    const snapshot = testSnapshot()
    await setup({
      ...snapshot,
      sessions: snapshot.sessions.map((s) => (s.state === 'waiting' ? { ...s, state: 'idle' as const } : s))
    })
    expect(screen.getByText('Nothing is waiting for you')).toBeTruthy()
  })

  it('does not say that nothing waits when the sessions were not all read', async () => {
    await setup({
      ...testSnapshot(),
      sessions: [],
      sessionsRead: { readAt: 0, storeFound: true, warnings: ['unknown-record-shape'], cloud: { state: 'read', readAt: 0, partial: false } }
    })
    expect(screen.getByText('No session found waiting for you').title).toBe(
      '1 session record skipped, so a session may be missing.'
    )
    expect(screen.queryByText('Nothing is waiting for you')).toBeNull()
  })

  it('shows the sessions of a row as chips with their state', async () => {
    await setup()
    const alpha = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
    expect(within(alpha).getByText('Wire up the search page')).toBeTruthy()
    expect(within(alpha).getByRole('img', { name: 'Waiting for you' })).toBeTruthy()
    expect(within(alpha).getByRole('img', { name: 'Running' })).toBeTruthy()
  })

  it('shows on the chip of a session how many subagents it is running', async () => {
    await setup()
    const alpha = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
    const chip = within(alpha).getByText('Profile the index build').parentElement!
    expect(within(chip).getByLabelText('2 subagents running').textContent).toBe('↳ 2')
    expect(chip.title).toContain('(2 subagents running)')
    const bravo = screen.getByRole('button', { name: 'Open project bravo' }).closest('li')!
    expect(within(bravo).queryByLabelText(/subagents? running/)).toBeNull()
  })

  it('shows counts for worktrees, classes, stashes and open merge requests', async () => {
    await setup()
    const alpha = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
    expect(within(alpha).getByText('1 dirty')).toBeTruthy()
    expect(within(alpha).getByLabelText('1 Pending')).toBeTruthy()
    expect(within(alpha).getByLabelText('1 Needs a look')).toBeTruthy()
    expect(within(alpha).getByLabelText('1 Safe to clean')).toBeTruthy()
    expect(within(alpha).getByRole('button', { name: /Open merge request 12/ })).toBeTruthy()
  })

  it('opens a merge request through the API without opening the project', async () => {
    const opened: string[] = []
    const fake = await setup(testSnapshot(), (id) => opened.push(id))
    fireEvent.click(screen.getByRole('button', { name: /Open merge request 12/ }))
    expect(fake.api.openMergeRequest).toHaveBeenCalledWith(
      'https://gitlab.example.com/acme/project/-/merge_requests/12'
    )
    expect(opened).toEqual([])
  })

  it('opens the detail of a clicked row', async () => {
    const opened: string[] = []
    await setup(testSnapshot(), (id) => opened.push(id))
    fireEvent.click(screen.getByRole('button', { name: 'Open project bravo' }))
    expect(opened).toEqual([P.bravo])
  })

  it('collapses quiet projects under one line and expands them', async () => {
    await setup()
    const toggle = screen.getByRole('button', { name: /1 quiet project/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('echo')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('echo')).toBeTruthy()
  })

  it('lists sessions outside projects', async () => {
    await setup()
    const section = screen.getByRole('region', { name: 'Sessions outside projects' })
    expect(within(section).getByText('Scratch pad outside any repo')).toBeTruthy()
    expect(within(section).getByText('~/Documents/scratch')).toBeTruthy()
  })

  describe('digests', () => {
    it('names the Digests column after Stashes in the header', async () => {
      await setup()
      const header = screen.getByRole('region', { name: 'Active projects' })
      const labels = within(header).getAllByText(/^(Stashes|Digests|Open MRs)$/).map((el) => el.textContent)
      expect(labels).toEqual(['Stashes', 'Digests', 'Open MRs'])
    })

    it('shows the number of digests of an active row, and a dash when there is none', async () => {
      await setup()
      const alpha = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      const count = within(alpha).getByTitle('5 digests')
      expect(count.textContent).toBe('5')
      expect(count.className).not.toContain('opacity-50')
      const bravo = screen.getByRole('button', { name: 'Open project bravo' }).closest('li')!
      expect(within(bravo).getByTitle('1 digest').textContent).toBe('1')
      const charlie = screen.getByRole('button', { name: 'Open project charlie' }).closest('li')!
      expect(within(charlie).getByTitle('0 digests').textContent).toBe('–')
    })

    it('shows the number of digests of a quiet row, only when there is one', async () => {
      await setup()
      fireEvent.click(screen.getByRole('button', { name: /1 quiet project/ }))
      const echo = screen.getByRole('button', { name: /^echo/ })
      expect(within(echo).getByText('1 digest')).toBeTruthy()
    })

    it('does not mention digests in a quiet row without any', async () => {
      const snapshot = testSnapshot()
      await setup({ ...snapshot, digests: snapshot.digests.filter((d) => d.projectId !== P.echo) })
      fireEvent.click(screen.getByRole('button', { name: /1 quiet project/ }))
      expect(within(screen.getByRole('button', { name: /^echo/ })).queryByText(/digest/)).toBeNull()
    })

    it('does not make a project active or count it in the summary', async () => {
      await setup()
      // echo has a digest and stays quiet; the summary is the one of the snapshot without digests.
      expect(screen.getByText('4 active projects')).toBeTruthy()
      expect(screen.getByRole('button', { name: /1 quiet project/ })).toBeTruthy()
    })

    it('finds a project by the title of one of its digests', async () => {
      await setup()
      fireEvent.change(screen.getByRole('textbox', { name: 'Filter projects' }), {
        target: { value: 'config loader migration' }
      })
      expect(rowNames()).toEqual(['bravo'])
    })

    it('lists the digests outside projects with their controls', async () => {
      const fake = await setup()
      const section = screen.getByRole('region', { name: 'Digests outside projects' })
      expect(within(section).getAllByRole('listitem')).toHaveLength(2)
      const vendor = within(section).getByText('Vendor API quirks').closest('li')!
      expect(within(vendor).getByText('What the vendor API does that its documentation does not say.')).toBeTruthy()
      expect(within(vendor).getByText('~/dev/legacy-tool').className).toContain('font-mono')
      expect(within(vendor).getByText('10 d ago')).toBeTruthy()
      fireEvent.click(within(vendor).getByRole('button', { name: 'Open the artifact of Vendor API quirks' }))
      fireEvent.click(within(vendor).getByRole('button', { name: 'Open the digest Vendor API quirks in the editor' }))
      fireEvent.click(within(vendor).getByRole('button', { name: 'Show the digest Vendor API quirks in the Finder' }))
      const path = testSnapshot().digests.find((d) => d.title === 'Vendor API quirks')!.path
      expect(fake.api.openDigestArtifact).toHaveBeenCalledWith(path)
      expect(fake.api.openDigest.mock.calls).toEqual([
        [path, 'editor'],
        [path, 'finder']
      ])
    })

    it('says no project was recorded and offers no artifact button without an artifact', async () => {
      await setup()
      const row = screen.getByText('Untethered ideas').closest('li')!
      expect(within(row).getByText('No project recorded')).toBeTruthy()
      expect(within(row).queryByRole('button', { name: /artifact/ })).toBeNull()
    })

    it('filters the digests outside projects and keeps the section out when none matches', async () => {
      await setup()
      const filter = screen.getByRole('textbox', { name: 'Filter projects' })
      fireEvent.change(filter, { target: { value: 'vendor api' } })
      const section = screen.getByRole('region', { name: 'Digests outside projects' })
      expect(within(section).getAllByRole('listitem')).toHaveLength(1)
      fireEvent.change(filter, { target: { value: 'bravo' } })
      expect(screen.queryByRole('region', { name: 'Digests outside projects' })).toBeNull()
    })

    it('does not say that nothing matches while only a digest outside projects does', async () => {
      await setup()
      fireEvent.change(screen.getByRole('textbox', { name: 'Filter projects' }), { target: { value: 'untethered' } })
      expect(screen.queryByText(/No project matches/)).toBeNull()
      expect(screen.getByRole('region', { name: 'Digests outside projects' })).toBeTruthy()
    })
  })

  it('asks the API to refresh when the buttons are pressed', async () => {
    const fake = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(fake.api.refreshLocal).toHaveBeenCalledWith()
    fireEvent.click(screen.getByRole('button', { name: 'Fetch & merge requests' }))
    expect(fake.api.refreshNetwork).toHaveBeenCalledWith()
    expect(screen.getByRole('button', { name: 'Fetch & merge requests' }).title).toMatch(/Nothing else uses the network, except the automatic fetch/)
  })

  it('disables Refresh while the snapshot is being read and says so', async () => {
    await setup({ ...testSnapshot(), reading: true })
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Reading projects')).toBeTruthy()
  })

  it('filters the rows and offers to clear a filter without results', async () => {
    await setup()
    const filter = screen.getByRole('textbox', { name: 'Filter projects' })
    fireEvent.change(filter, { target: { value: 'bravo' } })
    expect(rowNames()).toEqual(['bravo'])
    fireEvent.change(filter, { target: { value: 'nothing-like-this' } })
    expect(screen.getByText('No project matches “nothing-like-this”')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }))
    expect(rowNames()).toHaveLength(5)
  })

  it('focuses the filter on "/"', async () => {
    await setup()
    fireEvent.keyDown(window, { key: '/' })
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Filter projects' }))
  })

  it('marks a project that is being read, fetched or failed to read', async () => {
    const snapshot = testSnapshot()
    const projects = snapshot.projects.map((p) => {
      if (p.id === P.alpha) return { ...p, local: { state: 'reading' as const, error: null } }
      if (p.id === P.bravo) return { ...p, network: { ...p.network, state: 'refreshing' as const } }
      if (p.id === P.charlie) return { ...p, local: { state: 'failed' as const, error: 'git exploded' } }
      return p
    })
    await setup({ ...snapshot, projects })
    expect(within(screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!).getByText('Reading')).toBeTruthy()
    expect(within(screen.getByRole('button', { name: 'Open project bravo' }).closest('li')!).getByText('Fetching')).toBeTruthy()
    expect(within(screen.getByRole('button', { name: 'Open project charlie' }).closest('li')!).getByText('Read failed')).toBeTruthy()
  })

  it('shows the age of the data and the notices', async () => {
    const snapshot = testSnapshot()
    await setup({
      ...snapshot,
      fromDisk: true,
      sessionsRead: { readAt: snapshot.generatedAt, storeFound: false, warnings: [], cloud: { state: 'read', readAt: 0, partial: false } }
    })
    expect(screen.getByText(/^Local state read /)).toBeTruthy()
    expect(screen.getByText('Merge requests read 5 h ago')).toBeTruthy()
    expect(screen.getByText('Showing the copy saved at the last run')).toBeTruthy()
    expect(screen.getByText('Claude session store not found')).toBeTruthy()
  })

  it('says how often the projects are fetched by themselves, and when next', async () => {
    const snapshot = testSnapshot()
    const fake = await setup(snapshot)
    expect(screen.queryByText(/^Automatic fetch/)).toBeNull()
    const push = (minutes: 15 | 240, nextAt: number, projects = snapshot.projects): void => {
      act(() => fake.push({ ...snapshot, projects, autoFetch: { minutes, nextAt } }))
    }
    push(240, Date.now() + 90 * 60_000 + 30_000)
    expect(screen.getByText('Automatic fetch every 4 hours, next in 1 h 30 min')).toBeTruthy()
    push(15, Date.now() - 60_000)
    expect(screen.getByText('Automatic fetch every 15 minutes, due now')).toBeTruthy()
    const fetching = snapshot.projects.map((p) => ({ ...p, network: { ...p.network, state: 'refreshing' as const } }))
    push(15, Date.now() - 60_000, fetching)
    expect(screen.getByText('Automatic fetch every 15 minutes')).toBeTruthy()
  })

  it('lists the cloud sessions outside projects with their repository, and opens them on claude.ai', async () => {
    const snapshot = testSnapshot()
    const cloud = makeSession({
      id: 'session_01x',
      source: 'cloud',
      title: 'Cloud work',
      cwd: null,
      repository: 'github.com/acme/other'
    })
    const fake = await setup({ ...snapshot, sessions: [...snapshot.sessions, cloud] })
    const section = screen.getByRole('region', { name: 'Sessions outside projects' })
    const row = within(section).getByText('Cloud work').closest('li')!
    expect(within(row).getByText('github.com/acme/other')).toBeTruthy()
    expect(within(row).getByRole('img', { name: 'Cloud session' })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Open on claude.ai: Cloud work' }))
    expect(fake.api.openSession).toHaveBeenCalledWith('session_01x')
  })

  it.each([
    ['unreadable', true, 'Cloud sessions not readable'],
    ['absent', true, 'Cloud sessions not known'],
    ['absent', false, null],
    ['read', true, null]
  ] as const)('says when the cloud sessions are %s (store found: %s)', async (state, storeFound, notice) => {
    await setup({
      ...testSnapshot(),
      sessionsRead: { readAt: 0, storeFound, warnings: [], cloud: { state, readAt: null, partial: false } }
    })
    expect(screen.queryByText(/^Cloud sessions/)?.textContent ?? null).toBe(notice)
  })

  it('shows the age of the list of cloud sessions', async () => {
    const snapshot = testSnapshot()
    const cloud = { state: 'read' as const, readAt: snapshot.generatedAt - 7 * 60_000, partial: true }
    await setup({ ...snapshot, sessionsRead: { ...snapshot.sessionsRead, cloud } })
    expect(screen.getByText(/^Cloud sessions as of .* ago$/)).toBeTruthy()
    expect(screen.getByText('Only the latest cloud sessions')).toBeTruthy()
  })

  it('says what a missing session store leaves out', async () => {
    await setup({ ...testSnapshot(), sessionsRead: { readAt: 0, storeFound: false, warnings: [], cloud: { state: 'read', readAt: 0, partial: false } } })
    expect(screen.getByText('Claude session store not found').getAttribute('title')).toContain(
      'only sessions with a running process are shown'
    )
  })

  it('counts the skipped session records and says why, one line per kind', async () => {
    const warnings = ['unknown-record-shape', 'unreadable-record', 'unknown-record-shape', 'new-code']
    await setup({ ...testSnapshot(), sessionsRead: { readAt: 0, storeFound: true, warnings, cloud: { state: 'read', readAt: 0, partial: false } } })
    const lines = screen.getByText('4 session records skipped').getAttribute('title')?.split('\n')
    expect(lines).toEqual([
      '2 records in a format the cockpit does not know, which can happen after an update of the Claude app or of Claude Code',
      '1 record could not be read',
      '1 record: new-code'
    ])
  })

  it('counts skipped records also when the store is missing', async () => {
    await setup({
      ...testSnapshot(),
      sessionsRead: { readAt: 0, storeFound: false, warnings: ['unreadable-record'], cloud: { state: 'read', readAt: 0, partial: false } }
    })
    expect(screen.getByText('Claude session store not found')).toBeTruthy()
    expect(screen.getByText('1 session record skipped')).toBeTruthy()
  })

  it('does not say that nothing is open when the sessions were not all read', async () => {
    const snapshot = testSnapshot()
    const projects = snapshot.projects.filter((p) => p.id === P.echo)
    await setup({
      ...snapshot,
      projects,
      sessions: [],
      sessionsRead: { readAt: 0, storeFound: false, warnings: [], cloud: { state: 'read', readAt: 0, partial: false } }
    })
    expect(screen.getByText(/no open session was found\. The Claude session store was not found/)).toBeTruthy()
    expect(screen.getByText('no open session found and nothing unmerged')).toBeTruthy()
    expect(screen.queryByText(/nothing is open/)).toBeNull()
  })

  it('says that nothing is open after a complete read', async () => {
    const snapshot = testSnapshot()
    await setup({ ...snapshot, projects: snapshot.projects.filter((p) => p.id === P.echo), sessions: [] })
    expect(screen.getByText('No active project: nothing is open, in flight or unmerged.')).toBeTruthy()
    expect(screen.getByText('nothing open and nothing unmerged')).toBeTruthy()
  })

  it('shows the first-read state when there is no project yet', async () => {
    await setup({ ...testSnapshot(), projects: [], sessions: [], reading: true })
    expect(screen.getByText('Reading your projects')).toBeTruthy()
  })

  it('says when no project was found', async () => {
    await setup({ ...testSnapshot(), projects: [], sessions: [], reading: false })
    expect(screen.getByText('No projects found')).toBeTruthy()
  })

  describe('without projects', () => {
    const folder = (path: string, found: boolean | null = true): PerimeterFolder => ({ path, found, projectCount: 0 })
    const without = (folders: PerimeterFolder[], reading = false): Snapshot => ({
      ...testSnapshot(),
      projects: [],
      sessions: [],
      digests: [],
      reading,
      perimeter: { folders, maxDepth: 3, fromSettings: true }
    })

    it('asks for a folder when none is scanned, even while reading', async () => {
      const onOpenSettings = vi.fn()
      const fake = await setup(without([], true), undefined, onOpenSettings)
      expect(screen.getByText('No folder to scan')).toBeTruthy()
      expect(screen.getByText('Choose the folders that hold your git repositories.')).toBeTruthy()
      expect(screen.queryByText(/^Scanning/)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Choose folders' }))
      expect(fake.api.addScanFolders).toHaveBeenCalledTimes(1)
      fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
      expect(onOpenSettings).toHaveBeenCalledTimes(1)
    })

    it('says why no folder could be chosen, until the next try', async () => {
      const fake = await setup(without([]))
      fake.api.addScanFolders.mockRejectedValueOnce(
        new Error("Error invoking remote method 'cockpit:add-scan-folders': SettingsRejectedError: Not valid JSON")
      )
      fireEvent.click(screen.getByRole('button', { name: 'Choose folders' }))
      expect((await screen.findByRole('alert')).textContent).toBe('Not valid JSON')
      fireEvent.click(screen.getByRole('button', { name: 'Choose folders' }))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('names every folder while they are read for the first time', async () => {
      await setup(without([folder('/Users/alex/dev', null), folder('/Users/alex/work', null)], true))
      expect(screen.getByText('Reading your projects').parentElement!.textContent).toContain(
        'Looking for git repositories under ~/dev, ~/work'
      )
    })

    it('names the folders without a repository and those that do not exist', async () => {
      const onOpenSettings = vi.fn()
      await setup(without([folder('/Users/alex/dev'), folder('/Volumes/disk', false)]), undefined, onOpenSettings)
      const message = screen.getByText('No projects found').parentElement!
      expect(message.textContent).toContain('There is no git repository under ~/dev, /Volumes/disk (down to 3 levels).')
      expect(message.textContent).toContain('Not found: /Volumes/disk')
      fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
      expect(onOpenSettings).toHaveBeenCalledTimes(1)
    })

    it('has no "Not found" line when every folder exists', async () => {
      await setup(without([folder('/Users/alex/dev')]))
      expect(screen.queryByText(/^Not found/)).toBeNull()
    })
  })

  describe('scanned folders in the top bar', () => {
    const scanning = (folders: PerimeterFolder[]): Snapshot => {
      const snapshot = testSnapshot()
      return { ...snapshot, perimeter: { ...snapshot.perimeter, folders } }
    }

    it('names the one scanned folder', async () => {
      await setup()
      const item = screen.getByText(/^Scanning/)
      expect(item.textContent).toBe('Scanning ~/dev')
      expect(item.title).toBe('/Users/alex/dev')
      expect(screen.queryByText(/scanned folders? not found/)).toBeNull()
    })

    it('counts several folders and warns about the missing ones', async () => {
      await setup(
        scanning([
          { path: '/Users/alex/dev', found: true, projectCount: 6 },
          { path: '/a', found: false, projectCount: 0 },
          { path: '/b', found: null, projectCount: 0 }
        ])
      )
      expect(screen.getByText('Scanning 3 folders').title).toBe('/Users/alex/dev\n/a\n/b')
      expect(screen.getByText('1 scanned folder not found').title).toBe('/a')
    })

    it('uses the plural for several missing folders', async () => {
      await setup(
        scanning([
          { path: '/a', found: false, projectCount: 0 },
          { path: '/b', found: false, projectCount: 0 }
        ])
      )
      expect(screen.getByText('2 scanned folders not found').title).toBe('/a\n/b')
    })
  })

  describe('class columns', () => {
    it('names the three class columns in the header', async () => {
      await setup()
      const header = screen.getByRole('region', { name: 'Active projects' })
      for (const label of ['Pending', 'Needs a look', 'Safe to clean']) {
        expect(within(header).getByText(label, { selector: '.sr-only' })).toBeTruthy()
      }
      expect(screen.queryByText('Classes', { selector: 'span' })).toBeNull()
    })

    it('shows a legend of the classes next to the age of the data', async () => {
      await setup()
      const legend = screen.getByLabelText('Classes')
      expect(within(legend).getByText('Pending')).toBeTruthy()
      expect(within(legend).getByText('Needs a look')).toBeTruthy()
      expect(within(legend).getByText('Safe to clean')).toBeTruthy()
      expect(within(legend).queryByText('Keep')).toBeNull()
    })
  })

  describe('projects with a problem', () => {
    const failing = (): Snapshot =>
      withProject(testSnapshot(), P.echo, (p) => ({
        ...p,
        network: { ...p.network, fetchError: 'fatal: could not read from remote\nsecond line' }
      }))

    it('lists a quiet project whose fetch failed among the active ones, with the message and a mark', async () => {
      await setup(failing())
      const row = screen.getByRole('button', { name: 'Open project echo' }).closest('li')!
      expect(within(row).getByText('Fetch failed')).toBeTruthy()
      const line = within(row).getByText('Fetch failed: fatal: could not read from remote')
      expect(line.className).toContain('text-danger')
      expect(line.getAttribute('title')).toContain('second line')
      expect(screen.queryByRole('button', { name: /quiet project/ })).toBeNull()
    })

    it('counts the projects with errors in the summary', async () => {
      await setup(failing())
      expect(screen.getByText('2 projects with errors')).toBeTruthy()
    })

    it('says nothing about errors when there are none', async () => {
      const snapshot = testSnapshot()
      await setup(withProject(snapshot, P.delta, (p) => ({ ...p, local: { state: 'idle', error: null } })))
      expect(screen.queryByText(/with errors/)).toBeNull()
    })

    it('marks a merge request read that failed', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({
          ...p,
          network: { ...p.network, mergeRequestsError: 'glab: 401' }
        }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByText('Merge requests not read').getAttribute('title')).toBe('glab: 401')
    })

    it('marks an issue read that failed', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({ ...p, network: { ...p.network, issuesError: 'gh: 401' } }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByText('Issues not read').getAttribute('title')).toBe('gh: 401')
    })

    it('shows at most two problem lines and counts the rest', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({
          ...p,
          local: { state: 'failed', error: 'read broke' },
          network: { ...p.network, fetchError: 'fetch broke', mergeRequestsError: 'mr broke' }
        }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByText('Read failed: read broke')).toBeTruthy()
      expect(within(row).getByText('Fetch failed: fetch broke')).toBeTruthy()
      expect(within(row).queryByText(/mr broke/)).toBeNull()
      expect(within(row).getByText('+1')).toBeTruthy()
    })

    it('dims the counts of a failed read and says where they come from', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({ ...p, local: { state: 'failed', error: 'read broke' } }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      const stashes = within(row).getByTitle(/stashes/)
      expect(stashes.className).toContain('opacity-50')
      expect(stashes.title).toMatch(/last read failed: the numbers come from the last successful read/)
      expect(within(row).getByLabelText('1 Pending').title).toMatch(/last read failed/)
    })

    it('says the numbers may be incomplete when the failed read gave them', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({
          ...p,
          local: { state: 'failed', error: 'read broke' },
          notes: [{ code: 'read-failed', detail: 'read broke' }]
        }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByTitle(/stashes/).title).toMatch(/last read failed: the numbers may be incomplete$/)
    })

    it('keeps the dimming while the project is read again with the earlier error', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({ ...p, local: { state: 'reading', error: 'read broke' } }))
      )
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByTitle(/stashes/).className).toContain('opacity-50')
    })

    it('keeps the merge request links at full strength after a failed read, and dims only the dash', async () => {
      await setup(
        withProject(testSnapshot(), P.alpha, (p) => ({ ...p, local: { state: 'failed', error: 'read broke' } }))
      )
      const alpha = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      const link = within(alpha).getByRole('button', { name: /Open merge request 12/ })
      expect(link.parentElement!.className).not.toContain('opacity-50')

      const delta = screen.getByRole('button', { name: 'Open project delta' }).closest('li')!
      const dash = within(delta).getByTitle(/Open merge requests/)
      expect(dash.className).not.toContain('opacity-50')
      expect(dash.title).toMatch(/last read failed/)
    })

    it('leaves the counts of a healthy project at full strength', async () => {
      await setup()
      const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
      expect(within(row).getByTitle(/stashes/).className).not.toContain('opacity-50')
    })
  })

  it('moves the focus once: a new snapshot does not take it back', async () => {
    const fake = createFakeApi(testSnapshot())
    renderWithApi(<FocusHarness id={P.bravo} />, fake)
    await screen.findByRole('heading', { name: 'Agent Cockpit' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open project bravo' }))

    const filter = screen.getByRole('textbox', { name: 'Filter projects' })
    filter.focus()
    act(() => fake.push({ ...testSnapshot(), generatedAt: Date.now() + 1 }))
    expect(document.activeElement).toBe(filter)
  })

  it('puts the keyboard focus on the project it is asked to, or on the page', async () => {
    const snapshot = testSnapshot()
    const fake = createFakeApi(snapshot)
    const { unmount } = renderWithApi(<FocusHarness id={P.bravo} />, fake)
    await screen.findByRole('heading', { name: 'Agent Cockpit' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open project bravo' }))
    unmount()

    renderWithApi(<FocusHarness id="/nowhere" />, createFakeApi(snapshot))
    await screen.findByRole('heading', { name: 'Agent Cockpit' })
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })
})

describe('Overview issues', () => {
  const issues = (count: number, partial = false): Project['issues'] => ({
    readAt: 0,
    partial,
    issues: Array.from({ length: count }, (_, i) => ({
      number: i + 1,
      title: `Issue ${i + 1}`,
      labels: [],
      assignees: [],
      author: null,
      createdAt: null,
      updatedAt: null,
      webUrl: `https://github.com/alex/alpha/issues/${i + 1}`
    }))
  })
  const rowOf = (name: string): HTMLElement => screen.getByRole('button', { name: `Open project ${name}` }).closest('li')!

  it('counts the open issues of an active project, and says when they were not read', async () => {
    await setup(withProject(testSnapshot(), P.alpha, (p) => ({ ...p, issues: issues(3) })))
    expect(within(rowOf('alpha')).getByTitle('3 open issues').textContent).toBe('3')
    expect(within(rowOf('bravo')).getByTitle('Open issues not read').textContent).toBe('–')
  })

  it('marks a count that leaves out issues that were not read', async () => {
    await setup(withProject(testSnapshot(), P.alpha, (p) => ({ ...p, issues: issues(2, true) })))
    expect(within(rowOf('alpha')).getByTitle('2 open issues, and some that were not read').textContent).toBe('2+')
  })

  it('leaves a project with open issues and nothing else among the quiet ones, with their number', async () => {
    await setup(withProject(testSnapshot(), P.echo, (p) => ({ ...p, issues: issues(4) })))
    expect(rowNames()).not.toContain('echo')
    fireEvent.click(screen.getByRole('button', { name: /quiet project/ }))
    const row = screen.getByText('echo').closest('li')!
    expect(within(row).getByText('4 open issues')).toBeTruthy()
  })

  it('does not warn that gh is missing when no project is on GitHub', async () => {
    const snapshot = { ...testSnapshot(), tools: { git: '/usr/bin/git', glab: '/usr/bin/glab', gh: null } }
    await setup(snapshot)
    expect(screen.queryByText('gh not found: issues unavailable')).toBeNull()
  })

  it('warns that gh is missing when a project is on GitHub', async () => {
    const snapshot = { ...testSnapshot(), tools: { git: '/usr/bin/git', glab: '/usr/bin/glab', gh: null } }
    await setup(withProject(snapshot, P.echo, (p) => ({ ...p, origin: 'git@github.com:alex/echo.git' })))
    expect(screen.getByText('gh not found: issues unavailable')).toBeTruthy()
  })
})

describe('snoozed sessions', () => {
  const snoozed = (ids: string[]): Snapshot => {
    const base = testSnapshot()
    return makeSnapshot({
      ...base,
      sessions: base.sessions.map((s) => (ids.includes(s.id) ? { ...s, snooze: { at: Date.now(), until: null } } : s))
    })
  }

  it('leaves the waiting count and the chips of its row, and is counted apart', async () => {
    await setup(snoozed(['local_a1']))
    expect(screen.getByText('Nothing is waiting for you')).toBeTruthy()
    expect(screen.queryByText('Wire up the search page')).toBeNull()
    const row = screen.getByRole('button', { name: 'Open project alpha' }).closest('li')!
    const count = within(row).getByText('1 snoozed')
    expect(count.title).toBe('Wire up the search page: Until you bring it back')
    // In the row and in the summary line.
    expect(screen.getAllByText('1 snoozed')).toHaveLength(2)
  })

  it('leaves its project among the quiet ones, which say so', async () => {
    await setup(snoozed(['local_f1']))
    expect(rowNames()).not.toContain('foxtrot')
    const quiet = screen.getByRole('region', { name: 'Quiet projects' })
    expect(within(quiet).getByText('nothing open and nothing unmerged, apart from 1 snoozed session')).toBeTruthy()
    fireEvent.click(within(quiet).getByRole('button', { name: /quiet projects/ }))
    expect(within(within(quiet).getByText('foxtrot').closest('li')!).getByText('1 snoozed')).toBeTruthy()
  })

  it('is in a closed group of the sessions outside projects, with "Unsnooze"', async () => {
    const fake = await setup(snoozed(['local_x1']))
    const outside = screen.getByRole('region', { name: 'Sessions outside projects' })
    expect(within(outside).queryByText('Scratch pad outside any repo')).toBeNull()
    fireEvent.click(within(outside).getByRole('button', { name: '1 snoozed' }))
    expect(within(outside).getByText('Until you bring it back')).toBeTruthy()
    fireEvent.click(within(outside).getByRole('button', { name: 'Unsnooze: Scratch pad outside any repo' }))
    expect(fake.api.unsnoozeSession).toHaveBeenCalledWith('local_x1')
  })

  it('is found by the filter, which opens the group', async () => {
    await setup(snoozed(['local_x1']))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'scratch pad' } })
    expect(screen.getByText('Scratch pad outside any repo')).toBeTruthy()
  })

  it('snoozes a session outside projects from its row', async () => {
    const fake = await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Snooze: Scratch pad outside any repo' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^For a week/ }))
    expect(fake.api.snoozeSession).toHaveBeenCalledWith('local_x1', 'week')
  })
})
