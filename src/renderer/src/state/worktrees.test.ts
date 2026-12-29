import { describe, expect, it } from 'vitest'
import type { ItemClass, Snapshot } from '@shared/model'
import { makeSession, makeTree, makeWorktree, verdict } from '../mock/factories'
import { P, testSnapshot } from '../test/fixtures'
import { filterWorktrees, listWorktrees } from './worktrees'

const CLASSES: ItemClass[] = ['pending', 'review', 'safe', 'keep']

function snapshot(): Snapshot {
  const base = testSnapshot()
  const at = (path: string, cls: ItemClass, modified = 0, ops: 'rebase'[] = []) =>
    makeWorktree({ path, detached: true, tree: makeTree({ modified, ops }), verdict: verdict(cls, 'x') })
  return {
    ...base,
    projects: base.projects.map((p) => ({
      ...p,
      worktrees:
        p.id === P.alpha
          ? [at('/w/keep', 'keep', 1), at('/w/safe', 'safe'), at('/w/b', 'pending', 2), at('/w/a', 'pending', 0, ['rebase'])]
          : p.id === P.bravo
            ? [at('/w/other', 'review', 3)]
            : []
    })),
    sessions: [makeSession({ id: 'local_1', cwd: '/w/safe/src', state: 'running' })]
  }
}

const paths = (rows: { worktree: { path: string } }[]): string[] => rows.map((row) => row.worktree.path)

describe('listWorktrees', () => {
  it('sorts by project, class and path', () => {
    expect(paths(listWorktrees(snapshot()))).toEqual(['/w/a', '/w/b', '/w/safe', '/w/keep', '/w/other'])
  })

  it('ties a session to the worktree its folder is inside, and protects that one', () => {
    const rows = listWorktrees(snapshot())
    const safe = rows.find((row) => row.worktree.path === '/w/safe')
    expect(safe?.sessions.map((s) => s.id)).toEqual(['local_1'])
    expect(safe?.protection).toBe('a session is running in it')
    expect(rows.filter((row) => row.protection !== null)).toHaveLength(1)
  })
})

describe('filterWorktrees', () => {
  const all = listWorktrees(snapshot())

  it('counts the classes that the project and the dirty filter leave', () => {
    const view = filterWorktrees(all, { projectId: P.alpha, classes: new Set(['safe']), dirtyOnly: false })
    expect(paths(view.rows)).toEqual(['/w/safe'])
    expect(view.classCounts).toEqual({ pending: 2, review: 0, safe: 1, keep: 1 })
    expect(view.dirtyCount).toBe(0)
  })

  it('takes as dirty the files that changed, not an operation in progress, as the overview does', () => {
    const view = filterWorktrees(all, { projectId: null, classes: new Set(CLASSES), dirtyOnly: true })
    expect(paths(view.rows)).toEqual(['/w/b', '/w/keep', '/w/other'])
    expect(view.dirtyCount).toBe(3)
  })
})
