import { describe, expect, it } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import type { Issue, IssueData, Project } from '@shared/model'
import { testSnapshot, P } from '../../test/fixtures'
import { createFakeApi, type FakeApi } from '../../test/fakeApi'
import { renderWithApi } from '../../test/render'
import { ProjectDetail } from './ProjectDetail'

const HOUR = 3_600_000

const issue = (number: number, extra: Partial<Issue> = {}): Issue => ({
  number,
  title: `Issue ${number}`,
  labels: [],
  assignees: [],
  author: 'alex',
  createdAt: null,
  updatedAt: null,
  webUrl: `https://github.com/alex/alpha/issues/${number}`,
  ...extra
})

const data = (issues: Issue[], extra: Partial<IssueData> = {}): IssueData => ({
  readAt: Date.now() - 3 * HOUR,
  partial: false,
  issues,
  ...extra
})

function setup(change: (project: Project) => Project): FakeApi {
  const snapshot = testSnapshot()
  const fake = createFakeApi({
    ...snapshot,
    projects: snapshot.projects.map((p) => (p.id === P.alpha ? change(p) : p))
  })
  renderWithApi(<ProjectDetail projectId={P.alpha} onBack={() => undefined} />, fake)
  return fake
}

describe('IssuesSection', () => {
  it('is absent for a project whose issues were not read', async () => {
    setup((p) => p)
    await screen.findByRole('region', { name: 'Branches' })
    expect(screen.queryByRole('region', { name: 'Open issues' })).toBeNull()
  })

  it('lists the open issues with their labels, assignees and age, and when they were read', async () => {
    setup((p) => ({
      ...p,
      issues: data([
        issue(18, { title: 'Search misses accents', labels: ['bug', 'search'], assignees: ['alex', 'sam'], updatedAt: Date.now() - 2 * HOUR }),
        issue(7)
      ])
    }))
    const region = await screen.findByRole('region', { name: 'Open issues' })
    expect(within(region).getByText('Read 3 h ago')).toBeTruthy()
    const rows = within(region).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['#18', 'Search misses accents', 'bug, search', 'alex, sam', '2 h ago'],
      ['#7', 'Issue 7', '–', '–', '–']
    ])
    expect(within(region).getByRole('heading', { name: 'Open issues' }).parentElement?.textContent).toContain('2')
  })

  it('opens an issue in the browser by its URL', async () => {
    const fake = setup((p) => ({ ...p, issues: data([issue(18)]) }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open issue 18: Issue 18' }))
    expect(fake.api.openIssue).toHaveBeenCalledWith('https://github.com/alex/alpha/issues/18')
  })

  it('says when there is no open issue', async () => {
    setup((p) => ({ ...p, issues: data([]) }))
    const region = await screen.findByRole('region', { name: 'Open issues' })
    expect(within(region).getByText('No open issue.')).toBeTruthy()
    expect(within(region).queryByRole('table')).toBeNull()
  })

  it('says when only part of the issues were read', async () => {
    setup((p) => ({ ...p, issues: data([issue(1)], { partial: true }) }))
    const region = await screen.findByRole('region', { name: 'Open issues' })
    expect(within(region).getByText('Read 3 h ago (partly)')).toBeTruthy()
  })

  it('lists a failed issue read among the errors of the project, and keeps the issues read before', async () => {
    setup((p) => ({
      ...p,
      issues: data([issue(1)]),
      network: { ...p.network, issuesError: 'gh-failed: gh: Bad credentials (HTTP 401)' }
    }))
    const problems = await screen.findByRole('list', { name: 'Notes and errors' })
    expect(within(problems).getByText('Issues could not be read')).toBeTruthy()
    expect(within(problems).getByText('gh-failed: gh: Bad credentials (HTTP 401)')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open issue 1: Issue 1' })).toBeTruthy()
  })
})
