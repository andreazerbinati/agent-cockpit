import { describe, expect, it, vi } from 'vitest'
import { createCockpit, type CockpitDeps } from './cockpit'
import { createDefaultCockpit } from './compose'
import { join } from 'node:path'

// Only the wiring is checked here, so the service and the readers are not run.
vi.mock('./cockpit', () => ({ createCockpit: vi.fn(), systemTimers: {} }))
vi.mock('../scan/git', () => ({
  createGit: vi.fn(() => 'runner'),
  countCommitsBetween: vi.fn(),
  countLostCommits: vi.fn(),
  deleteBranchAt: vi.fn(),
  discoverPerimeter: vi.fn(),
  readProjectFacts: vi.fn(),
  readProjectGraph: vi.fn(),
  countCommitsLostWith: vi.fn(),
  readWorktreeState: vi.fn(),
  removeWorktreeAt: vi.fn()
}))
vi.mock('../scan/classify', () => ({ classifyProject: vi.fn() }))
vi.mock('../references', () => ({ createReferenceStore: vi.fn(() => 'references') }))

describe('createDefaultCockpit', () => {
  it('passes the branch rules and the marks on to the reader of the facts and to the classes', async () => {
    const { readProjectFacts } = await import('../scan/git')
    const { classifyProject } = await import('../scan/classify')
    createDefaultCockpit({
      gitPath: '/usr/bin/git',
      glabPath: null,
      ghPath: null,
      settings: { load: () => Promise.reject(new Error('not called')) },
      storeDirectory: '/store',
      isOnline: () => true,
      emit: () => undefined
    })
    const deps = vi.mocked(createCockpit).mock.calls[0]![0] as CockpitDeps
    const rules = { longLivedNames: ['trunk'], longLivedPrefixes: ['rel-'], staleDays: 30, recentDays: 1 }
    const facts = {} as Parameters<CockpitDeps['classify']>[0]

    await deps.git!.readFacts('/dev/a', null, 7, rules)
    expect(readProjectFacts).toHaveBeenCalledWith('runner', '/dev/a', null, 7, rules)
    const marks = new Map()
    deps.classify(facts, 7, rules, marks)
    expect(classifyProject).toHaveBeenCalledWith(facts, 7, rules, marks)

    const { createReferenceStore } = await import('../references')
    expect(createReferenceStore).toHaveBeenCalledWith(join('/store', 'references.json'))
    expect(deps.referenceStore).toBe('references')
  })
})
