import { describe, expect, it } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import type { Digest } from '@shared/model'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { DigestsSection } from './DigestsSection'

const snapshot = testSnapshot()
const alphaDigests = snapshot.digests.filter((d) => d.projectId === P.alpha)

function setup(digests: Digest[] = alphaDigests): FakeApi {
  const fake = createFakeApi(snapshot)
  renderWithApi(<DigestsSection digests={digests} sessions={snapshot.sessions} />, fake)
  return fake
}

function rowOf(title: string): HTMLElement {
  return screen.getByText(title).closest('tr')!
}

function cells(title: string): HTMLElement[] {
  return within(rowOf(title)).getAllByRole('cell')
}

describe('DigestsSection', () => {
  it('says so when the project has no digest', () => {
    setup([])
    expect(screen.getByRole('region', { name: /Digests/ })).toBeTruthy()
    expect(screen.getByText('No digest about this project.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('counts the digests and lists them in the order they arrive', () => {
    setup()
    const region = screen.getByRole('region', { name: /Digests/ })
    expect(within(region).getByText('5')).toBeTruthy()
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
  })

  it('names the columns', () => {
    setup()
    for (const name of ['Digest', 'Branch', 'Updated', 'Age', 'Sessions']) {
      expect(screen.getByRole('columnheader', { name })).toBeTruthy()
    }
    expect(screen.getByText('Actions', { selector: '.sr-only' })).toBeTruthy()
  })

  it('shows the summary under the title only when there is one', () => {
    setup()
    expect(within(cells('Search ranking decisions')[0]!).getByText('Why the ranking stays lexical for now.').className).toContain('text-muted')
    expect(cells('Index build profile')[0]!.children).toHaveLength(1)
  })

  it('shows the branch in mono, or a dash', () => {
    setup()
    expect(within(cells('Search ranking decisions')[1]!).getByText('feat/search').className).toContain('font-mono')
    expect(within(cells('Release checklist')[1]!).getByText('–').className).toContain('text-faint')
  })

  it('shows when the digest was updated, with the date in the tooltip', () => {
    setup()
    const updated = cells('Search ranking decisions')[2]!
    expect(updated.textContent).toBe('2 h ago')
    expect(updated.getAttribute('title')).toMatch(/\d/)
  })

  describe('age', () => {
    it('explains a dash when no commit is recorded', () => {
      setup()
      const dash = within(cells('Release checklist')[3]!).getByText('–')
      expect(dash.getAttribute('title')).toBe('No commit recorded in the digest')
    })

    it('explains a dash when the commit is not in the project', () => {
      setup()
      const dash = within(cells('Legacy importer')[3]!).getByText('–')
      expect(dash.getAttribute('title')).toBe('The commit of the digest was not found in the project')
    })

    it('says a digest is up to date, with the commit and the ref in the tooltip', () => {
      setup()
      const age = within(cells('Search ranking decisions')[3]!).getByText('Up to date')
      expect(age.getAttribute('title')).toBe('Written against a1b2c3d, counted on feat/search')
    })

    it('counts the commits since, on the digest branch', () => {
      setup()
      const cell = cells('Index build profile')[3]!
      expect(within(cell).getByText('12 commits since').className).toContain('text-fg')
      const ref = within(cell).getByText('on main')
      expect(ref.className).toContain('font-mono')
      expect(ref.className).toContain('text-muted')
    })

    it('counts on the default branch when the digest branch is gone, and says one commit in the singular', () => {
      setup()
      const cell = cells('Cache spike dead ends')[3]!
      expect(within(cell).getByText('1 commit since')).toBeTruthy()
      expect(within(cell).getByText('on origin/main')).toBeTruthy()
      expect(cell.firstElementChild!.getAttribute('title')).toBe('Written against c3d4e5f, counted on origin/main')
    })
  })

  describe('sessions', () => {
    it('shows a dash when the digest comes from no session', () => {
      setup()
      expect(within(cells('Release checklist')[4]!).getByText('–')).toBeTruthy()
      expect(within(cells('Release checklist')[4]!).queryByRole('button')).toBeNull()
    })

    it('counts the sessions and links only the ones that are open', () => {
      const fake = setup()
      const cell = cells('Search ranking decisions')[4]!
      expect(within(cell).getByText('2 sessions')).toBeTruthy()
      const buttons = within(cell).getAllByRole('button')
      expect(buttons).toHaveLength(1)
      fireEvent.click(within(cell).getByRole('button', { name: 'Open in Claude: Wire up the search page' }))
      expect(fake.api.openSession).toHaveBeenCalledWith('local_a1')
    })

    it('counts one session in the singular', () => {
      setup()
      expect(within(cells('Index build profile')[4]!).getByText('1 session')).toBeTruthy()
    })
  })

  describe('actions', () => {
    it('opens the artifact of a digest that has one', () => {
      const fake = setup()
      const row = rowOf('Search ranking decisions')
      const button = within(row).getByRole('button', { name: 'Open the artifact of Search ranking decisions' })
      expect(button.getAttribute('title')).toBe('Open the artifact of this digest in the browser')
      fireEvent.click(button)
      expect(fake.api.openDigestArtifact).toHaveBeenCalledWith(alphaDigests[0]!.path)
    })

    it('has no artifact button when the digest has no artifact', () => {
      setup()
      expect(within(rowOf('Index build profile')).queryByRole('button', { name: /artifact/ })).toBeNull()
    })

    it('opens the Markdown file in the editor and shows it in the Finder', () => {
      const fake = setup()
      const row = rowOf('Index build profile')
      fireEvent.click(within(row).getByRole('button', { name: 'Open the digest Index build profile in the editor' }))
      fireEvent.click(within(row).getByRole('button', { name: 'Show the digest Index build profile in the Finder' }))
      const path = alphaDigests[1]!.path
      expect(fake.api.openDigest.mock.calls).toEqual([
        [path, 'editor'],
        [path, 'finder']
      ])
    })
  })
})
