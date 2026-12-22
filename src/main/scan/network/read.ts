// What the readers of the network refresh share: one JSON call of gh or glab, a listing read page by
// page, and the reading of the fields of what they return.
import type { Millis } from '@shared/model'
import { forgeOf, parseOrigin } from '@shared/forge'

export const GITHUB_HOST = 'github.com'
const REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const PAGE_SIZE = 100
const DEFAULT_PAGES = 10

type ApiResult = { ok: true; stdout: string } | { ok: false; code: string; message: string }
type Tool = 'gh' | 'glab'

export function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function millis(value: unknown): Millis | null {
  if (typeof value !== 'string') return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export function failure(code: string, message: string): string {
  return message ? `${code}: ${message}` : code
}

/** `<owner>/<repo>` of the github.com repository behind `originUrl`; null for any other remote. */
export function githubRepository(originUrl: string): string | null {
  if (forgeOf(originUrl) !== 'github') return null
  const path = parseOrigin(originUrl)?.projectPath
  return path !== undefined && REPOSITORY.test(path) ? path : null
}

/** One call, parsed; `problem` says why there is no value. */
export async function getJson(
  call: Promise<ApiResult>,
  tool: Tool
): Promise<{ value: unknown; problem: null } | { problem: string }> {
  const result = await call
  if (!result.ok) return { problem: failure(result.code, result.message) }
  try {
    return { value: JSON.parse(result.stdout) as unknown, problem: null }
  } catch {
    return { problem: failure(`${tool}-bad-output`, `unparseable ${tool} output`) }
  }
}

export interface Listing<T> {
  items: T[]
  /** Why the read stopped before the end; null when no page failed. */
  problem: string | null
  pagesRead: number
  /** True when the last page read was full, so the forge may hold more. */
  more: boolean
}

/**
 * Reads pages 1, 2, ... of one listing until one that is not full, one that fails or the limit of
 * `pages`. `map` gives null for an entry to leave out: a page is full by what the forge sent.
 */
export async function readListing<T>(
  tool: Tool,
  get: (page: number, perPage: number) => Promise<ApiResult>,
  map: (raw: unknown) => T | null,
  pages: number = DEFAULT_PAGES
): Promise<Listing<T>> {
  const limit = Math.max(1, Math.floor(pages))
  const listing: Listing<T> = { items: [], problem: null, pagesRead: 0, more: false }

  for (let page = 1; page <= limit; page++) {
    const read = await getJson(get(page, PAGE_SIZE), tool)
    if (read.problem !== null) {
      listing.problem = read.problem
      break
    }
    if (!Array.isArray(read.value)) {
      listing.problem = failure(`${tool}-bad-output`, `unexpected ${tool} output`)
      break
    }
    const chunk: unknown[] = read.value
    listing.pagesRead++
    for (const raw of chunk) {
      const mapped = map(raw)
      if (mapped !== null) listing.items.push(mapped)
    }
    listing.more = chunk.length === PAGE_SIZE
    if (!listing.more) break
  }
  return listing
}
