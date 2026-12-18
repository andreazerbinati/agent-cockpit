// Invented graphs: they cover the shapes the lane layout must handle, drive the tests and let the
// component be tried without a repository. Dates are relative to the module load, so a prototype
// always shows recent commits. Commits are written children first, as `git log --topo-order` does.

import type { GraphCommit, GraphTip, ItemClass, ProjectGraph } from '@shared/model'

const NOW = Date.now()
const HOUR = 3_600_000

/** Full-length hash from a short id. */
const h = (id: string): string => id.padEnd(40, '0')

const AUTHORS = ['Giulia Rossi', 'Marco Bianchi', 'Alex Chen', 'Sara Conti']

interface CommitOptions {
  refs?: string[]
  boundary?: boolean
  author?: string
  /** Hours before the fixture's "now". */
  age?: number
}

let counter = 0
function commit(
  id: string,
  parents: string[],
  subject: string,
  options: CommitOptions = {}
): GraphCommit {
  counter += 1
  const date = NOW - (options.age ?? counter) * HOUR
  return {
    hash: h(id),
    parents: parents.map(h),
    refs: options.refs ?? [],
    authorName: options.author ?? AUTHORS[counter % AUTHORS.length] ?? 'Alex Chen',
    authorDate: date,
    committerDate: date,
    subject,
    boundary: options.boundary ?? false
  }
}

function boundary(id: string, parents: string[], subject: string, refs: string[] = []): GraphCommit {
  return commit(id, parents, subject, { boundary: true, refs, age: 24 * 10 + counter })
}

function tip(label: string, id: string, cls: ItemClass): GraphTip {
  return { label, kind: 'branch', sha: h(id), class: cls }
}

function graph(
  projectId: string,
  commits: GraphCommit[],
  tips: GraphTip[],
  longLived: string[] = ['origin/main'],
  truncated = false
): ProjectGraph {
  const sha = (name: string): string => {
    const found = commits.find((c) => c.refs.includes(name))
    return found ? found.hash : h('0')
  }
  return {
    projectId,
    commits,
    tips,
    longLived: longLived.map((name) => ({ name, sha: sha(name) })),
    truncated,
    readAt: NOW
  }
}

// ---------------------------------------------------------------------------

const oneBranch = graph(
  '/dev/one-branch',
  [
    commit('b3c4d5e', ['b2c3d4e'], 'Wire the login form to the session API', { refs: ['feat-login', 'origin/feat-login'], age: 2 }),
    commit('b2c3d4e', ['b1c2d3e'], 'Add the login form', { age: 5 }),
    commit('b1c2d3e', ['a0f1e2d'], 'Scaffold the auth module', { age: 9 }),
    boundary('a0f1e2d', ['9e8d7c6'], 'Release 2.4.0', ['origin/main'])
  ],
  [tip('feat-login', 'b3c4d5e', 'pending')]
)

const twoBranches = graph(
  '/dev/two-branches',
  [
    commit('c2c2c20', ['c1c1c10'], 'Handle empty search results', { refs: ['fix-search'], age: 3 }),
    commit('c1c1c10', ['aa22bb3'], 'Debounce the search input', { age: 6 }),
    boundary('aa22bb3', ['aa11bb2'], 'Bump the search index version'),
    commit('d2d2d20', ['d1d1d10'], 'Translate the export dialog', { refs: ['feat-i18n-export'], age: 30 }),
    commit('d1d1d10', ['aa11bb2'], 'Extract the export strings', { age: 34 }),
    boundary('aa11bb2', ['aa00bb1'], 'Merge branch release/2.3', ['origin/main'])
  ],
  [tip('fix-search', 'c2c2c20', 'review'), tip('feat-i18n-export', 'd2d2d20', 'keep')]
)

