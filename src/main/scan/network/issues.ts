import type { Issue, IssueData, Millis } from '@shared/model'
import type { Gh } from './gh'
import { parseOrigin } from './origin'

const GITHUB_HOST = 'github.com'
const REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const PAGE_SIZE = 100
const DEFAULT_PAGES = 10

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

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function millis(value: unknown): Millis | null {
  if (typeof value !== 'string') return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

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

function failure(code: string, message: string): string {
  return message ? `${code}: ${message}` : code
}

/** One call, parsed; `problem` says why there is no value. */
async function getJson(gh: Gh, endpoint: string): Promise<{ value: unknown; problem: null } | { problem: string }> {
  const result = await gh.api(GITHUB_HOST, endpoint)
  if (!result.ok) return { problem: failure(result.code, result.message) }
  try {
    return { value: JSON.parse(result.stdout) as unknown, problem: null }
  } catch {
    return { problem: failure('gh-bad-output', 'unparseable gh output') }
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
  const origin = parseOrigin(originUrl)
  if (origin === null || origin.host !== GITHUB_HOST || !REPOSITORY.test(origin.projectPath)) {
    return { kind: 'skipped', reason: 'not-github' }
  }
  const repository = `repos/${origin.projectPath}`

  const repo = await getJson(gh, repository)
  if (repo.problem !== null) return { kind: 'failed', error: repo.problem }
  const facts = record(repo.value)
  if (facts === null) return { kind: 'failed', error: failure('gh-bad-output', 'unexpected gh output') }
  if (record(facts.permissions)?.push !== true) return { kind: 'skipped', reason: 'no-push' }
  if (facts.has_issues === false) return { kind: 'skipped', reason: 'issues-off' }

  const pages = Math.max(1, Math.floor(options.pages ?? DEFAULT_PAGES))
  const issues: Issue[] = []
  let problem: string | null = null
  let pagesRead = 0
  let more = false

  for (let page = 1; page <= pages; page++) {
    const listing = await getJson(
      gh,
      `${repository}/issues?state=open&per_page=${PAGE_SIZE}&sort=updated&direction=desc&page=${page}`
    )
    if (listing.problem !== null) {
      problem = listing.problem
      break
    }
    if (!Array.isArray(listing.value)) {
      problem = failure('gh-bad-output', 'unexpected gh output')
      break
    }
    const chunk: unknown[] = listing.value
    pagesRead++
    for (const raw of chunk) {
      const mapped = mapIssue(raw)
      if (mapped !== null) issues.push(mapped)
    }
    // The listing mixes pull requests with issues, so a page is full by what GitHub sent.
    more = chunk.length === PAGE_SIZE
    if (!more) break
  }

  if (problem !== null && pagesRead === 0) return { kind: 'failed', error: problem }
  return { kind: 'read', data: { readAt: now, partial: problem !== null || more, issues }, error: problem }
}
