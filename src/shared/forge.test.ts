import { describe, expect, it } from 'vitest'
import { forgeOf, parseOrigin } from './forge'

describe('parseOrigin', () => {
  it('parses scp-style ssh remotes with nested groups', () => {
    expect(parseOrigin('git@gitlab.example.com:group/sub/project.git')).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'group/sub/project',
    })
  })
  it('parses ssh:// remotes with a port', () => {
    expect(parseOrigin('ssh://git@gitlab.example.com:2222/group/project.git')).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'group/project',
    })
  })
  it('parses https remotes with and without credentials and .git', () => {
    expect(parseOrigin('https://gitlab.example.com/group/project.git')).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'group/project',
    })
    expect(parseOrigin('https://user@gitlab.example.com/group/sub/project')).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'group/sub/project',
    })
  })
  it.each([
    '',
    'garbage',
    '/local/path/repo',
    'file:///a/b',
    'https://gitlab.example.com',
    'ftp://h/a/b',
    'git@host:project',
    'https://h/a/../b',
  ])('returns null for %j', (value) => {
    expect(parseOrigin(value)).toBeNull()
  })
})

describe('forgeOf', () => {
  it.each([
    'git@github.com:owner/repo.git',
    'https://github.com/owner/repo',
    'ssh://git@github.com:22/owner/repo.git',
    'https://GitHub.com/owner/repo',
  ])('gives github for %j', (origin) => {
    expect(forgeOf(origin)).toBe('github')
  })
  it.each([
    'git@gitlab.com:group/project.git',
    'ssh://git@gitlab.example.com:2222/group/sub/project.git',
    'https://code.gitlab.example.org/group/project',
  ])('gives gitlab for %j', (origin) => {
    expect(forgeOf(origin)).toBe('gitlab')
  })
  it.each([
    null,
    '',
    'garbage',
    '/local/path/repo',
    'git@github.example.com:owner/repo.git',
    'https://notgithub.com/owner/repo',
    'https://github.com.example.org/owner/repo',
    'https://bitbucket.org/owner/repo',
    'https://example.com/gitlab/project',
  ])('knows no forge for %j', (origin) => {
    expect(forgeOf(origin)).toBeNull()
  })
})
