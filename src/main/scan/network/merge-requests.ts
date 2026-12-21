import type { Millis, MergeRequest, MergeRequestData, MergeRequestState } from '@shared/model'
import type { Glab } from './glab'
import { parseOrigin } from './origin'

const STATES: readonly string[] = ['opened', 'merged', 'closed', 'locked']
const PAGE_SIZE = 100
const DEFAULT_PAGES = 10

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function millis(value: unknown): Millis | null {
  if (typeof value !== 'string') return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/** Maps one raw GitLab merge request; null when a required field is missing. */
export function mapMergeRequest(raw: unknown): MergeRequest | null {
  if (typeof raw !== 'object' || raw === null) return null
  const m = raw as Record<string, unknown>
  const state = str(m.state)
  const sourceBranch = str(m.source_branch)
  const targetBranch = str(m.target_branch)
  const webUrl = str(m.web_url)
  if (
    typeof m.iid !== 'number' ||
    state === null ||
    !STATES.includes(state) ||
    sourceBranch === null ||
    targetBranch === null ||
    webUrl === null
  ) {
    return null
  }
  return {
    iid: m.iid,
    state: state as MergeRequestState,
    title: str(m.title) ?? '',
    sourceBranch,
    targetBranch,
    sha: str(m.sha),
    squashCommitSha: str(m.squash_commit_sha),
    draft: m.draft === true,
    hasConflicts: m.has_conflicts === true,
    mergeStatus: str(m.detailed_merge_status),
    mergedAt: millis(m.merged_at),
    updatedAt: millis(m.updated_at),
    webUrl,
  }
}

function failure(code: string, message: string): string {
  return message ? `${code}: ${message}` : code
}

export async function readMergeRequests(
  glab: Glab,
  originUrl: string,
  now: Millis,
  options: { pages?: number } = {},
): Promise<{ data: MergeRequestData | null; error: string | null }> {
  const origin = parseOrigin(originUrl)
  if (origin === null || !origin.host.includes('gitlab')) return { data: null, error: null }

  const pages = Math.max(1, Math.floor(options.pages ?? DEFAULT_PAGES))
  const encoded = encodeURIComponent(origin.projectPath)
  const mergeRequests: MergeRequest[] = []
  let problem: string | null = null
  let pagesRead = 0

  for (let page = 1; page <= pages; page++) {
    const endpoint =
      `projects/${encoded}/merge_requests?state=all&per_page=${PAGE_SIZE}` +
      `&order_by=updated_at&page=${page}`
    const result = await glab.api(origin.host, endpoint)
    if (!result.ok) {
      problem = failure(result.code, result.message)
      break
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(result.stdout)
    } catch {
      problem = failure('glab-bad-output', 'unparseable glab output')
      break
    }
    if (!Array.isArray(chunk)) {
      problem = failure('glab-bad-output', 'unexpected glab output')
      break
    }
    pagesRead++
    for (const raw of chunk) {
      const mapped = mapMergeRequest(raw)
      if (mapped !== null) mergeRequests.push(mapped)
    }
    if (chunk.length < PAGE_SIZE) break
  }

  if (problem !== null && pagesRead === 0) {
    return { data: null, error: problem }
  }
  return {
    data: { readAt: now, partial: problem !== null, mergeRequests },
    error: problem,
  }
}
