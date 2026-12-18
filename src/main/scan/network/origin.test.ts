import { describe, expect, it } from 'vitest'
import { parseOrigin } from './index'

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
