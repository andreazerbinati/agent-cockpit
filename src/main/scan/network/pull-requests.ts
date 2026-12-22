import type { Millis, MergeRequest } from '@shared/model'
import type { Gh } from './gh'
import { mergeRequestRead, type MergeRequestRead } from './merge-requests'
import { GITHUB_HOST, githubRepository, millis, readListing, record, str } from './read'

/**
 * Maps one raw GitHub pull request to the merge request model; null when a required field is missing
 * and when its source branch is not a branch of this repository: one from a fork, or from a fork
 * that was deleted, has a branch name of another repository.
 */
export function mapPullRequest(raw: unknown): MergeRequest | null {
  const pull = record(raw)
  const head = record(pull?.head)
  const base = record(pull?.base)
  const headRepository = str(record(head?.repo)?.full_name)
  const baseRepository = str(record(base?.repo)?.full_name)
  const sourceBranch = str(head?.ref)
  const targetBranch = str(base?.ref)
  const webUrl = str(pull?.html_url)
  if (
    pull === null ||
    typeof pull.number !== 'number' ||
    (pull.state !== 'open' && pull.state !== 'closed') ||
    sourceBranch === null ||
    targetBranch === null ||
    headRepository === null ||
    headRepository.toLowerCase() !== baseRepository?.toLowerCase() ||
    webUrl === null ||
    !webUrl.startsWith('https://')
  ) {
    return null
  }
  const mergedAt = millis(pull.merged_at)
  const merged = pull.state === 'closed' && mergedAt !== null
  return {
    iid: pull.number,
    state: pull.state === 'open' ? 'opened' : merged ? 'merged' : 'closed',
    title: str(pull.title) ?? '',
    sourceBranch,
    targetBranch,
    sha: str(head?.sha),
    // Until the merge, `merge_commit_sha` is a test merge commit that is on no branch.
    squashCommitSha: merged ? str(pull.merge_commit_sha) : null,
    draft: pull.draft === true,
    // The listing says nothing about whether the pull request can be merged.
    hasConflicts: false,
    mergeStatus: null,
    mergedAt,
    updatedAt: millis(pull.updated_at),
    webUrl
  }
}

/** The pull requests of the github.com repository behind `originUrl`, newest update first. */
export async function readPullRequests(
  gh: Gh,
  originUrl: string,
  now: Millis,
  options: { pages?: number } = {}
): Promise<MergeRequestRead> {
  const repository = githubRepository(originUrl)
  if (repository === null) return { data: null, error: null }

  const listing = await readListing(
    'gh',
    (page, perPage) =>
      gh.api(
        GITHUB_HOST,
        `repos/${repository}/pulls?state=all&per_page=${perPage}&sort=updated&direction=desc&page=${page}`
      ),
    mapPullRequest,
    options.pages
  )
  return mergeRequestRead(listing, now)
}
