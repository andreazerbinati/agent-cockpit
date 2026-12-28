// What the interface says when the sessions of the Claude app could not be read in full.
// Only counts and warning codes reach these texts, never anything taken from a session record.
import type { Snapshot } from '@shared/model'
import { plural } from './format'

type SessionsReadInfo = Snapshot['sessionsRead']

const CODE_TEXT: Record<string, (count: number) => string> = {
  'unreadable-record': (count) => `${plural(count, 'record')} could not be read`,
  'unknown-record-shape': (count) =>
    `${plural(count, 'record')} in a format the cockpit does not know, which can happen after an update of the Claude app or of Claude Code`
}

export const STORE_MISSING_TOOLTIP =
  "The Claude desktop app's session store was not found: only sessions with a running process are shown"

const CLOUD_LABEL = {
  absent: 'Cloud sessions not known',
  unreadable: 'Cloud sessions not readable'
}

const CLOUD_TOOLTIP = {
  absent:
    'The Claude desktop app holds no list of cloud sessions. It gets one while it is open and signed in',
  unreadable:
    'The Claude desktop app holds its list of cloud sessions in a format the cockpit does not know, which can happen after an update of the app'
}

export interface CloudNotice {
  icon: 'info' | 'warning'
  label: string
  tooltip: string
}

/** What to say when the list of cloud sessions is missing, not readable or cut; null when it was read in full. */
export function cloudNotice({ storeFound, cloud }: SessionsReadInfo): CloudNotice | null {
  if (cloud.state === 'read') {
    return cloud.partial
      ? {
          icon: 'info',
          label: 'Only the latest cloud sessions',
          tooltip: 'The Claude desktop app holds only the first part of the list of cloud sessions: older ones are not shown'
        }
      : null
  }
  // Without the app's store the app is not there at all, which has its own notice.
  if (cloud.state === 'absent' && !storeFound) return null
  return {
    icon: cloud.state === 'unreadable' ? 'warning' : 'info',
    label: CLOUD_LABEL[cloud.state],
    tooltip: CLOUD_TOOLTIP[cloud.state]
  }
}

export function skippedRecordsLabel(warnings: readonly string[]): string {
  return `${plural(warnings.length, 'session record')} skipped`
}

/** One line per kind of problem, with its count. A code without a text is shown as it is. */
export function skippedRecordsDetail(warnings: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const code of warnings) counts.set(code, (counts.get(code) ?? 0) + 1)
  return Array.from(counts, ([code, count]) =>
    Object.hasOwn(CODE_TEXT, code) ? CODE_TEXT[code]!(count) : `${plural(count, 'record')}: ${code}`
  ).join('\n')
}

/** Why the list of open sessions may be incomplete; null when the read was complete. */
export function incompleteSessionsReason(read: SessionsReadInfo): string | null {
  const { storeFound, warnings } = read
  const reasons: string[] = []
  if (!storeFound) {
    reasons.push('The Claude session store was not found, so only sessions with a running process are shown.')
  }
  if (warnings.length > 0) {
    reasons.push(
      `${skippedRecordsLabel(warnings)}, so a session ${storeFound ? 'may be missing' : 'with a running process may be missing too'}.`
    )
  }
  const cloud = cloudNotice(read)
  if (cloud !== null) reasons.push(`${cloud.label}, so a cloud session may be missing.`)
  return reasons.length === 0 ? null : reasons.join(' ')
}
