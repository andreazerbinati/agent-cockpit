import { execFile } from 'node:child_process'

/** Result of one allowed gh call. `code` is a short stable identifier. */
export type GhResult = { ok: true; stdout: string } | { ok: false; code: GhErrorCode; message: string }

export type GhErrorCode = 'gh-rejected' | 'gh-missing' | 'gh-timeout' | 'gh-failed'

export interface Gh {
  /** GET of one repository, or of one page of its issues or pull requests. The only calls this runner can make. */
  api(hostname: string, endpoint: string): Promise<GhResult>
}

export const PAGE_TIMEOUT_MS = 90_000
const MAX_BUFFER = 64 * 1024 * 1024

const HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/
/** `repos/<owner>/<repo>`, then nothing, `/issues?<query>` or `/pulls?<query>`. */
const ENDPOINT = /^repos\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)(?:\/(?:issues|pulls)\?[A-Za-z0-9_=&.%-]*)?$/

export class GhRejectedError extends Error {}

/**
 * The closed allowlist. Accepts exactly `api --hostname <host> --method GET <endpoint>` where the
 * endpoint is one repository, a listing of its issues or a listing of its pull requests. Anything
 * else throws.
 */
export function assertAllowedGhArgs(args: readonly string[]): void {
  const [api, hostFlag, hostname, methodFlag, method, endpoint] = args
  const parts = endpoint === undefined ? null : ENDPOINT.exec(endpoint)
  if (
    args.length !== 6 ||
    api !== 'api' ||
    hostFlag !== '--hostname' ||
    hostname === undefined ||
    !HOSTNAME.test(hostname) ||
    methodFlag !== '--method' ||
    method !== 'GET' ||
    parts === null ||
    [parts[1], parts[2]].some((segment) => segment === '.' || segment === '..')
  ) {
    throw new GhRejectedError('gh arguments are not on the allowlist')
  }
}

/** First line that says something, without tokens, at most 160 characters. */
export function sanitizeGhMessage(text: string): string {
  const firstLine = text.split('\n').find((line) => line.trim() !== '') ?? ''
  return firstLine
    .replace(/\b(?:gh[a-z]_|github_pat_)\S+/g, '[redacted]')
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .trim()
    .slice(0, 160)
}

/** Variables that would make gh use a token of the parent process instead of its own saved login. */
export const GH_TOKEN_VARIABLES: readonly string[] = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN'
]

/** The environment of gh: that of the parent, without tokens; gh uses the login it saved. */
export function ghEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(base)) {
    if (!GH_TOKEN_VARIABLES.includes(name.toUpperCase())) env[name] = value
  }
  return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
}

export function createGh(binaryPath: string): Gh {
  return {
    api(hostname, endpoint) {
      const args = ['api', '--hostname', hostname, '--method', 'GET', endpoint]
      try {
        assertAllowedGhArgs(args)
      } catch (error) {
        return Promise.resolve({
          ok: false,
          code: 'gh-rejected',
          message: error instanceof Error ? error.message : 'rejected'
        })
      }
      return new Promise<GhResult>((resolve) => {
        execFile(
          binaryPath,
          args,
          {
            timeout: PAGE_TIMEOUT_MS,
            maxBuffer: MAX_BUFFER,
            windowsHide: true,
            env: ghEnvironment(process.env)
          },
          (error, stdout, stderr) => {
            if (!error) {
              resolve({ ok: true, stdout })
              return
            }
            const failure = error as NodeJS.ErrnoException & { killed?: boolean }
            if (failure.code === 'ENOENT') {
              resolve({ ok: false, code: 'gh-missing', message: 'gh binary not found' })
            } else if (failure.killed === true) {
              resolve({ ok: false, code: 'gh-timeout', message: 'gh timed out' })
            } else {
              resolve({ ok: false, code: 'gh-failed', message: sanitizeGhMessage(stderr) || 'gh failed' })
            }
          }
        )
      })
    }
  }
}
