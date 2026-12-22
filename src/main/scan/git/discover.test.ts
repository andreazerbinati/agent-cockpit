import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { discoverPerimeter, discoverProjects } from './discover'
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

  it('finds main repositories, sorted, with the default depth and skipped names', async () => {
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

describe('discoverPerimeter', () => {
  let root: string
  const at = (...parts: string[]): string => join(root, ...parts)

  beforeAll(() => {
    root = makeTempDir('cockpit-perimeter-')
    mkdirSync(at('work', 'z', '.git'), { recursive: true })
    mkdirSync(at('work', 'group', 'b', '.git'), { recursive: true })
    mkdirSync(at('work', 'skipped', 's', '.git'), { recursive: true })
    mkdirSync(at('home', 'a', '.git'), { recursive: true })
    mkdirSync(at('home', 'skipped', 't', '.git'), { recursive: true })
    writeFileSync(at('file'), '')
    symlinkSync(at('home'), at('link'))
    symlinkSync(at('nowhere'), at('dangling'))
  })
  afterAll(() => removeDir(root))

  const exclude = ['skipped']

  it('finds the projects of every folder, sorted, and keeps the order of the folders', async () => {
    expect(await discoverPerimeter([at('work'), at('home')], { exclude })).toEqual({
      projects: [at('home', 'a'), at('work', 'group', 'b'), at('work', 'z')],
      folders: [
        { path: at('work'), found: true },
        { path: at('home'), found: true }
      ]
    })
  })

  it('applies the options to each folder', async () => {
    const folders = [at('work'), at('home')]
    const all = await discoverPerimeter(folders, { exclude: [] })
    expect(all.projects).toContain(at('work', 'skipped', 's'))
    expect(all.projects).toContain(at('home', 'skipped', 't'))
    const shallow = await discoverPerimeter(folders, { maxDepth: 1 })
    expect(shallow.projects).toEqual([at('home', 'a'), at('work', 'z')])
  })

  it('reports a folder that is missing, a file or a dangling link, and still reads the others', async () => {
    const folders = [at('missing'), at('file'), at('dangling'), at('home')]
    expect(await discoverPerimeter(folders, { exclude })).toEqual({
      projects: [at('home', 'a')],
      folders: [
        { path: at('missing'), found: false },
        { path: at('file'), found: false },
        { path: at('dangling'), found: false },
        { path: at('home'), found: true }
      ]
    })
  })

  it('finds a folder that is a link to a directory', async () => {
    expect(await discoverPerimeter([at('link')], { exclude })).toEqual({
      projects: [at('link', 'a')],
      folders: [{ path: at('link'), found: true }]
    })
  })

  it('lists a project once when a folder is inside another one', async () => {
    const result = await discoverPerimeter([at('work'), at('work', 'group')], { exclude })
    expect(result.projects).toEqual([at('work', 'group', 'b'), at('work', 'z')])
    expect(result.folders).toHaveLength(2)
  })

  it('lists a project once when the same folder is given twice', async () => {
    const result = await discoverPerimeter([at('home'), at('home')], { exclude })
    expect(result.projects).toEqual([at('home', 'a')])
    expect(result.folders).toEqual([
      { path: at('home'), found: true },
      { path: at('home'), found: true }
    ])
  })

  it('gives nothing for no folders', async () => {
    expect(await discoverPerimeter([])).toEqual({ projects: [], folders: [] })
  })
})
