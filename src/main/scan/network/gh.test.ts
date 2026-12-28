import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertAllowedGhArgs, createGh, ghEnvironment } from './index'
import { sanitizeGhMessage } from './gh'

const ISSUES = 'repos/owner/repo/issues?state=open&per_page=100&sort=updated&direction=desc&page=1'
const PULLS = 'repos/owner/repo/pulls?state=all&per_page=100&sort=updated&direction=desc&page=1'
const good = ['api', '--hostname', 'github.com', '--method', 'GET', ISSUES]
const withEndpoint = (endpoint: string): string[] => [...good.slice(0, 5), endpoint]

describe('gh allowlist', () => {
  it('accepts the issue listing of one repository', () => {
    expect(() => assertAllowedGhArgs(good)).not.toThrow()
  })
  it('accepts the pull request listing of one repository', () => {
    expect(() => assertAllowedGhArgs(withEndpoint(PULLS))).not.toThrow()
  })
  it('accepts the repository itself', () => {
    expect(() => assertAllowedGhArgs(withEndpoint('repos/owner/repo.name_1-x'))).not.toThrow()
  })
  it.each([
    ['other method', ['api', '--hostname', 'github.com', '--method', 'DELETE', ISSUES]],
    ['lowercase method', ['api', '--hostname', 'github.com', '--method', 'get', ISSUES]],
    ['no method', ['api', '--hostname', 'github.com', ISSUES]],
    ['short method flag', ['api', '--hostname', 'github.com', '-X', 'GET', ISSUES]],
    ['raw field', [...good, '-f', 'a=b']],
    ['field', [...good, '-F', 'a=b']],
    ['paginate', [...good, '--paginate']],
    ['input', [...good, '--input', '/etc/passwd']],
    ['other subcommand', ['issue', 'list']],
    ['user endpoint', withEndpoint('user')],
    ['graphql', withEndpoint('graphql')],
    ['one issue', withEndpoint('repos/owner/repo/issues/3')],
    ['issue comments', withEndpoint('repos/owner/repo/issues/3/comments?page=1')],
    ['issues without query', withEndpoint('repos/owner/repo/issues')],
    ['one pull request', withEndpoint('repos/owner/repo/pulls/12')],
    ['one pull request with a query', withEndpoint('repos/owner/repo/pulls/12?page=1')],
    ['pull request files', withEndpoint('repos/owner/repo/pulls/12/files')],
    ['pull request files with a query', withEndpoint('repos/owner/repo/pulls/12/files?page=1')],
    ['merge of a pull request', withEndpoint('repos/owner/repo/pulls/12/merge')],
    ['comments of all pull requests', withEndpoint('repos/owner/repo/pulls/comments?page=1')],
    ['pull requests without query', withEndpoint('repos/owner/repo/pulls')],
    ['pull requests with trailing slash', withEndpoint('repos/owner/repo/pulls/?state=all')],
    ['path inside the pull request query', withEndpoint('repos/owner/repo/pulls?x=1/../../user')],
    ['new pull request', ['api', '--hostname', 'github.com', '--method', 'POST', PULLS]],
    ['field on pull requests', [...withEndpoint(PULLS), '-f', 'title=x']],
    ['pull requests of no repository', withEndpoint('repos/owner/pulls?state=all')],
    ['pull requests with traversal', withEndpoint('repos/owner/../pulls?state=all')],
    ['repository with query', withEndpoint('repos/owner/repo?x=1')],
    ['repository with trailing slash', withEndpoint('repos/owner/repo/')],
    ['owner only', withEndpoint('repos/owner')],
    ['traversal', withEndpoint('repos/../repo/issues?page=1')],
    ['dot segment', withEndpoint('repos/owner/./issues?page=1')],
    ['placeholder', withEndpoint('repos/{owner}/{repo}/issues?page=1')],
    ['encoded segment', withEndpoint('repos/owner/re%2Fpo/issues?page=1')],
    ['leading slash', withEndpoint(`/${ISSUES}`)],
    ['flag as hostname', ['api', '--hostname', '--input', '--method', 'GET', ISSUES]],
    ['hostname with path', ['api', '--hostname', 'h/x', '--method', 'GET', ISSUES]],
    ['no hostname', ['api', '--method', 'GET', ISSUES]],
    ['endpoint first', ['api', ISSUES, '--hostname', 'github.com', '--method', 'GET']],
    ['empty', []]
  ])('rejects %s', (_name, args) => {
    expect(() => assertAllowedGhArgs(args)).toThrow()
  })

  it('the runner returns gh-rejected without spawning for a bad endpoint', async () => {
    const gh = createGh('/nonexistent/gh')
    expect(await gh.api('github.com', 'user')).toMatchObject({ ok: false, code: 'gh-rejected' })
  })
  it('reports a missing binary', async () => {
    const gh = createGh('/nonexistent/gh')
    expect(await gh.api('github.com', ISSUES)).toMatchObject({ ok: false, code: 'gh-missing' })
  })
})