/** The same two branches, with their commits interleaved by date: they need three lanes. */
const twoBranchesInterleaved = graph(
  '/dev/two-branches-interleaved',
  [
    commit('e2e2e20', ['e1e1e10'], 'Cache the tile requests', { refs: ['perf-tiles'], age: 1 }),
    commit('f2f2f20', ['f1f1f10'], 'Show the empty state', { refs: ['feat-empty-state'], age: 2 }),
    commit('e1e1e10', ['ab22bb3'], 'Measure the tile requests', { age: 3 }),
    commit('f1f1f10', ['ab11bb2'], 'Add the empty state component', { age: 4 }),
    boundary('ab22bb3', ['ab11bb2'], 'Fix the footer link'),
    boundary('ab11bb2', [], 'Initial import', ['origin/main'])
  ],
  [tip('perf-tiles', 'e2e2e20', 'pending'), tip('feat-empty-state', 'f2f2f20', 'safe')]
)

/** `feat-ui` is stacked on `feat-api`: its first commit has `feat-api`'s tip as parent. */
const stacked = graph(
  '/dev/stacked',
  [
    commit('1a2b3c1', ['1a2b3c0'], 'Render the invoice list', { refs: ['feat-ui'], age: 1 }),
    commit('1a2b3c0', ['2b3c4d2'], 'Add the invoice list component', { age: 2 }),
    commit('2b3c4d2', ['2b3c4d1'], 'Expose GET /invoices', { refs: ['feat-api'], age: 4 }),
    commit('2b3c4d1', ['3c4d5e0'], 'Add the invoice model', { age: 8 }),
    boundary('3c4d5e0', [], 'Add the billing module', ['origin/main'])
  ],
  [tip('feat-ui', '1a2b3c1', 'pending'), tip('feat-api', '2b3c4d2', 'pending')]
)

/** `feat-merge` merges the side line `fix-side` (two parents inside the set). */
const mergeCommit = graph(
  '/dev/merge',
  [
    commit('4d5e6f3', ['4d5e6f2', '4d5e6f9'], "Merge branch 'fix-side' into feat-merge", { refs: ['feat-merge'], age: 1 }),
    commit('4d5e6f2', ['4d5e6f1'], 'Use the new tokens in the header', { age: 3 }),
    commit('4d5e6f9', ['5e6f7a0'], 'Fix the header overflow', { age: 4 }),
    commit('4d5e6f1', ['5e6f7a0'], 'Add the design tokens', { age: 6 }),
    boundary('5e6f7a0', [], 'Update the lockfile', ['origin/main'])
  ],
  [tip('feat-merge', '4d5e6f3', 'review')]
)

/** `feat-sync` merged `origin/main` into itself: its merge commit has a boundary commit as parent. */
const mergedLongLived = graph(
  '/dev/merged-long-lived',
  [
    commit('6f7a8b3', ['6f7a8b2', '7a8b9c1'], "Merge remote-tracking branch 'origin/main' into feat-sync", { refs: ['feat-sync'], age: 1 }),
    commit('6f7a8b2', ['6f7a8b1'], 'Retry failed uploads', { age: 3 }),
    commit('6f7a8b1', ['7a8b9c0'], 'Queue uploads while offline', { age: 6 }),
    boundary('7a8b9c1', ['7a8b9c0'], 'Release 3.0.0', ['origin/main']),
    boundary('7a8b9c0', [], 'Fix the date picker')
  ],
  [tip('feat-sync', '6f7a8b3', 'pending')]
)

/** `origin/main` and `origin/develop`, with branches forking from each. */
const twoLongLived = graph(
  '/dev/two-long-lived',
  [
    commit('8a9b0c3', ['8a9b0c2'], 'Show the release notes', { refs: ['feat-notes'], age: 2 }),
    commit('8a9b0c2', ['9b0c1d2'], 'Fetch the release notes', { age: 5 }),
    commit('8a9b0c1', ['9b0c1d1'], 'Rework the settings page', { refs: ['feat-settings'], age: 7 }),
    commit('8a9b0c9', ['9b0c1d0'], 'Revert the broken migration', { refs: ['hotfix-migration'], age: 4 }),
    boundary('9b0c1d2', ['9b0c1d1'], 'Merge branch main into develop', ['origin/develop']),
    boundary('9b0c1d1', ['9b0c1d0'], 'Release 1.8.0', ['origin/main']),
    boundary('9b0c1d0', [], 'Fix the CSV export')
  ],
  [
    tip('feat-notes', '8a9b0c3', 'pending'),
    tip('feat-settings', '8a9b0c1', 'safe'),
    tip('hotfix-migration', '8a9b0c9', 'review')
  ],
  ['origin/main', 'origin/develop']
)

