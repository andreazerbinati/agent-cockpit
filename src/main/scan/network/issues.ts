import type { Issue, IssueData, Millis } from '@shared/model'
import type { Gh } from './gh'
import { failure, getJson, GITHUB_HOST, githubRepository, millis, readListing, record, str } from './read'

/**
 * What a read of the open issues of one project gave.
 * `skipped`: the project has no issues for the cockpit to show: its origin is not a github.com
 * repository, the signed-in user cannot push to it, or its issues are turned off.
 * `failed`: nothing could be read.
 */
export type IssuesRead =
  | { kind: 'read'; data: IssueData; error: string | null }
  | { kind: 'skipped'; reason: 'not-github' | 'no-push' | 'issues-off' }
  | { kind: 'failed'; error: string }

function texts(value: unknown, pick: (item: unknown) => string | null): string[] {
  if (!Array.isArray(value)) return []
  return value.map(pick).filter((text): text is string => text !== null)
}

/** Maps one raw GitHub issue; null for a pull request and when a required field is missing. */
export function mapIssue(raw: unknown): Issue | null {
  const issue = record(raw)
  if (issue === null || 'pull_request' in issue) return null
  const title = str(issue.title)
  const webUrl = str(issue.html_url)
  if (typeof issue.number !== 'number' || title === null || webUrl === null || !webUrl.startsWith('https://')) {
    return null
  }
  return {
    number: issue.number,
    title,
    labels: texts(issue.labels, (label) => str(label) ?? str(record(label)?.name)),
    assignees: texts(issue.assignees, (assignee) => str(record(assignee)?.login)),
    author: str(record(issue.user)?.login),
    createdAt: millis(issue.created_at),
    updatedAt: millis(issue.updated_at),
    webUrl
  }
}

/**
 * The open issues of the github.com repository behind `originUrl`, newest update first. Asks for
 * the repository first, and reads its issues only when the user gh is signed in as can push to it.
 */
export async function readIssues(
  gh: Gh,
  originUrl: string,
  now: Millis,
  options: { pages?: number } = {}
): Promise<IssuesRead> {
  const path = githubRepository(originUrl)
  if (path === null) return { kind: 'skipped', reason: 'not-github' }
  const repository = `repos/${path}`

  const repo = await getJson(gh.api(GITHUB_HOST, repository), 'gh')
  if (repo.problem !== null) return { kind: 'failed', error: repo.problem }
  const facts = record(repo.value)
  if (facts === null) return { kind: 'failed', error: failure('gh-bad-output', 'unexpected gh output') }
  if (record(facts.permissions)?.push !== true) return { kind: 'skipped', reason: 'no-push' }
  if (facts.has_issues === false) return { kind: 'skipped', reason: 'issues-off' }

  // The listing mixes pull requests with issues: `mapIssue` leaves them out.
  const { items, problem, pagesRead, more } = await readListing(
    'gh',
    (page, perPage) =>
      gh.api(
        GITHUB_HOST,
        `${repository}/issues?state=open&per_page=${perPage}&sort=updated&direction=desc&page=${page}`
      ),
    mapIssue,
    options.pages
  )

  if (problem !== null && pagesRead === 0) return { kind: 'failed', error: problem }
  return { kind: 'read', data: { readAt: now, partial: problem !== null || more, issues: items }, error: problem }
}
