import { describe, expect, it } from 'vitest'
import { discussionPrompt, resolveDiscussion, type DiscussionProject, type DiscussionTarget } from './discussion'
import type { GraphCommit, GraphTip, ProjectGraph } from './model'

function commit(hash: string, parents: string[], boundary = false): GraphCommit {
  return { hash, parents, refs: [], authorName: 'a', authorDate: 0, committerDate: 0, subject: `subject of ${hash}`, boundary }
}

function tip(label: string, sha: string, kind: GraphTip['kind'] = 'branch'): GraphTip {
  return { label, kind, sha, class: 'pending' }
}

function graphOf(commits: GraphCommit[], tips: GraphTip[]): ProjectGraph {
  return { projectId: '/dev/app', commits, tips, longLived: [{ name: 'origin/main', sha: 'base' }], truncated: false, readAt: 0 }
}

const GITLAB = 'git@gitlab.example.com:acme/app.git'

function projectOf(overrides: Partial<DiscussionProject> = {}): DiscussionProject {
  return {
    origin: GITLAB,
    longLivedBranches: ['origin/main'],
    mainCheckout: { path: '/dev/app', branch: 'main' },
    worktrees: [],
    ...overrides
  }
}

/** `base` is the fork point; `a1 <- a2` is branch `feat-a`; `b1` is `feat-b`, stacked on `a2`. */
const STACK = graphOf(
  [commit('b1', ['a2']), commit('a2', ['a1']), commit('a1', ['base']), commit('base', [], true)],
  [tip('feat-b', 'b1'), tip('feat-a', 'a2')]
)

function targetOf(project: DiscussionProject, graph: ProjectGraph, hash: string): DiscussionTarget {
  const resolution = resolveDiscussion(project, graph, hash)
  if (!resolution.ok) throw new Error(`rejected: ${resolution.rejection}`)
  return resolution.target
}

describe('resolveDiscussion', () => {
  it('starts in the worktree of the branch', () => {
    const project = projectOf({ worktrees: [{ path: '/dev/app-wt/a', branch: 'feat-a', missing: false }] })
    expect(targetOf(project, STACK, 'a2')).toEqual({
      hash: 'a2',
      branch: 'feat-a',
      folder: '/dev/app-wt/a',
      folderKind: 'worktree'
    })
  })

  it('starts in the main checkout when the branch is checked out there', () => {
    const project = projectOf({ mainCheckout: { path: '/dev/app', branch: 'feat-a' } })
    expect(targetOf(project, STACK, 'a1')).toMatchObject({ folder: '/dev/app', folderKind: 'main-checkout' })
  })

  it('starts in the main checkout, and says so, when the branch is checked out nowhere', () => {
    expect(targetOf(projectOf(), STACK, 'a1')).toMatchObject({
      branch: 'feat-a',
      folder: '/dev/app',
      folderKind: 'branch-not-checked-out'
    })
  })

  it('does not start in a worktree that is gone', () => {
    const project = projectOf({ worktrees: [{ path: '/dev/app-wt/a', branch: 'feat-a', missing: true }] })
    expect(targetOf(project, STACK, 'a2')).toMatchObject({ folder: '/dev/app', folderKind: 'branch-not-checked-out' })
  })

  it('gives a commit of a stack to the nearest branch above it', () => {
    expect(targetOf(projectOf(), STACK, 'a1').branch).toBe('feat-a')
    expect(targetOf(projectOf(), STACK, 'a2').branch).toBe('feat-a')
    expect(targetOf(projectOf(), STACK, 'b1').branch).toBe('feat-b')
  })

  it('follows every parent of a merge commit', () => {
    const merged = graphOf(
      [commit('m', ['x1', 'side']), commit('x1', ['base']), commit('side', ['base']), commit('base', [], true)],
      [tip('feat-x', 'm')]
    )
    expect(targetOf(projectOf(), merged, 'side').branch).toBe('feat-x')
  })

  it('starts in the worktree of a detached HEAD, with no branch', () => {
    const detached = graphOf([commit('d1', ['base']), commit('base', [], true)], [tip('/dev/app-wt/d', 'd1', 'detached-worktree')])
    const project = projectOf({ worktrees: [{ path: '/dev/app-wt/d', branch: null, missing: false }] })
    expect(targetOf(project, detached, 'd1')).toEqual({
      hash: 'd1',
      branch: null,
      folder: '/dev/app-wt/d',
      folderKind: 'detached-worktree'
    })
    expect(resolveDiscussion(projectOf(), detached, 'd1')).toEqual({ ok: false, rejection: 'worktree-gone' })
  })

  it('prefers a branch to a detached worktree on the same commit', () => {
    const both = graphOf(
      [commit('c1', ['base']), commit('base', [], true)],
      [tip('/dev/app-wt/d', 'c1', 'detached-worktree'), tip('feat-c', 'c1')]
    )
    expect(targetOf(projectOf(), both, 'c1').branch).toBe('feat-c')
  })

  it('rejects a fork point, an unknown commit and a commit under no tip', () => {
    expect(resolveDiscussion(projectOf(), STACK, 'base')).toEqual({ ok: false, rejection: 'fork-point' })
    expect(resolveDiscussion(projectOf(), STACK, 'nope')).toEqual({ ok: false, rejection: 'unknown-commit' })
    const orphan = graphOf([commit('o1', ['base']), commit('base', [], true)], [])
    expect(resolveDiscussion(projectOf(), orphan, 'o1')).toEqual({ ok: false, rejection: 'no-tip' })
  })

  it('rejects a branch or a folder whose name a prompt cannot carry', () => {
    for (const name of ['feat`x`', "feat'x", 'feat"x', '-feat', 'feat$(x)']) {
      const graph = graphOf([commit('c1', ['base']), commit('base', [], true)], [tip(name, 'c1')])
      expect(resolveDiscussion(projectOf(), graph, 'c1')).toEqual({ ok: false, rejection: 'unsafe-name' })
    }
    for (const path of ['/dev/a`b', '/dev/a\nb']) {
      const project = projectOf({ worktrees: [{ path, branch: 'feat-a', missing: false }] })
      expect(resolveDiscussion(project, STACK, 'a2')).toEqual({ ok: false, rejection: 'unsafe-name' })
    }
  })

  it('accepts the branch names in use and a folder with spaces', () => {
    for (const name of ['feat/ABC-123_x', 'release/2.4', 'user@fix+1']) {
      const graph = graphOf([commit('c1', ['base']), commit('base', [], true)], [tip(name, 'c1')])
      expect(targetOf(projectOf(), graph, 'c1').branch).toBe(name)
    }
    const project = projectOf({ worktrees: [{ path: '/dev/00 - new projects/app', branch: 'feat-a', missing: false }] })
    expect(targetOf(project, STACK, 'a2').folder).toBe('/dev/00 - new projects/app')
  })
})

