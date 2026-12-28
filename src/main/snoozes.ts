// Reads and writes `snoozes.json`, the sessions the developer put off. The format is in the README,
// section "Snoozed sessions". It holds ids and times only, never the title of a session.
import type { Snooze } from '@shared/model'
import { createListFile, isObject } from './list-file'

export interface SnoozeStore {
  /** The snoozes by session id; empty when the file cannot be understood. Never rejects. */
  load(): Promise<Map<string, Snooze>>
  /** Replaces the snooze of the session. Rejects when the file cannot be changed without losing it. */
  set(sessionId: string, snooze: Snooze): Promise<void>
  /** Writes nothing when none of the sessions has a snooze. Rejects as `set` does. */
  remove(sessionIds: readonly string[]): Promise<void>
}

interface Entry extends Snooze {
  session: string
}

function isEntry(value: unknown): value is Entry {
  if (!isObject(value)) return false
  const { session, at, until } = value
  return (
    typeof session === 'string' &&
    session !== '' &&
    Number.isFinite(at) &&
    (until === null || Number.isFinite(until))
  )
}

export function createSnoozeStore(file: string): SnoozeStore {
  const list = createListFile(file, 'snoozes')

  return {
    async load() {
      const snoozes = new Map<string, Snooze>()
      try {
        for (const value of await list.read()) {
          if (isEntry(value)) snoozes.set(value.session, { at: value.at, until: value.until })
        }
      } catch {
        // No snoozes: every session is shown.
      }
      return snoozes
    },

    set(sessionId, { at, until }) {
      return list.change((entries) => [
        ...entries.filter((value) => !(isEntry(value) && value.session === sessionId)),
        { session: sessionId, at, until }
      ])
    },

    remove(sessionIds) {
      const gone = new Set(sessionIds)
      return list.change((entries) => {
        const others = entries.filter((value) => !(isEntry(value) && gone.has(value.session)))
        return others.length < entries.length ? others : entries
      })
    }
  }
}
