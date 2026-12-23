// Helpers the readers of this folder share: tolerant field parsing and JSON files read through a cache.
import { readdir, readFile, stat } from 'node:fs/promises'

export type Parsed<T> = { ok: true; value: T } | { ok: false; code: string }

export interface CacheEntry<T> {
  mtimeMs: number
  size: number
  parsed: Parsed<T>
}

export type FileCache<T> = Map<string, CacheEntry<T>>

export const UNREADABLE = 'unreadable-record'
export const UNKNOWN_SHAPE = 'unknown-record-shape'

export function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The names in a folder; null when it cannot be listed. */
export async function listDir(dir: string): Promise<string[] | null> {
  try {
    return await readdir(dir)
  } catch {
    return null
  }
}

/**
 * Parses a file, or returns what the cache has while its mtime and size are unchanged. Null when the
 * file was removed or became unreadable between listing and reading.
 */
export async function loadCached<T>(
  path: string,
  cache: FileCache<T>,
  parse: (text: string) => Parsed<T>
): Promise<Parsed<T> | null> {
  try {
    const info = await stat(path)
    const hit = cache.get(path)
    if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit.parsed
    const parsed = parse(await readFile(path, 'utf8'))
    cache.set(path, { mtimeMs: info.mtimeMs, size: info.size, parsed })
    return parsed
  } catch {
    cache.delete(path)
    return null
  }
}

/** Forgets the files the last read did not see. */
export function pruneCache<T>(cache: FileCache<T>, seen: ReadonlySet<string>): void {
  for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path)
}