const detachedWorktree: ProjectGraph = (() => {
  const commits = [
    commit('0c1d2e2', ['0c1d2e1'], 'Try the virtualised list', { age: 1 }),
    commit('0c1d2e1', ['1d2e3f0'], 'Benchmark the plain list', { age: 3 }),
    boundary('1d2e3f0', [], 'Add the list benchmarks', ['origin/main'])
  ]
  return graph('/dev/detached', commits, [
    {
      label: '/Users/dev/.claude/worktrees/spike-virtual-list',
      kind: 'detached-worktree',
      sha: h('0c1d2e2'),
      class: 'review'
    }
  ])
})()

/** A tip that is itself a boundary commit: it has no commit of its own. */
const tipIsBoundary = graph(
  '/dev/tip-is-boundary',
  [boundary('2e3f4a0', [], 'Add the changelog', ['origin/main', 'feat-just-created'])],
  [tip('feat-just-created', '2e3f4a0', 'keep')]
)

const empty = graph('/dev/empty', [], [])

/** The commit list was cut at the limit: the oldest commit's parent is not in the set. */
const truncated = graph(
  '/dev/truncated',
  [
    commit('3f4a5b3', ['3f4a5b2'], 'Port the reports to the new chart library', { refs: ['feat-charts'], age: 1 }),
    commit('3f4a5b2', ['3f4a5b1'], 'Add the stacked bar chart', { age: 20 }),
    commit('3f4a5b1', ['3f4a5b0'], 'Add the line chart', { age: 60 }),
    commit('3f4a5b0', ['3f4a5aa'], 'Add the chart library', { age: 200 })
  ],
  [tip('feat-charts', '3f4a5b3', 'pending')],
  ['origin/main'],
  true
)

/** Everything at once, for trying the component. */
const overview = graph(
  '/dev/overview',
  [
    commit('a100001', ['a100002'], 'Add keyboard shortcuts to the board', { refs: ['feat-shortcuts', 'HEAD'], age: 0.5 }),
    commit('a100002', ['a100003'], 'Move the board state to a store', { age: 2 }),
    commit('b200001', ['b200002', 'a100004'], "Merge remote-tracking branch 'origin/develop' into feat-bulk-edit", { refs: ['feat-bulk-edit'], age: 3 }),
    commit('a100003', ['a100005'], 'Extract the board toolbar', { age: 5 }),
    commit('b200002', ['b200003'], 'Select several rows with shift-click', { age: 6 }),
    commit('c300001', ['c300002'], 'Collapse the sidebar on narrow windows', { refs: ['fix-sidebar-collapse'], age: 7 }),
    commit('b200003', ['a100005'], 'Add the bulk edit dialog', { age: 11 }),
    commit('d400001', ['a100006'], 'Spike: drag and drop with pointer events', { age: 12 }),
    commit('c300002', ['a100005'], 'Fix the sidebar width on resize', { age: 15 }),
    boundary('a100004', ['a100005'], 'Merge branch main into develop', ['origin/develop']),
    commit('e500001', ['e500002'], 'Try the new date formatting', { refs: ['feat-dates'], age: 18 }),
    commit('e500002', ['a100006'], 'Add the date helpers', { age: 40 }),
    boundary('a100005', ['a100006'], 'Release 5.2.0', ['origin/main']),
    boundary('a100006', ['a100007'], 'Fix the toast stacking order'),
    boundary('a100007', [], 'Bump the dependencies')
  ],
  [
    tip('feat-shortcuts', 'a100001', 'pending'),
    tip('feat-bulk-edit', 'b200001', 'review'),
    tip('fix-sidebar-collapse', 'c300001', 'safe'),
    tip('feat-dates', 'e500001', 'keep'),
    {
      label: '/Users/dev/.claude/worktrees/dnd-spike',
      kind: 'detached-worktree',
      sha: h('d400001'),
      class: 'review'
    }
  ],
  ['origin/main', 'origin/develop']
)

