// An invented snapshot for the mock API: fictional projects, branches and sessions that cover every
// state the views have to show. All times are relative to `now`.
import type {
  Branch,
  BranchMergeRequest,
  BranchReference,
  Digest,
  GitOperation,
  Issue,
  ItemClass,
  MergeRequestState,
  Millis,
  Project,
  SessionView,
  SessionState,
  SessionStateDetail,
  Snapshot,
  Stash,
  Worktree,
  WorktreeOrigin
} from '@shared/model'
import { snoozeEnd } from '@shared/snooze'
import {
  HOME,
  ROOT,
  fakeSha,
  makeBranch,
  makeBranchMergeRequest,
  makeDigest,
  makeProject,
  makeSession,
  makeSubagent,
  makeSnapshot,
  makeStash,
  makeTree,
  makeWorktree,
  verdict
} from './factories'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

type Data = Record<string, string | number>

export function createMockSnapshot(now: Millis): Snapshot {
  const ago = (ms: number): Millis => now - ms

  const mr = (
    iid: number,
    source: string,
    state: MergeRequestState,
    title: string,
    extra: Partial<BranchMergeRequest> = {}
  ): BranchMergeRequest =>
    makeBranchMergeRequest({
      iid,
      state,
      title,
      sourceBranch: source,
      updatedAt: ago(3 * HOUR),
      mergedAt: state === 'merged' ? ago(2 * DAY) : null,
      ...extra
    })

  interface BranchOptions {
    mr?: BranchMergeRequest
    mrs?: BranchMergeRequest[]
    unmerged?: boolean
    tip: number
    upstream?: boolean
    upstreamGone?: boolean
    ahead?: number
    localOnly?: number
    worktreePath?: string
    inMain?: boolean
    longLived?: boolean
    mergedInto?: string
    /** Long-lived remote branches that contain the tip; `[mergedInto]` when absent. */
    longLivedIn?: string[]
    reference?: BranchReference
  }
  const branch = (
    name: string,
    cls: ItemClass,
    reason: string,
    data: Data | undefined,
    o: BranchOptions
  ): Branch => {
    const mrs = o.mrs ?? (o.mr ? [o.mr] : [])
    return makeBranch({
      name,
      verdict: verdict(cls, reason, data),
      unmerged: o.unmerged ?? false,
      reference: o.reference ?? null,
      tipDate: ago(o.tip),
      lastReflogAt: ago(o.tip),
      upstream: o.upstream ? `origin/${name}` : o.upstreamGone ? `origin/${name}` : null,
      upstreamGone: o.upstreamGone ?? false,
      ahead: o.ahead ?? 0,
      localOnlyCommits: o.localOnly ?? 0,
      worktreePath: o.worktreePath ?? null,
      checkedOutInMain: o.inMain ?? false,
      isLongLived: o.longLived ?? false,
      mergedInto: o.longLivedIn?.[0] ?? o.mergedInto ?? null,
      longLivedIn: o.longLivedIn ?? (o.mergedInto ? [o.mergedInto] : []),
      mergeRequests: mrs,
      mergeRequest: mrs[0] ?? null
    })
  }
  const longLived = (name: string, tip: number, inMain = false, alsoIn: string[] = []): Branch =>
    branch(name, 'keep', 'long-lived', undefined, {
      tip,
      upstream: true,
      longLived: true,
      inMain,
      longLivedIn: [`origin/${name}`, ...alsoIn].sort()
    })

  const worktree = (
    path: string,
    cls: ItemClass,
    reason: string,
    data: Data | undefined,
    o: {
      branch?: string
      origin?: WorktreeOrigin
      modified?: number
      untracked?: number
      ops?: GitOperation[]
      activity?: number
      locked?: boolean
      lockReason?: string
      missing?: boolean
      unmerged?: boolean
      localOnly?: number
    }
  ): Worktree =>
    makeWorktree({
      path,
      branch: o.branch ?? null,
      detached: o.branch === undefined && !o.missing,
      origin: o.origin ?? 'other',
      locked: o.locked ?? false,
      lockReason: o.lockReason ?? null,
      missing: o.missing ?? false,
      tree: o.missing
        ? null
        : makeTree({
            modified: o.modified ?? 0,
            untracked: o.untracked ?? 0,
            ops: o.ops ?? [],
            activityAt: ago(o.activity ?? DAY)
          }),
      localOnlyCommits: o.localOnly ?? null,
      verdict: verdict(cls, reason, data),
      unmerged: o.unmerged ?? false
    })

  const stash = (n: number, branchName: string | null, message: string, age: number): Stash =>
    makeStash({
      ref: `stash@{${n}}`,
      branch: branchName,
      message,
      date: ago(age),
      branchExists: branchName === null ? null : true,
      verdict: verdict('review', 'stash')
    })

  const session = (
    id: string,
    title: string,
    projectPath: string | null,
    state: SessionState,
    o: {
      detail?: SessionStateDetail
      checkout?: string
      branch?: string
      activity: number
      live?: boolean
      cli?: boolean
      mrs?: SessionView['mergeRequests']
      cwd?: string
      subagents?: SessionView['subagents']
      snooze?: SessionView['snooze']
      work?: Partial<NonNullable<SessionView['work']>>
    }
  ): SessionView => {
    const checkout = o.checkout ?? projectPath
    const branch = o.branch ?? null
    return makeSession({
      id: o.cli ? `cli_${id}` : `local_${id}`,
      cliSessionId: fakeSha(id).slice(0, 12),
      source: o.cli ? 'cli' : 'desktop',
      title,
      cwd: o.cwd ?? checkout ?? ROOT,
      worktreePath: o.checkout && o.checkout !== projectPath ? o.checkout : null,
      branch,
      state,
      stateDetail: o.detail ?? null,
      live: o.live ?? state !== 'idle',
      lastActivityAt: ago(o.activity),
      mergeRequests: o.mrs ?? [],
      subagents: o.subagents ?? [],
      snooze: o.snooze ?? null,
      projectId: projectPath,
      checkoutPath: checkout ?? null,
      work: checkout === null ? null : { branch, path: checkout, missing: false, branchNow: branch, ...o.work }
    })
  }

  const cloudSession = (
    id: string,
    title: string,
    projectPath: string | null,
    state: SessionState,
    o: { detail?: SessionStateDetail; repository: string; branch: string; activity: number }
  ): SessionView =>
    makeSession({
      id: `session_${fakeSha(id).slice(0, 24)}`,
      source: 'cloud',
      title,
      cwd: null,
      repository: o.repository,
      branch: o.branch,
      state,
      stateDetail: o.detail ?? null,
      live: state === 'running',
      lastActivityAt: ago(o.activity),
      projectId: projectPath
    })

  const mrData = (readAgo: number, partial = false): Project['mergeRequestData'] => ({
    readAt: ago(readAgo),
    partial
  })
  const net = (fetchedAgo: number | null): Project['network'] => ({
    state: 'idle',
    fetchedAt: fetchedAgo === null ? null : ago(fetchedAgo),
    fetchError: null,
    mergeRequestsError: null,
    issuesError: null
  })
  const issue = (
    project: string,
    number: number,
    title: string,
    updatedAgo: number,
    labels: string[] = [],
    assignees: string[] = []
  ): Issue => ({
    number,
    title,
    labels,
    assignees,
    author: 'alex',
    createdAt: ago(updatedAgo + 3 * DAY),
    updatedAt: ago(updatedAgo),
    webUrl: `https://github.com/alex/${project}/issues/${number}`
  })
  const mrUrl = (project: string, iid: number): string =>
    `https://gitlab.example.com/acme/${project}/-/merge_requests/${iid}`

  // ---------------------------------------------------------------------------------------------
  // harbor-api: two sessions wait, one runs; two extra worktrees; stashes; open merge requests
  // ---------------------------------------------------------------------------------------------
  const harbor = `${ROOT}/harbor-api`
  const harborWt1 = `${HOME}/.claude/worktrees/harbor-api/fix-retry-backoff`
  const harborWt2 = `${harbor}-wt/rate-limits`
  const harborProject = makeProject({
    name: 'harbor-api',
    path: harbor,
    longLivedBranches: ['origin/main', 'origin/release/2.4'],
    mainCheckout: { path: harbor, branch: 'main', sha: fakeSha('harbor-main'), tree: makeTree({ activityAt: ago(40 * MIN) }) },
    worktrees: [
      worktree(harborWt1, 'keep', 'claude-app-managed', { by: 'session' }, {
        branch: 'fix/retry-backoff',
        origin: 'claude-app',
        modified: 3,
        untracked: 1,
        activity: 4 * MIN,
        unmerged: true
      }),
      worktree(harborWt2, 'pending', 'mr-open', { iid: 214, commits: 2 }, {
        branch: 'feat/rate-limits',
        origin: 'other',
        modified: 0,
        untracked: 0,
        activity: 3 * HOUR,
        unmerged: true
      })
    ],
    branches: [
      branch('feat/rate-limits', 'pending', 'mr-open', { iid: 214, commits: 2 }, {
        mr: mr(214, 'feat/rate-limits', 'opened', 'Add per-token rate limits', { webUrl: mrUrl('harbor-api', 214) }),
        unmerged: true,
        tip: 3 * HOUR,
        upstream: true,
        ahead: 2,
        worktreePath: harborWt2
      }),
      branch('fix/retry-backoff', 'pending', 'never-pushed', { commits: 3 }, {
        unmerged: true,
        tip: 25 * MIN,
        localOnly: 3,
        worktreePath: harborWt1
      }),
      branch('feat/audit-log', 'pending', 'mr-open', { iid: 209, commits: 0 }, {
        mr: mr(209, 'feat/audit-log', 'opened', 'Audit log for admin actions', {
          draft: true,
          webUrl: mrUrl('harbor-api', 209)
        }),
        unmerged: true,
        tip: 2 * DAY,
        upstream: true
      }),
      branch('spike/grpc-gateway', 'review', 'upstream-gone', { commits: 4, noMr: 1 }, {
        unmerged: true,
        tip: 19 * DAY,
        upstreamGone: true,
        localOnly: 4
      }),
      branch('chore/bump-deps', 'safe', 'mr-merged', { iid: 201, target: 'origin/main', date: '2 days ago' }, {
        mr: mr(201, 'chore/bump-deps', 'merged', 'Bump runtime dependencies', {
          webUrl: mrUrl('harbor-api', 201),
          tipCovered: true,
          commitsAfter: 0
        }),
        tip: 2 * DAY,
        upstream: true
      }),
      branch('fix/cors-preflight', 'safe', 'merged-into-long-lived', { target: 'origin/main' }, {
        tip: 6 * DAY,
        upstream: true,
        mergedInto: 'origin/main'
      }),
      branch('docs/runbook', 'keep', 'in-sync', undefined, { tip: 9 * DAY, upstream: true }),
      longLived('main', 40 * MIN, true),
      longLived('release/2.4', 12 * DAY)
    ],
    stashes: [
      stash(0, 'fix/retry-backoff', 'WIP on fix/retry-backoff: jitter experiment', 6 * HOUR),
      stash(1, 'main', 'On main: local debug logging', 21 * DAY)
    ],
    mergeRequestData: mrData(2 * HOUR),
    network: net(2 * HOUR),
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // lumen-web: running + idle session; rebase in progress; draft MR; MR with conflicts
  // ---------------------------------------------------------------------------------------------
  const lumen = `${ROOT}/lumen-web`
  const lumenWt = `${HOME}/.cursor/worktrees/lumen-web/onboarding`
  const lumenProject = makeProject({
    name: 'lumen-web',
    path: lumen,
    mainCheckout: { path: lumen, branch: 'main', sha: fakeSha('lumen-main'), tree: makeTree({ activityAt: ago(5 * HOUR) }) },
    worktrees: [
      worktree(lumenWt, 'pending', 'mr-open', { iid: 877, commits: 0 }, {
        branch: 'feat/onboarding-v2',
        origin: 'cursor',
        modified: 6,
        untracked: 2,
        ops: ['rebase'],
        activity: 25 * MIN,
        unmerged: true
      })
    ],
    branches: [
      branch('feat/onboarding-v2', 'pending', 'mr-open', { iid: 877, commits: 0 }, {
        mr: mr(877, 'feat/onboarding-v2', 'opened', 'Onboarding flow v2', {
          hasConflicts: true,
          mergeStatus: 'cannot_be_merged',
          webUrl: mrUrl('lumen-web', 877)
        }),
        unmerged: true,
        tip: 25 * MIN,
        upstream: true,
        ahead: 4,
        worktreePath: lumenWt
      }),
      branch('feat/dark-mode', 'pending', 'mr-open', { iid: 871, commits: 1 }, {
        mr: mr(871, 'feat/dark-mode', 'opened', 'Draft: dark mode tokens', {
          draft: true,
          webUrl: mrUrl('lumen-web', 871)
        }),
        unmerged: true,
        tip: 1 * DAY,
        upstream: true,
        ahead: 1
      }),
      branch('refactor/design-tokens', 'review', 'mr-merged-with-later-commits', { iid: 860, commits: 2 }, {
        mr: mr(860, 'refactor/design-tokens', 'merged', 'Extract design tokens', {
          webUrl: mrUrl('lumen-web', 860),
          tipCovered: false,
          commitsAfter: 2
        }),
        unmerged: true,
        tip: 8 * DAY,
        upstream: true,
        ahead: 2,
        localOnly: 2
      }),
      branch('fix/focus-ring', 'safe', 'merged-into-long-lived', { target: 'origin/main' }, {
        tip: 3 * DAY,
        upstream: true,
        mergedInto: 'origin/main'
      }),
      branch('fix/tooltip-flicker', 'safe', 'mr-merged-tip-in-long-lived', { iid: 855, target: 'origin/main' }, {
        mr: mr(855, 'fix/tooltip-flicker', 'merged', 'Fix tooltip flicker', {
          webUrl: mrUrl('lumen-web', 855),
          tipCovered: true,
          commitsAfter: 0
        }),
        tip: 11 * DAY,
        upstream: true,
        mergedInto: 'origin/main'
      }),
      longLived('main', 5 * HOUR, true)
    ],
    mergeRequestData: mrData(5 * HOUR),
    network: net(5 * HOUR),
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // atlas-sdk: develop is the default branch; one session is waiting for an answer
  // ---------------------------------------------------------------------------------------------
  const atlas = `${ROOT}/atlas-sdk`
  const atlasProject = makeProject({
    name: 'atlas-sdk',
    path: atlas,
    defaultBranch: 'develop',
    longLivedBranches: ['origin/develop', 'origin/main'],
    mainCheckout: { path: atlas, branch: 'develop', sha: fakeSha('atlas-develop'), tree: makeTree({ untracked: 2, activityAt: ago(2 * HOUR) }) },
    branches: [
      branch('feat/streaming-client', 'pending', 'unpushed', { commits: 5 }, {
        unmerged: true,
        tip: 50 * MIN,
        upstream: true,
        ahead: 5,
        localOnly: 5
      }),
      branch('feat/retry-policy', 'pending', 'mr-open', { iid: 58, commits: 0 }, {
        mr: mr(58, 'feat/retry-policy', 'opened', 'Configurable retry policy', { webUrl: mrUrl('atlas-sdk', 58) }),
        unmerged: true,
        tip: 4 * DAY,
        upstream: true
      }),
      branch('fix/timeout-units', 'safe', 'merged-into-long-lived', { target: 'origin/develop' }, {
        tip: 6 * DAY,
        upstream: true,
        mergedInto: 'origin/develop'
      }),
      // Kept once, then committed to again: the mark no longer holds, its note is still there.
      branch('spike/http3-transport', 'pending', 'never-pushed', { commits: 2 }, {
        unmerged: true,
        tip: 3 * DAY,
        localOnly: 2,
        reference: { note: 'QUIC against HTTP/2 for long streams, with the numbers from the lab', held: false }
      }),
      longLived('develop', 2 * HOUR, true),
      longLived('main', 20 * DAY, false, ['origin/develop'])
    ],
    mergeRequestData: mrData(26 * HOUR),
    network: net(26 * HOUR),
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // quill-docs: an idle session and two branches that need attention
  // ---------------------------------------------------------------------------------------------
  const quill = `${ROOT}/quill-docs`
  const quillProject = makeProject({
    name: 'quill-docs',
    path: quill,
    mainCheckout: { path: quill, branch: 'main', sha: fakeSha('quill-main'), tree: makeTree({ activityAt: ago(2 * DAY) }) },
    branches: [
      branch('docs/rewrite-intro', 'review', 'stale', { days: 34, noMr: 1 }, {
        unmerged: true,
        tip: 34 * DAY,
        upstream: true
      }),
      branch('docs/api-reference', 'pending', 'unpushed', { commits: 2 }, {
        unmerged: true,
        tip: 2 * DAY,
        upstream: true,
        ahead: 2,
        localOnly: 2
      }),
      longLived('main', 2 * DAY, true)
    ],
    stashes: [stash(0, 'docs/api-reference', 'WIP on docs/api-reference: table of errors', 3 * DAY)],
    mergeRequestData: mrData(3 * DAY),
    network: net(3 * DAY),
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // ferrite-cli: a detached worktree with local commits
  // ---------------------------------------------------------------------------------------------
  const ferrite = `${ROOT}/tools/ferrite-cli`
  const ferriteWt = `/private/tmp/ferrite-bisect-9f2c`
  const ferriteSafeWt = `${ferrite}/.claude/worktrees/startup-time`
  const ferriteProject = makeProject({
    name: 'ferrite-cli',
    path: ferrite,
    mainCheckout: { path: ferrite, branch: 'main', sha: fakeSha('ferrite-main'), tree: makeTree({ activityAt: ago(DAY) }) },
    worktrees: [
      worktree(ferriteWt, 'review', 'detached-local-commits', { commits: 2 }, {
        origin: 'tmp',
        modified: 0,
        activity: 7 * HOUR,
        unmerged: true,
        localOnly: 2
      }),
      worktree(ferriteSafeWt, 'safe', 'clean-branch', { branchReason: 'mr-merged', iid: 29, target: 'origin/main', date: '5 days ago' }, {
        branch: 'perf/startup-time',
        origin: 'claude',
        activity: 5 * DAY
      }),
      worktree(`${ferrite}-wt/docs`, 'keep', 'locked', { lockReason: 'on the backup disk' }, {
        branch: 'docs/man-pages',
        activity: 20 * DAY,
        locked: true,
        lockReason: 'on the backup disk'
      })
    ],
    branches: [
      branch('fix/windows-paths', 'pending', 'mr-open', { iid: 31, commits: 1 }, {
        mr: mr(31, 'fix/windows-paths', 'opened', 'Normalise Windows path separators', {
          webUrl: mrUrl('ferrite-cli', 31)
        }),
        unmerged: true,
        tip: 1 * DAY,
        upstream: true,
        ahead: 1
      }),
      branch('perf/startup-time', 'safe', 'mr-merged', { iid: 29, target: 'origin/main', date: '5 days ago' }, {
        mr: mr(29, 'perf/startup-time', 'merged', 'Lazy-load subcommands', {
          webUrl: mrUrl('ferrite-cli', 29),
          tipCovered: true,
          commitsAfter: 0
        }),
        tip: 5 * DAY,
        upstream: true,
        worktreePath: ferriteSafeWt
      }),
      longLived('main', DAY, true)
    ],
    mergeRequestData: mrData(DAY),
    network: net(DAY),
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // orbit-infra: network refresh running; a missing worktree; closed and merged merge requests
  // ---------------------------------------------------------------------------------------------
  const orbit = `${ROOT}/clients/orbit-infra`
  const orbitProject = makeProject({
    name: 'orbit-infra',
    path: orbit,
    mainCheckout: { path: orbit, branch: 'main', sha: fakeSha('orbit-main'), tree: makeTree({ activityAt: ago(3 * DAY) }) },
    worktrees: [
      worktree(`${HOME}/.claude/worktrees/orbit-infra/nat-gateway`, 'safe', 'worktree-missing', undefined, {
        branch: 'tf/nat-gateway',
        origin: 'claude',
        missing: true
      })
    ],
    branches: [
      branch('tf/vpc-split', 'pending', 'mr-open', { iid: 402, commits: 0 }, {
        mrs: [
          mr(402, 'tf/vpc-split', 'opened', 'Split the VPC per environment', { webUrl: mrUrl('orbit-infra', 402) }),
          mr(388, 'tf/vpc-split', 'closed', 'Split the VPC (first attempt)', { webUrl: mrUrl('orbit-infra', 388) })
        ],
        unmerged: true,
        tip: 3 * DAY,
        upstream: true
      }),
      branch('tf/nat-gateway', 'review', 'upstream-gone', { commits: 1, closedIid: 391 }, {
        mr: mr(391, 'tf/nat-gateway', 'closed', 'Managed NAT gateway', { webUrl: mrUrl('orbit-infra', 391) }),
        unmerged: true,
        tip: 40 * DAY,
        upstreamGone: true,
        localOnly: 1,
        worktreePath: `${HOME}/.claude/worktrees/orbit-infra/nat-gateway`
      }),
      branch('tf/dns-cleanup', 'safe', 'mr-merged', { iid: 380, target: 'origin/main', date: '12 days ago' }, {
        mr: mr(380, 'tf/dns-cleanup', 'merged', 'Remove stale DNS records', {
          webUrl: mrUrl('orbit-infra', 380),
          tipCovered: true,
          commitsAfter: 0
        }),
        tip: 12 * DAY,
        upstream: true
      }),
      longLived('main', 3 * DAY, true)
    ],
    mergeRequestData: mrData(4 * DAY, true),
    network: { state: 'refreshing', fetchedAt: ago(4 * DAY), fetchError: null, mergeRequestsError: null, issuesError: null },
    notes: [{ code: 'merge-requests-partial', detail: 'Only the 100 newest merge requests were read' }],
    readAt: ago(40_000)
  })

  // ---------------------------------------------------------------------------------------------
  // pylon-gateway: merge in progress in the main checkout; the local read is running
  // ---------------------------------------------------------------------------------------------
  const pylon = `${ROOT}/pylon-gateway`
  const pylonProject = makeProject({
    name: 'pylon-gateway',
    path: pylon,
    mainCheckout: {
      path: pylon,
      branch: 'feat/jwt-rotation',
      sha: fakeSha('pylon-jwt'),
      tree: makeTree({ modified: 4, untracked: 0, ops: ['merge'], activityAt: ago(2 * MIN) })
    },
    branches: [
      branch('feat/jwt-rotation', 'pending', 'unpushed', { commits: 6 }, {
        unmerged: true,
        tip: 2 * MIN,
        upstream: true,
        ahead: 6,
        localOnly: 6,
        inMain: true
      }),
      branch('chore/ci-cache', 'pending', 'mr-open', { iid: 118, commits: 0 }, {
        mr: mr(118, 'chore/ci-cache', 'opened', 'Cache the Go build in CI', { webUrl: mrUrl('pylon-gateway', 118) }),
        unmerged: true,
        tip: 5 * DAY,
        upstream: true
      }),
      longLived('main', 2 * DAY)
    ],
    stashes: [stash(0, 'main', 'On main: stub for load test', 9 * DAY)],
    mergeRequestData: mrData(6 * HOUR),
    network: net(6 * HOUR),
    local: { state: 'reading', error: null },
    readAt: ago(DAY)
  })

  // ---------------------------------------------------------------------------------------------
  // tern-mobile: the local read failed; the data shown is old
  // ---------------------------------------------------------------------------------------------
  const tern = `${ROOT}/tern-mobile`
  const ternProject = makeProject({
    name: 'tern-mobile',
    path: tern,
    mainCheckout: { path: tern, branch: 'main', sha: fakeSha('tern-main'), tree: makeTree({ statusOk: false }) },
    branches: [
      branch('feat/offline-sync', 'pending', 'unpushed', { commits: 3 }, {
        unmerged: true,
        tip: 4 * DAY,
        upstream: true,
        ahead: 3,
        localOnly: 3
      }),
      longLived('main', 4 * DAY, true)
    ],
    local: {
      state: 'failed',
      error: 'fatal: bad object HEAD (the repository may be corrupt or on an unmounted volume)'
    },
    mergeRequestData: mrData(3 * DAY),
    network: { state: 'idle', fetchedAt: ago(3 * DAY), fetchError: 'Could not resolve host: gitlab.example.com', mergeRequestsError: null, issuesError: null },
    readAt: ago(3 * DAY)
  })

  // ---------------------------------------------------------------------------------------------
  // Quiet projects: nothing open, nothing unmerged
  // ---------------------------------------------------------------------------------------------
  const quiet = (name: string, extra: Partial<Project> = {}, dir = ROOT): Project => {
    const path = `${dir}/${name}`
    return makeProject({
      name,
      path,
      mainCheckout: { path, branch: 'main', sha: fakeSha(`${name}-main`), tree: makeTree({ activityAt: ago(12 * DAY) }) },
      branches: [longLived('main', 12 * DAY, true)],
      mergeRequestData: mrData(30 * HOUR),
      network: net(30 * HOUR),
      readAt: ago(40_000),
      ...extra
    })
  }
  const quietProjects: Project[] = [
    quiet('cobalt-utils', {
      stashes: [stash(0, 'main', 'On main: scratch benchmark', 33 * DAY)],
      branches: [
        longLived('main', 12 * DAY, true),
        branch('chore/lint-config', 'safe', 'merged-into-long-lived', { target: 'origin/main' }, {
          tip: 15 * DAY,
          upstream: true,
          mergedInto: 'origin/main'
        })
      ]
    }),
    quiet('dune-parser', { origin: null, mergeRequestData: null, network: net(null), notes: [{ code: 'no-remote' }] }),
    quiet('ember-ui-kit', {}, `${ROOT}/libs`),
    // A branch kept as reference: unmerged, and the project stays quiet.
    quiet('fathom-metrics', {
      branches: [
        longLived('main', 12 * DAY, true),
        branch('spike/columnar-store', 'keep', 'kept-as-reference', undefined, {
          unmerged: true,
          tip: 26 * DAY,
          localOnly: 3,
          reference: {
            note: 'Columnar layout for the raw samples.\nTen times smaller, but too slow to append to.',
            held: true
          }
        })
      ]
    }),
    quiet('glint-bench', { network: { state: 'idle', fetchedAt: ago(30 * HOUR), fetchError: 'Authentication failed for glab', mergeRequestsError: 'glab: 401 Unauthorized', issuesError: null } }),
    // A GitHub repository: no merge request data, and the open issues of its last network refresh.
    quiet(
      'hollow-notes',
      {
        origin: 'git@github.com:alex/hollow-notes.git',
        mergeRequestData: null,
        network: net(6 * HOUR),
        issues: {
          readAt: ago(6 * HOUR),
          partial: false,
          issues: [
            issue('hollow-notes', 18, 'Search does not find notes with accented titles', 2 * DAY, ['bug']),
            issue('hollow-notes', 15, 'Export a notebook as one Markdown file', 9 * DAY, ['enhancement'], ['alex']),
            issue('hollow-notes', 7, 'Keep the scroll position when a note is reopened', 41 * DAY)
          ]
        }
      },
      `${ROOT}/personal`
    )
  ]

  // ---------------------------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------------------------
  const sessions: SessionView[] = [
    session('a1', 'Fix retry backoff in the payment client', harbor, 'waiting', {
      detail: 'blocked',
      checkout: harborWt1,
      branch: 'fix/retry-backoff',
      activity: 3 * MIN,
      mrs: []
    }),
    session('a2', 'Review the rate limit middleware', harbor, 'waiting', {
      detail: 'review-ready',
      checkout: harborWt2,
      branch: 'feat/rate-limits',
      activity: 14 * MIN,
      mrs: [{ url: mrUrl('harbor-api', 214), number: 214 }]
    }),
    session('a3', 'Investigate flaky integration test on CI', harbor, 'running', {
      detail: 'busy',
      branch: 'main',
      activity: 20_000,
      subagents: [
        makeSubagent({
          id: 'a1f0c2',
          type: 'implementer',
          description: 'Isolate the test that leaks the port',
          worktreePath: `${harbor}/.claude/worktrees/agent-a1f0c2`,
          worktreeBranch: 'worktree-agent-a1f0c2',
          startedAt: ago(26 * MIN),
          lastActivityAt: ago(12_000)
        }),
        makeSubagent({
          id: 'b7d914',
          type: 'Explore',
          description: 'Find who else binds port 8080',
          parentId: 'a1f0c2',
          depth: 2,
          background: false,
          startedAt: ago(9 * MIN),
          lastActivityAt: ago(7 * MIN)
        }),
        makeSubagent({
          id: 'c33e58',
          type: 'code-reviewer',
          description: 'Review the retry helper',
          startedAt: ago(3 * MIN),
          lastActivityAt: ago(4_000)
        })
      ]
    }),
    session('b1', 'Onboarding v2: finish the rebase and fix the conflicts with main', lumen, 'running', {
      detail: 'busy',
      checkout: lumenWt,
      branch: 'feat/onboarding-v2',
      activity: 15_000,
      mrs: [{ url: mrUrl('lumen-web', 877), number: 877 }],
      subagents: [
        makeSubagent({
          id: 'd90a17',
          type: 'general-purpose',
          description: 'Resolve the conflicts in the router',
          background: false,
          startedAt: ago(100 * MIN),
          lastActivityAt: ago(40_000)
        })
      ]
    }),
    session('b2', 'Explore Storybook upgrade', lumen, 'idle', {
      activity: 2 * DAY,
      live: false,
      work: { branch: 'chore/storybook-upgrade', branchNow: 'main' }
    }),
    session('b3', 'Decide the breakpoints of the new navigation', lumen, 'waiting', {
      detail: 'awaiting-input',
      branch: 'main',
      activity: 26 * HOUR,
      snooze: { at: ago(25 * HOUR), until: snoozeEnd('next-monday', now) }
    }),
    // The only open session of a quiet project: snoozed, it leaves the project among the quiet ones.
    session('q1', 'Compare the two grammar generators', `${ROOT}/dune-parser`, 'waiting', {
      detail: 'review-ready',
      branch: 'main',
      activity: 4 * DAY,
      snooze: { at: ago(3 * DAY), until: null }
    }),
    session('c1', 'Streaming client: which transport do we expose?', atlas, 'waiting', {
      detail: 'awaiting-input',
      branch: 'develop',
      activity: 9 * MIN,
      cli: true
    }),
    session('d1', 'Rewrite the quick start guide', quill, 'idle', { branch: 'main', activity: 3 * HOUR, live: false }),
    session('e1', 'Profile cold start on Windows runners', ferrite, 'running', { detail: 'busy', branch: 'main', activity: 48_000, cli: true }),
    session('g1', 'JWT rotation with overlapping keys', pylon, 'running', {
      detail: 'busy',
      branch: 'feat/jwt-rotation',
      activity: 6_000
    }),
    session('g2', 'Sketch the admin API for key listing', pylon, 'idle', {
      activity: 20 * HOUR,
      live: false,
      work: { branch: 'spike/admin-api', path: `${pylon}/.claude/worktrees/admin-api`, missing: true, branchNow: null }
    }),
    session('h1', 'Sync conflict strategy for offline edits', tern, 'waiting', {
      detail: 'awaiting-input',
      branch: 'feat/offline-sync',
      activity: 3 * DAY
    }),
    session('x1', 'Tidy my notes folder', null, 'idle', {
      cwd: `${HOME}/Documents/notes`,
      activity: 2 * DAY,
      live: false
    }),
    session('x2', 'Generate release notes for the platform team', null, 'running', {
      detail: 'busy',
      cwd: ROOT,
      activity: 90_000
    }),
    session('x3', 'Plan the talk about the release process', null, 'idle', {
      cwd: `${HOME}/Documents/talks`,
      activity: 5 * DAY,
      live: false,
      snooze: { at: ago(2 * DAY), until: snoozeEnd('tomorrow', now) }
    }),
    cloudSession('y1', 'Move the webhooks to the new queue', harbor, 'waiting', {
      detail: 'review-ready',
      repository: 'gitlab.example.com/acme/harbor-api',
      branch: 'claude/brave-kepler-x2p9ab',
      activity: 35 * MIN
    }),
    cloudSession('y2', 'Draft the migration guide', null, 'running', {
      detail: 'busy',
      repository: 'github.com/acme/not-cloned-here',
      branch: 'claude/quiet-noether-m4t7cd',
      activity: 2 * MIN
    })
  ]

  // ---------------------------------------------------------------------------------------------
  // Digests: newest first. Every age case, with and without an artifact, one outside any project.
  // ---------------------------------------------------------------------------------------------
  const knowledge = `${ROOT}/knowledge`
  const artifact = (slug: string): string => `https://claude.ai/artifacts/${fakeSha(slug).slice(0, 12)}`
  const digests: Digest[] = [
    makeDigest({
      path: `${knowledge}/harbor-api/retry-and-backoff.md`,
      title: 'Retry and backoff policy of the payment client',
      summary: 'Why retries use full jitter with a budget per request, and what we tried before.',
      projectPath: harbor,
      projectId: harbor,
      branch: 'fix/retry-backoff',
      commit: fakeSha('harbor-retry'),
      sessionIds: ['local_a1', 'local_a3'],
      artifactUrl: artifact('harbor-retry'),
      updatedAt: ago(5 * HOUR),
      age: { ref: 'fix/retry-backoff', commitsSince: 0 }
    }),
    makeDigest({
      path: `${knowledge}/lumen-web/design-tokens.md`,
      title: 'Design tokens: naming and layering',
      summary: 'Three layers of tokens, the naming rule and the migration order for the old theme.',
      projectPath: lumen,
      projectId: lumen,
      branch: 'refactor/design-tokens',
      commit: fakeSha('lumen-tokens'),
      sessionIds: ['local_b2'],
      artifactUrl: artifact('lumen-tokens'),
      updatedAt: ago(2 * DAY),
      age: { ref: 'refactor/design-tokens', commitsSince: 14 }
    }),
    makeDigest({
      path: `${knowledge}/atlas-sdk/streaming-transport.md`,
      title: 'Streaming transport: options and what was ruled out',
      summary: 'Server-sent events against WebSockets for the client, with the proxy limits that decided it.',
      projectPath: atlas,
      projectId: atlas,
      branch: 'feat/transport-sse',
      commit: fakeSha('atlas-transport'),
      sessionIds: ['cli_c1', 'local_c0'],
      updatedAt: ago(4 * DAY),
      age: { ref: 'origin/develop', commitsSince: 6 }
    }),
    makeDigest({
      path: `${knowledge}/harbor-api/rate-limit-algorithms.md`,
      title: 'Rate limit algorithms compared',
      summary: 'Token bucket against sliding window, with the numbers from the load test.',
      projectPath: harbor,
      projectId: harbor,
      branch: 'feat/rate-limits',
      commit: fakeSha('harbor-rate'),
      updatedAt: ago(6 * DAY),
      age: { ref: 'feat/rate-limits', commitsSince: 2 }
    }),
    makeDigest({
      path: `${knowledge}/quill-docs/information-architecture.md`,
      title: 'Documentation information architecture',
      summary: 'How the guides, the reference and the tutorials should be split.',
      projectPath: quill,
      projectId: quill,
      updatedAt: ago(9 * DAY)
    }),
    makeDigest({
      path: `${knowledge}/cobalt-utils/benchmark-methodology.md`,
      title: 'Benchmark methodology',
      projectPath: `${ROOT}/cobalt-utils`,
      projectId: `${ROOT}/cobalt-utils`,
      branch: 'main',
      commit: fakeSha('cobalt-bench'),
      updatedAt: ago(15 * DAY),
      age: null
    }),
    makeDigest({
      path: `${knowledge}/legacy-gateway/vendor-api-quirks.md`,
      title: 'Vendor API quirks',
      summary: 'What the vendor API does that its documentation does not say.',
      projectPath: `${ROOT}/legacy-gateway`,
      artifactUrl: artifact('legacy-quirks'),
      updatedAt: ago(21 * DAY)
    })
  ]

  const projects = [
    quietProjects[0]!,
    harborProject,
    quietProjects[1]!,
    lumenProject,
    atlasProject,
    quillProject,
    ferriteProject,
    quietProjects[2]!,
    orbitProject,
    pylonProject,
    quietProjects[3]!,
    ternProject,
    quietProjects[4]!,
    quietProjects[5]!
  ]

  return makeSnapshot({
    projects,
    sessions,
    digests,
    generatedAt: now,
    sessionsRead: {
      readAt: ago(40_000),
      storeFound: true,
      warnings: [],
      cloud: { state: 'read', readAt: ago(4 * MIN), partial: false }
    },
    digestsRead: { readAt: ago(40_000), root: knowledge, folderFound: true, warnings: [] }
  })
}
