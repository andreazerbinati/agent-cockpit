import type { Millis, Snooze } from '@shared/model'
import type { AutoFetchMinutes } from '@shared/settings'

/** "40 s ago", "5 min ago", "2 h ago", "3 d ago". A time in the future reads as "just now". */
export function formatAgo(at: Millis, now: Millis): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 60) return `${days} d ago`
  const months = Math.floor(days / 30)
  return `${months} mo ago`
}

/** A length of time: "40 s", "12 min", "2 h 5 min", "3 d". A negative one reads as "0 s". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`
  return `${Math.floor(hours / 24)} d`
}

/** How often the automatic fetch runs: "Off", "Every 15 minutes", "Every hour", "Every 4 hours". */
export function autoFetchLabel(minutes: AutoFetchMinutes): string {
  if (minutes === 0) return 'Off'
  if (minutes < 60) return `Every ${minutes} minutes`
  return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`
}

/** Full local date and time, for tooltips. */
export function formatDateTime(at: Millis): string {
  return new Date(at).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** Weekday, day and time without the year, for a time in the next days: "Tue, Dec 29, 08:00". */
export function formatDayTime(at: Millis): string {
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** When a snoozed session comes back. */
export function snoozeText(snooze: Snooze): string {
  return snooze.until === null ? 'Until you bring it back' : `Until ${formatDayTime(snooze.until)}`
}

const HOME_PREFIX = /^\/(?:Users|home)\/[^/]+(?=\/|$)/

/** Shows the home directory as `~`. */
export function tildify(path: string): string {
  return path.replace(HOME_PREFIX, '~')
}

/** Path inside `base` without the prefix (`.` for the base itself); anything else with `~`. */
export function relativeTo(path: string, base: string): string {
  if (path === base) return '.'
  const prefix = base.endsWith('/') ? base : `${base}/`
  return path.startsWith(prefix) ? path.slice(prefix.length) : tildify(path)
}

export function basename(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? path
}

export function shortSha(sha: string | null): string {
  return sha ? sha.slice(0, 7) : ''
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

/** `merge-requests-unavailable` becomes `Merge requests unavailable`. */
export function humanizeCode(code: string): string {
  const text = code.replace(/[-_]+/g, ' ').trim()
  return text.charAt(0).toUpperCase() + text.slice(1)
}
