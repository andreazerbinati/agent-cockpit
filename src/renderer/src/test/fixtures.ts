import type { Snapshot } from '@shared/model'
import {
  makeBranch,
  makeDigest,
  makeBranchMergeRequest,
  makeProject,
  makeSession,
  makeSubagent,
  makeSnapshot,
  makeStash,
  makeTree,
  makeWorktree,
  ROOT,
  verdict
} from '../mock/factories'

export const KNOWLEDGE = `${ROOT}/knowledge`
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
 * alpha: a waiting session and a running one with two subagents, a dirty extra worktree, branches of every class, two MRs.
 * bravo: one running session. foxtrot: one idle session, recent. charlie: only an unmerged branch.
 * delta, echo: quiet. One session outside any project.
 * Digests: five about alpha (one per column state), one about bravo, one about echo, two outside any project.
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
      work: { branch: 'feat/search', path: wtPath, missing: false, branchNow: 'feat/search' },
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
      work: { branch: 'perf/index', path: P.alpha, missing: false, branchNow: 'main' },
      cwd: P.alpha,
      state: 'running',
      stateDetail: 'busy',
      live: true,
      lastActivityAt: ago(30_000),
      subagents: [
        makeSubagent({
          id: 'agent-1',
          type: 'implementer',
          description: 'Build the index reader',
          worktreePath: `${P.alpha}/.claude/worktrees/agent-1`,
          worktreeBranch: 'worktree-agent-1',
          startedAt: ago(12 * MIN + 20_000),
          lastActivityAt: ago(30_000)
        }),
        makeSubagent({
          id: 'agent-2',
          type: 'Explore',
          description: 'Find the callers',
          parentId: 'agent-1',
          depth: 2,
          background: false,
          startedAt: ago(8 * MIN + 20_000),
          lastActivityAt: ago(7 * MIN + 20_000)
        })
      ]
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

  const digests = [
    makeDigest({
      path: `${KNOWLEDGE}/alpha/search-ranking.md`,
      title: 'Search ranking decisions',
      summary: 'Why the ranking stays lexical for now.',
      projectPath: P.alpha,
      projectId: P.alpha,
      branch: 'feat/search',
      commit: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0',
      sessionIds: ['local_a1', 'local_gone'],
      artifactUrl: 'https://claude.ai/artifacts/search-ranking',
      updatedAt: ago(2 * HOUR),
      age: { ref: 'feat/search', commitsSince: 0 }
    }),
    makeDigest({
      path: `${KNOWLEDGE}/alpha/index-build.md`,
      title: 'Index build profile',
      projectPath: P.alpha,
      projectId: P.alpha,
      branch: 'main',
      commit: 'b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1',
      sessionIds: ['local_a2'],
      updatedAt: ago(DAY),
      age: { ref: 'main', commitsSince: 12 }
    }),
    makeDigest({
      path: `${KNOWLEDGE}/alpha/cache-spike.md`,
      title: 'Cache spike dead ends',
      summary: 'Three approaches that did not hold.',
      projectPath: P.alpha,
      projectId: P.alpha,
      branch: 'spike/cache',
      commit: 'c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2',
      updatedAt: ago(3 * DAY),
      age: { ref: 'origin/main', commitsSince: 1 }
    }),
    makeDigest({
      path: `${KNOWLEDGE}/bravo/config-loader.md`,
      title: 'Config loader migration',
      summary: 'Order of the migration steps.',
      projectPath: P.bravo,
      projectId: P.bravo,
      branch: 'main',
      commit: 'e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2c3d4',
      updatedAt: ago(4 * DAY),
      age: { ref: 'main', commitsSince: 3 }
    }),
    makeDigest({
      path: `${KNOWLEDGE}/alpha/release-checklist.md`,
      title: 'Release checklist',
      projectPath: P.alpha,
      projectId: P.alpha,
      updatedAt: ago(5 * DAY),
      age: null
    }),
    makeDigest({
      path: `${KNOWLEDGE}/alpha/legacy-importer.md`,
      title: 'Legacy importer',
      projectPath: P.alpha,
      projectId: P.alpha,
      branch: 'main',
      commit: 'd4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2c3',
      updatedAt: ago(6 * DAY),
      age: null
    }),
    makeDigest({
      path: `${KNOWLEDGE}/echo/build-cache.md`,
      title: 'Build cache layout',
      projectPath: P.echo,
      projectId: P.echo,
      updatedAt: ago(8 * DAY)
    }),
    makeDigest({
      path: `${KNOWLEDGE}/legacy-tool/vendor-quirks.md`,
      title: 'Vendor API quirks',
      summary: 'What the vendor API does that its documentation does not say.',
      projectPath: '/Users/alex/dev/legacy-tool',
      artifactUrl: 'https://claude.ai/artifacts/vendor-quirks',
      updatedAt: ago(10 * DAY)
    }),
    makeDigest({
      path: `${KNOWLEDGE}/loose/untethered.md`,
      title: 'Untethered ideas',
      updatedAt: ago(12 * DAY)
    })
  ]

  return makeSnapshot({
    projects: [delta, charlie, foxtrot, bravo, echo, alpha],
    sessions,
    digests,
    generatedAt: now,
    sessionsRead: { readAt: now, storeFound: true, warnings: [], cloud: { state: 'read', readAt: now, partial: false } }
  })
}