describe('gh failures', () => {
  it('keeps the first line of the error and no token', () => {
    expect(sanitizeGhMessage('\ngh: Not Found (HTTP 404)\nsecond line\n')).toBe('gh: Not Found (HTTP 404)')
    expect(sanitizeGhMessage('bad token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here')).toBe(
      'bad token [redacted] here'
    )
    expect(sanitizeGhMessage('bad token github_pat_11ABCDEFG0_abcdefghij here')).toBe('bad token [redacted] here')
    expect(sanitizeGhMessage('x'.repeat(400))).toHaveLength(10)
  })

  it('reports what gh printed when it fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cockpit-gh-'))
    try {
      const script = join(dir, 'fake-gh')
      writeFileSync(script, '#!/bin/sh\necho "gh: Not Found (HTTP 404)" >&2\nexit 1\n')
      chmodSync(script, 0o755)
      expect(await createGh(script).api('github.com', ISSUES)).toEqual({
        ok: false,
        code: 'gh-failed',
        message: 'gh: Not Found (HTTP 404)'
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('gh environment', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('drops the tokens of the parent and keeps the rest', () => {
    const env = ghEnvironment({
      PATH: '/x',
      HOME: '/home/x',
      GH_TOKEN: 'a',
      GITHUB_TOKEN: 'b',
      GH_ENTERPRISE_TOKEN: 'c',
      GITHUB_ENTERPRISE_TOKEN: 'd',
      gh_token: 'e',
      GH_CONFIG_DIR: '/config'
    })
    expect(Object.keys(env).sort()).toEqual(
      ['GH_CONFIG_DIR', 'GH_NO_UPDATE_NOTIFIER', 'GH_PROMPT_DISABLED', 'HOME', 'NO_COLOR', 'PATH'].sort()
    )
    expect(env).toMatchObject({ GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', PATH: '/x' })
  })

  it('starts gh without the tokens of the process and with the fixed arguments', async () => {
    vi.stubEnv('GH_TOKEN', 'token-one')
    vi.stubEnv('GITHUB_TOKEN', 'token-two')
    vi.stubEnv('COCKPIT_TEST_KEPT', 'kept')
    const dir = mkdtempSync(join(tmpdir(), 'cockpit-gh-'))
    try {
      const script = join(dir, 'fake-gh')
      writeFileSync(script, '#!/bin/sh\necho "ARGS=$*"\nenv\n')
      chmodSync(script, 0o755)
      const result = await createGh(script).api('github.com', 'repos/owner/repo')
      expect(result.ok).toBe(true)
      const printed = result.ok ? result.stdout : ''
      expect(printed).toContain('ARGS=api --hostname github.com --method GET repos/owner/repo\n')
      expect(printed).toContain('COCKPIT_TEST_KEPT=kept')
      expect(printed).toContain('GH_PROMPT_DISABLED=1')
      expect(printed).not.toMatch(/GH_TOKEN|GITHUB_TOKEN|token-(one|two)/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
