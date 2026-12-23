import type { Millis, MergeRequest, MergeRequestData, MergeRequestState } from '@shared/model'
import { forgeOf, parseOrigin } from '@shared/forge'
import type { Glab } from './glab'
import { millis, readListing, str, type Listing } from './read'

const STATES: readonly string[] = ['opened', 'merged', 'closed', 'locked']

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

/** What a read of the merge requests of one project, or of its pull requests, gave. */
export interface MergeRequestRead {
  /** Null when nothing could be read, and when the project is not on the forge that was asked. */
  data: MergeRequestData | null
  error: string | null
}

export function mergeRequestRead(listing: Listing<MergeRequest>, now: Millis): MergeRequestRead {
  const { items, problem, pagesRead } = listing
  if (problem !== null && pagesRead === 0) return { data: null, error: problem }
  return { data: { readAt: now, partial: problem !== null, mergeRequests: items }, error: problem }
}

export async function readMergeRequests(
  glab: Glab,
  originUrl: string,
  now: Millis,
  options: { pages?: number } = {},
): Promise<MergeRequestRead> {
  const origin = parseOrigin(originUrl)
  if (origin === null || forgeOf(originUrl) !== 'gitlab') return { data: null, error: null }

  const encoded = encodeURIComponent(origin.projectPath)
  const listing = await readListing(
    'glab',
    (page, perPage) =>
      glab.api(
        origin.host,
        `projects/${encoded}/merge_requests?state=all&per_page=${perPage}&order_by=updated_at&page=${page}`,
      ),
    mapMergeRequest,
    options.pages,
  )
  return mergeRequestRead(listing, now)
}
