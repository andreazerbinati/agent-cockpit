// Glossary "Snoozed session": the rules the main process and the renderer share. Pure.
import type { Millis, SessionView, Snooze } from './model'

/** The hour of the day, in local time, a snooze that ends "in the morning" ends at. */
export const MORNING_HOUR = 8

/** In the order the menu offers them. */
export const SNOOZE_CHOICES = ['tomorrow', 'next-monday', 'week', 'until-unsnoozed'] as const

export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number]

export function isSnoozeChoice(value: unknown): value is SnoozeChoice {
  return (SNOOZE_CHOICES as readonly unknown[]).includes(value)
}

/**
 * When a snooze chosen at `now` ends; null for one that only the developer ends. It counts days of
 * the calendar in local time, not blocks of 24 hours, so a change of the clocks does not move it.
 */
export function snoozeEnd(choice: SnoozeChoice, now: Millis): Millis | null {
  const end = new Date(now)
  switch (choice) {
    case 'until-unsnoozed':
      return null
    case 'week':
      end.setDate(end.getDate() + 7)
      return end.getTime()
    case 'tomorrow':
      end.setDate(end.getDate() + 1)
      break
    case 'next-monday':
      // Never today: on a Monday it is the one of the week after.
      end.setDate(end.getDate() + (((8 - end.getDay()) % 7) || 7))
      break
  }
  end.setHours(MORNING_HOUR, 0, 0, 0)
  return end.getTime()
}

/** A running session cannot be snoozed: its own activity would end the snooze at once. */
export function canSnooze(session: Pick<SessionView, 'state'>): boolean {
  return session.state !== 'running'
}

/** False once the time of the snooze has come, or the session has done something since it was snoozed. */
export function snoozeHolds(
  snooze: Snooze,
  session: Pick<SessionView, 'state' | 'lastActivityAt'>,
  now: Millis
): boolean {
  return canSnooze(session) && session.lastActivityAt <= snooze.at && (snooze.until === null || now < snooze.until)
}
