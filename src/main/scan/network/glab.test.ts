import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertAllowedGlabArgs, createGlab, glabEnvironment } from './index'

const good = [
  'api',
  '--hostname',
  'gitlab.example.com',
  'projects/group%2Fproject/merge_requests?state=all&per_page=100&order_by=updated_at&page=1',
]

describe('glab allowlist', () => {
  it('accepts the merge request listing', () => {
    expect(() => assertAllowedGlabArgs(good)).not.toThrow()
  })
  it.each([
    ['method flag', [...good, '--method', 'DELETE']],
    ['short method flag', [...good, '-X', 'POST']],
    ['raw field', [...good, '-f', 'a=b']],
    ['field', [...good, '-F', 'a=b']],
    ['paginate', [...good, '--paginate']],
    ['other subcommand', ['mr', 'list']],
    ['user endpoint', ['api', '--hostname', 'h.example.com', 'user']],
    ['other project endpoint', ['api', '--hostname', 'h.example.com', 'projects/a%2Fb/issues?x=1']],
    [
      'merge request write path',
      ['api', '--hostname', 'h.example.com', 'projects/a%2Fb/merge_requests/3/merge?x=1'],
    ],
    [
      'endpoint without query',
      ['api', '--hostname', 'h.example.com', 'projects/a%2Fb/merge_requests'],
    ],
    ['traversal', ['api', '--hostname', 'h.example.com', 'projects/%2e%2e/merge_requests?a=1']],
    ['flag as hostname', ['api', '--hostname', '--input', good[3]]],
    ['hostname with path', ['api', '--hostname', 'h/x', good[3]]],
    ['no hostname', ['api', good[3]]],
    ['endpoint first', ['api', good[3], '--hostname', 'h.example.com']],
    ['empty', []],
  ])('rejects %s', (_name, args) => {
    expect(() => assertAllowedGlabArgs(args as string[])).toThrow()
  })

  it('the runner returns glab-rejected without spawning for a bad endpoint', async () => {
    const glab = createGlab('/nonexistent/glab')
    expect(await glab.api('h.example.com', 'user')).toMatchObject({
      ok: false,
      code: 'glab-rejected',
    })
  })
  it('reports a missing binary', async () => {
    const glab = createGlab('/nonexistent/glab')
    expect(await glab.api('h.example.com', 'projects/a%2Fb/merge_requests?page=1')).toMatchObject({
      ok: false,
      code: 'glab-missing',
    })
  })
})

describe('glab environment', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('drops the tokens of the parent and keeps the rest', () => {
    const env = glabEnvironment({
      PATH: '/x',
      HOME: '/home/x',
      GITLAB_TOKEN: 'a',
      GITLAB_ACCESS_TOKEN: 'b',
      OAUTH_TOKEN: 'c',
      gitlab_token: 'd',
      GITLAB_HOST: 'gitlab.example.com'
    })
    expect(Object.keys(env).sort()).toEqual(
      ['GITLAB_HOST', 'GLAB_CHECK_UPDATE', 'GLAB_NO_PROMPT', 'HOME', 'NO_COLOR', 'PATH'].sort()
    )
    expect(env).toMatchObject({ GLAB_NO_PROMPT: '1', GLAB_CHECK_UPDATE: 'false', NO_COLOR: '1', PATH: '/x' })
  })

  it('starts glab without the tokens of the process', async () => {
    vi.stubEnv('GITLAB_TOKEN', 'token-one')
    vi.stubEnv('GITLAB_ACCESS_TOKEN', 'token-two')
    vi.stubEnv('OAUTH_TOKEN', 'token-three')
    vi.stubEnv('COCKPIT_TEST_KEPT', 'kept')
    const dir = mkdtempSync(join(tmpdir(), 'cockpit-glab-'))
    try {
      const script = join(dir, 'fake-glab')
      writeFileSync(script, '#!/bin/sh\nenv\n')
      chmodSync(script, 0o755)
      const result = await createGlab(script).api('gitlab.example.com', 'projects/g%2Fp/merge_requests?page=1')
      expect(result.ok).toBe(true)
      const printed = result.ok ? result.stdout : ''
      expect(printed).toContain('COCKPIT_TEST_KEPT=kept')
      expect(printed).toContain('GLAB_NO_PROMPT=1')
      expect(printed).not.toMatch(/GITLAB_TOKEN|GITLAB_ACCESS_TOKEN|OAUTH_TOKEN|token-(one|two|three)/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