describe('discussionPrompt', () => {
  const target: DiscussionTarget = { hash: 'a2', branch: 'feat-a', folder: '/dev/app-wt/a', folderKind: 'worktree' }

  it('names the branch, the commit, the folder and the long-lived branches', () => {
    const prompt = discussionPrompt({ origin: GITLAB, longLivedBranches: ['origin/main', 'origin/develop'] }, target)
    expect(prompt).toContain('merge the branch `feat-a` and close it')
    expect(prompt).toContain('commit a2.')
    expect(prompt).toContain('that origin/main, origin/develop do not')
    expect(prompt).toContain('checkout at `/dev/app-wt/a`')
    expect(prompt).toContain('wait for my answer')
    expect(prompt).not.toContain('not checked out')
  })

  it.each([
    ['git@gitlab.example.com:acme/app.git', '- its merge request, if there is one (use glab).'],
    ['https://github.com/alex/app.git', '- its pull request, if there is one (use gh).'],
    ['git@code.example.com:acme/app.git', '- its merge request or pull request, if there is one.'],
    ['/srv/git/app.git', '- its merge request or pull request, if there is one.']
  ])('names what to read and the tool by the forge of %s', (origin, line) => {
    const prompt = discussionPrompt(projectOf({ origin }), target)
    expect(prompt).toContain(`- the working tree of the checkout at \`/dev/app-wt/a\`;\n${line}\n\nThen tell me`)
    expect(prompt).not.toContain(origin)
  })

  it('asks for no merge request without a remote, and ends the list there', () => {
    const prompt = discussionPrompt(projectOf({ origin: null }), target)
    expect(prompt).toContain('- the working tree of the checkout at `/dev/app-wt/a`.\n\nThen tell me')
    expect(prompt).not.toMatch(/merge request|pull request|glab|use gh/)
  })

  it('never holds a commit subject', () => {
    expect(discussionPrompt(projectOf(), targetOf(projectOf(), STACK, 'a2'))).not.toContain('subject of')
  })

  it('leaves out a long-lived name it cannot carry, and all of them when none is left', () => {
    expect(discussionPrompt(projectOf({ longLivedBranches: ['origin/main', 'origin/`x`'] }), target)).toContain('that origin/main do not')
    expect(discussionPrompt(projectOf({ longLivedBranches: [] }), target)).toContain('that the long-lived branches do not')
  })

  it('tells Claude not to switch branch when the branch is checked out nowhere', () => {
    const prompt = discussionPrompt(projectOf(), { ...target, folder: '/dev/app', folderKind: 'branch-not-checked-out' })
    expect(prompt).toContain('Do not switch branch here; ask me before creating a worktree.')
  })

  it('speaks of the worktree for a detached HEAD', () => {
    const prompt = discussionPrompt(projectOf(), { hash: 'd1', branch: null, folder: '/dev/app-wt/d', folderKind: 'detached-worktree' })
    expect(prompt).toContain('merge the detached HEAD of the worktree at `/dev/app-wt/d` and close it')
  })
})
