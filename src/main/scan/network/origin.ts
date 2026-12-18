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