// ---------------------------------------------------------------------------
// A large graph: deterministic pseudo-random branches, forks, stacked branches and merges.

function generateLarge(total: number, seed: number): ProjectGraph {
  let state = seed
  const random = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
  const hash = (n: number): string => (Math.imul(n, 2654435761) >>> 0).toString(16).padStart(8, '0').padEnd(40, '0')

  // Parents come before children while the list is built; it is reversed at the end.
  const created: GraphCommit[] = []
  let serial = 1
  let lastMain: string | null = null
  const heads: string[] = []
  const add = (parents: string[], isBoundary: boolean): string => {
    const index = created.length
    const date = NOW - (total - index) * HOUR
    const id = hash(serial++)
    created.push({
      hash: id,
      parents,
      refs: [],
      authorName: AUTHORS[index % AUTHORS.length] ?? 'Alex Chen',
      authorDate: date,
      committerDate: date,
      subject: isBoundary
        ? `Release train ${index}`
        : parents.length > 1
          ? `Merge branch into feature work ${index}`
          : `Change number ${index}`,
      boundary: isBoundary
    })
    return id
  }

  while (created.length < total) {
    const roll = random()
    const room = total - created.length
    if (heads.length < 3 || (roll < 0.06 && heads.length < 14)) {
      // A new branch: from the head of another branch (stacked), or from a fresh fork point on main.
      if (heads.length > 0 && random() < 0.2) {
        heads.push(add([heads[Math.floor(random() * heads.length)] as string], false))
      } else if (room >= 2) {
        lastMain = add(lastMain === null ? [] : [lastMain], true)
        heads.push(add([lastMain], false))
      } else {
        heads.push(add([heads[0] as string], false))
      }
    } else if (roll < 0.1) {
      const slot = Math.floor(random() * heads.length)
      let other = Math.floor(random() * heads.length)
      if (other === slot) other = (other + 1) % heads.length
      const id = add([heads[slot] as string, heads[other] as string], false)
      heads[slot] = id
      heads.splice(other, 1)
    } else {
      const slot = Math.floor(random() * heads.length)
      heads[slot] = add([heads[slot] as string], false)
    }
  }

  const classes: ItemClass[] = ['pending', 'review', 'safe', 'keep']
  const tips: GraphTip[] = heads.map((sha, i) => ({
    label: `feat-large-${i + 1}`,
    kind: 'branch',
    sha,
    class: classes[i % classes.length] ?? 'pending'
  }))
  const commits = created.reverse()
  for (const t of tips) {
    const target = commits.find((c) => c.hash === t.sha)
    if (target) target.refs = [t.label]
  }
  const mainTip = commits.find((c) => c.boundary)
  if (mainTip) mainTip.refs = ['origin/main']
  return {
    projectId: '/dev/large',
    commits,
    tips,
    longLived: [{ name: 'origin/main', sha: mainTip?.hash ?? hash(0) }],
    truncated: false,
    readAt: NOW
  }
}

const large2000 = generateLarge(2000, 20_261_217)

export const sampleGraphs: Record<string, ProjectGraph> = {
  oneBranch,
  twoBranches,
  twoBranchesInterleaved,
  stacked,
  mergeCommit,
  mergedLongLived,
  twoLongLived,
  detachedWorktree,
  tipIsBoundary,
  empty,
  truncated,
  overview,
  large2000
}
