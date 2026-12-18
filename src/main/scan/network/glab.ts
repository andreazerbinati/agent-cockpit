import { execFile } from 'node:child_process'

/** Result of one allowed glab call. `code` is a short stable identifier. */
export type GlabResult =
  { ok: true; stdout: string } | { ok: false; code: GlabErrorCode; message: string }

export type GlabErrorCode = 'glab-rejected' | 'glab-missing' | 'glab-timeout' | 'glab-failed'

export interface Glab {
  /** GET of one merge request listing page of one project. The only call this runner can make. */
  api(hostname: string, endpoint: string): Promise<GlabResult>
}

export const PAGE_TIMEOUT_MS = 90_000
const MAX_BUFFER = 64 * 1024 * 1024

const HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/
const ENDPOINT = /^projects\/[A-Za-z0-9._~%-]+\/merge_requests\?[A-Za-z0-9_=&.%-]*$/

export class GlabRejectedError extends Error {}

/**
 * The closed allowlist. Accepts exactly `api --hostname <host> <endpoint>` where the endpoint is a
 * GET listing of merge requests of one url-encoded project path. Anything else throws.
 */
export function assertAllowedGlabArgs(args: readonly string[]): void {
  const [api, flag, hostname, endpoint, ...rest] = args
  if (
    args.length !== 4 ||
    rest.length > 0 ||
    api !== 'api' ||
    flag !== '--hostname' ||
    hostname === undefined ||
    endpoint === undefined ||
    !HOSTNAME.test(hostname) ||
    !ENDPOINT.test(endpoint) ||
    endpoint.includes('..') ||
    /%2e/i.test(endpoint.split('?')[0] ?? '')
  ) {
    throw new GlabRejectedError('glab arguments are not on the allowlist')
  }
}

export function sanitizeMessage(text: string): string {
  const firstLine = text.split('\n').find((line) => line.trim() !== '') ?? ''
  return firstLine
    .replace(/glpat-\S+/g, '[redacted]')
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .trim()
    .slice(0, 160)
}

/** Variables that would make glab use a token of the parent process instead of its own saved login. */
export const GLAB_TOKEN_VARIABLES: readonly string[] = ['GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN']

/** The environment of glab: that of the parent, without tokens; glab uses the login it saved. */
export function glabEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(base)) {
    if (!GLAB_TOKEN_VARIABLES.includes(name.toUpperCase())) env[name] = value
  }
  return { ...env, GLAB_NO_PROMPT: '1', GLAB_CHECK_UPDATE: 'false', NO_COLOR: '1' }
}

export function createGlab(binaryPath: string): Glab {
  return {
    api(hostname, endpoint) {
      const args = ['api', '--hostname', hostname, endpoint]
      try {
        assertAllowedGlabArgs(args)
      } catch (error) {
        return Promise.resolve({
          ok: false,
          code: 'glab-rejected',
          message: error instanceof Error ? error.message : 'rejected',
        })
      }
      return new Promise<GlabResult>((resolve) => {
        execFile(
          binaryPath,
          args,
          {
            timeout: PAGE_TIMEOUT_MS,
            maxBuffer: MAX_BUFFER,
            windowsHide: true,
            env: glabEnvironment(process.env),
          },
          (error, stdout, stderr) => {
            if (!error) {
              resolve({ ok: true, stdout })
              return
            }
            const failure = error as NodeJS.ErrnoException & {
              killed?: boolean
            }
            if (failure.code === 'ENOENT') {
              resolve({
                ok: false,
                code: 'glab-missing',
                message: 'glab binary not found',
              })
            } else if (failure.killed === true) {
              resolve({
                ok: false,
                code: 'glab-timeout',
                message: 'glab timed out',
              })
            } else {
              resolve({
                ok: false,
                code: 'glab-failed',
                message: sanitizeMessage(stderr) || 'glab failed',
              })
            }
          },
        )
      })
    },
  }
}
