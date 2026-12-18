import type { Snapshot } from '@shared/model'
import {
  makeBranch,
  makeBranchMergeRequest,
  makeProject,
  makeSession,
  makeSnapshot,
  makeStash,
  makeTree,
  makeWorktree,
  ROOT,
  verdict
} from '../mock/factories'

const HOME_GONE = '/Users/alex/.claude/worktrees/alpha'
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export const P = {
  alpha: `${ROOT}/alpha`,
  bravo: `${ROOT}/bravo`,
  charlie: `${ROOT}/charlie`,
  delta: `${ROOT}/delta`,
  echo: `${ROOT}/echo`,
  foxtrot: `${ROOT}/foxtrot`
}

/**
 * alpha: a waiting and a running session, a dirty extra worktree, branches of every class, two MRs.
 * bravo: one running session. foxtrot: one idle session, recent. charlie: only an unmerged branch.
 * delta, echo: quiet. One session outside any project.
 */
export function testSnapshot(now = Date.now()): Snapshot {
  const ago = (ms: number): number => now - ms
  const wtPath = `${P.alpha}/.worktrees/search`

  const alpha = makeProject({
    name: 'alpha',
    path: P.alpha,
    longLivedBranches: ['origin/main', 'origin/develop'],
    mainCheckout: { path: P.alpha, branch: 'main', sha: 'a'.repeat(40), tree: makeTree({ activityAt: ago(HOUR) }) },
    worktrees: [
      makeWorktree({
        path: wtPath,
        branch: 'feat/search',
        origin: 'claude-app',
        tree: makeTree({ modified: 2, untracked: 1, ops: ['rebase'], activityAt: ago(5 * MIN) }),
        verdict: verdict('keep', 'claude-app-managed'),
        unmerged: true
      }),
      makeWorktree({
        path: `${HOME_GONE}/gone`,
        branch: 'old/gone',
        missing: true,
        verdict: verdict('review', 'worktree-missing')
      })
    ],
    branches: [
      makeBranch({
        name: 'feat/search',
        verdict: verdict('pending', 'mr-open', { iid: 12, commits: 0 }),
        unmerged: true,
        tipDate: ago(5 * MIN),
        upstream: 'origin/feat/search',
        ahead: 2,
        worktreePath: wtPath,
        mergeRequests: [
          makeBranchMergeRequest({ iid: 12, sourceBranch: 'feat/search', title: 'Search page', draft: true, hasConflicts: true })
        ],
        mergeRequest: makeBranchMergeRequest({
          iid: 12,
          sourceBranch: 'feat/search',
          title: 'Search page',
          draft: true,
          hasConflicts: true
        })
      }),
      makeBranch({
        name: 'spike/cache',
        verdict: verdict('review', 'upstream-gone', { commits: 3 }),
        unmerged: true,
        tipDate: ago(9 * DAY),
        upstream: 'origin/spike/cache',
        upstreamGone: true,
        localOnlyCommits: 3
      }),
      makeBranch({
        name: 'fix/typo',
        verdict: verdict('safe', 'merged-into-long-lived', { target: 'origin/main' }),
        tipDate: ago(3 * DAY),
        mergedInto: 'origin/main'
      }),
      makeBranch({
        name: 'main',
        verdict: verdict('keep', 'long-lived'),
        isLongLived: true,
        checkedOutInMain: true,
        tipDate: ago(HOUR)
      })
    ],
    stashes: [makeStash({ ref: 'stash@{0}', branch: 'main', message: 'On main: scratch', date: ago(2 * DAY) })],
    mergeRequestData: { readAt: ago(2 * HOUR), partial: false }
  })

  const bravo = makeProject({
    name: 'bravo',
    path: P.bravo,
    mainCheckout: { path: P.bravo, branch: 'main', sha: 'b'.repeat(40), tree: makeTree({ activityAt: ago(2 * DAY) }) },
    mergeRequestData: { readAt: ago(5 * HOUR), partial: false }
  })
  const charlie = makeProject({
    name: 'charlie',
    path: P.charlie,
    branches: [
      makeBranch({
        name: 'wip/refactor',
        verdict: verdict('pending', 'unpushed', { commits: 2 }),
        unmerged: true,
        tipDate: ago(5 * DAY)
      })
    ]
  })
  const delta = makeProject({ name: 'delta', path: P.delta, local: { state: 'failed', error: 'boom' } })
  const echo = makeProject({ name: 'echo', path: P.echo })
  const foxtrot = makeProject({
    name: 'foxtrot',
    path: P.foxtrot,
    mainCheckout: { path: P.foxtrot, branch: 'main', sha: 'f'.repeat(40), tree: makeTree({ activityAt: ago(9 * DAY) }) }
  })

  const sessions = [
    makeSession({
      id: 'local_a1',
      title: 'Wire up the search page',
      projectId: P.alpha,
      checkoutPath: wtPath,
      cwd: wtPath,
      branch: 'feat/search',
      state: 'waiting',
      stateDetail: 'awaiting-input',
      live: true,
      lastActivityAt: ago(2 * MIN),
      mergeRequests: [{ url: 'https://gitlab.example.com/acme/alpha/-/merge_requests/12', number: 12 }]
    }),
    makeSession({
      id: 'local_a2',
      title: 'Profile the index build',
      projectId: P.alpha,
      checkoutPath: P.alpha,
      cwd: P.alpha,
      state: 'running',
      stateDetail: 'busy',
      live: true,
      lastActivityAt: ago(30_000)
    }),
    makeSession({
      id: 'local_b1',
      title: 'Migrate the config loader',
      projectId: P.bravo,
      checkoutPath: P.bravo,
      cwd: P.bravo,
      state: 'running',
      live: true,
      lastActivityAt: ago(MIN)
    }),
    makeSession({
      id: 'local_f1',
      title: 'Notes on the release',
      projectId: P.foxtrot,
      checkoutPath: P.foxtrot,
      cwd: P.foxtrot,
      state: 'idle',
      lastActivityAt: ago(HOUR)
    }),
    makeSession({
      id: 'local_x1',
      title: 'Scratch pad outside any repo',
      projectId: null,
      cwd: '/Users/alex/Documents/scratch',
      state: 'idle',
      lastActivityAt: ago(DAY)
    })
  ]

  return makeSnapshot({
    projects: [delta, charlie, foxtrot, bravo, echo, alpha],
    sessions,
    generatedAt: now,
    sessionsRead: { readAt: now, storeFound: true, warnings: [] }
  })
}
