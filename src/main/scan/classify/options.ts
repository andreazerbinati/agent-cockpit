import type { Millis } from '@shared/model'
import { DEFAULT_RECENT_DAYS, DEFAULT_STALE_DAYS } from '@shared/settings'

export interface ClassifyOptions {
  /** A pushed branch, or a clean worktree on a `keep` branch, idle longer than this many days needs a look. */
  staleDays: number
  /** A new branch, or a worktree used within this many days, is left alone. */
  recentDays: number
}

export const DEFAULT_CLASSIFY_OPTIONS: ClassifyOptions = {
  staleDays: DEFAULT_STALE_DAYS,
  recentDays: DEFAULT_RECENT_DAYS
}

export const DAY_MS = 86_400_000

/** Whole days since `timestamp`, truncated; 0 when the timestamp is 0, which stands for unknown. */
export function ageDays(timestamp: Millis, now: Millis): number {
  return timestamp ? Math.trunc((now - timestamp) / DAY_MS) : 0
}

/** True when `timestamp` is less than `days` days before `now`, to the millisecond. */
export function isWithinDays(timestamp: Millis, now: Millis, days: number): boolean {
  return now - timestamp < days * DAY_MS
}
