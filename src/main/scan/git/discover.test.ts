import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { discoverProjects } from './discover'
import { makeTempDir, removeDir } from './testRepos'

describe('discoverProjects', () => {
  let root: string
  const dir = (...parts: string[]): string => {
    const p = join(root, ...parts)
    mkdirSync(p, { recursive: true })
    return p
  }

  beforeAll(() => {
    root = makeTempDir('cockpit-discover-')
    dir('a', '.git')
    dir('group', 'b', '.git')
    dir('group', 'b', 'nested', '.git') // inside a project: not descended
    dir('group', 'c', '.git')
    dir('archive', 'old', '.git') // excluded
    dir('node_modules', 'pkg', '.git') // excluded
    dir('.hidden', 'h', '.git') // dot folder
    dir('d1', 'd2', 'd3', 'd4', 'd5', '.git') // project at depth 5 (d5 is the 6th level, below)
    dir('l1', 'l2', 'l3', 'l4', 'l5', 'l6', '.git') // too deep
    const worktree = dir('wt')
    writeFileSync(join(worktree, '.git'), 'gitdir: /elsewhere\n')
    dir('wt', 'sub', '.git') // below a `.git` file: not descended
    const real = dir('real')
    symlinkSync(real, join(root, 'link')) // symlinks to folders are not followed
  })
  afterAll(() => removeDir(root))

  it('finds main repositories, sorted, with the defaults of tidy.py', async () => {
    const found = await discoverProjects(root)
    expect(found).toEqual(
      [
        join(root, 'a'),
        join(root, 'd1', 'd2', 'd3', 'd4', 'd5'),
        join(root, 'group', 'b'),
        join(root, 'group', 'c')
      ].sort()
    )
  })

  it('honours maxDepth: a project at the maximum depth is found, its children are not read', async () => {
    const found = await discoverProjects(root, { maxDepth: 2 })
    expect(found).toEqual([join(root, 'a'), join(root, 'group', 'b'), join(root, 'group', 'c')])
    const shallow = await discoverProjects(root, { maxDepth: 1 })
    expect(shallow).toEqual([join(root, 'a')])
  })

  it('honours exclude', async () => {
    const found = await discoverProjects(root, { exclude: ['group'] })
    expect(found).toContain(join(root, 'a'))
    expect(found).not.toContain(join(root, 'group', 'b'))
  })

  it('returns nothing for a missing folder', async () => {
    expect(await discoverProjects(join(root, 'missing'))).toEqual([])
  })

  it('treats the root itself as a project when it has a .git folder', async () => {
    expect(await discoverProjects(join(root, 'a'))).toEqual([join(root, 'a')])
  })
})
