// Which forge hosts a project, read from its `origin` remote. Pure: the main process uses it to
// choose what it reads and what a prompt says, the renderer what it shows.

export type Forge = 'gitlab' | 'github'

export interface ParsedOrigin {
  host: string
  projectPath: string
}

function clean(host: string, rawPath: string): ParsedOrigin | null {
  const projectPath = rawPath
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  if (!host || !projectPath || !projectPath.includes('/')) return null
  if (projectPath.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return null
  return { host: host.toLowerCase(), projectPath }
}

/** Parses an ssh, ssh:// or https:// remote URL into host and project path; null for anything else. */
export function parseOrigin(originUrl: string): ParsedOrigin | null {
  const url = originUrl.trim()

  const scp = /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+)$/.exec(url)
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    return clean(scp[1] ?? '', scp[2] ?? '')
  }

  const full = /^(ssh|https?):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+)$/i.exec(url)
  if (full) return clean(full[2] ?? '', full[3] ?? '')

  return null
}

/**
 * GitHub for the host `github.com` exactly, GitLab for a host whose name contains `gitlab`; null for
 * any other host, for a URL `parseOrigin` cannot read and without a remote.
 */
export function forgeOf(originUrl: string | null): Forge | null {
  const host = originUrl === null ? undefined : parseOrigin(originUrl)?.host
  if (host === undefined) return null
  if (host === 'github.com') return 'github'
  return host.includes('gitlab') ? 'gitlab' : null
}

/** The repository behind a remote URL as `host/path`, the same for its ssh and https forms; null for anything else. */
export function repositoryOf(originUrl: string): string | null {
  const origin = parseOrigin(originUrl)
  return origin === null ? null : `${origin.host}/${origin.projectPath}`
}
