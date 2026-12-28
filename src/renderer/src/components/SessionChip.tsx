import type { SessionView } from '@shared/model'
import { plural, snoozeText } from '../lib/format'
import { CloudIcon, SnoozeIcon } from './icons'
import { SessionMark, SESSION_DETAIL_LABEL, SESSION_STATE_LABEL } from './SessionMark'

const CHIP: Record<SessionView['state'], string> = {
  waiting: 'border-accent/60 bg-accent/15 text-fg font-medium',
  running: 'border-line-strong bg-raised text-fg',
  idle: 'border-line bg-transparent text-muted'
}

/**
 * One open session as a small chip: state mark, title and a cloud when it runs
 * there, the full story in the tooltip. A snoozed one
 * is muted, whatever its state: it does not ask for the developer.
 */
export function SessionChip({ session }: { session: SessionView }) {
  const { snooze } = session
  const isCloud = session.source === 'cloud'
  const detail = session.stateDetail ? ` (${SESSION_DETAIL_LABEL[session.stateDetail]})` : ''
  const running = session.subagents.length
  const subagents = running === 0 ? '' : ` (${plural(running, 'subagent')} running)`
  return (
    <span
      title={`${snooze === null ? '' : `Snoozed. ${snoozeText(snooze)}. `}${isCloud ? 'Cloud session. ' : ''}${SESSION_STATE_LABEL[session.state]}${detail}: ${session.title}${subagents}`}
      className={`inline-flex max-w-[min(100%,26rem)] items-center gap-1.5 rounded-md border px-1.5 py-px text-sm ${CHIP[snooze === null ? session.state : 'idle']}`}
    >
      {snooze === null ? (
        <SessionMark state={session.state} size={11} />
      ) : (
        <SnoozeIcon size={11} role="img" aria-hidden={false} aria-label="Snoozed" className="shrink-0" />
      )}
      <span className="truncate">{session.title}</span>
      {running > 0 && (
        <span aria-label={`${plural(running, 'subagent')} running`} className="shrink-0 text-xs font-normal text-muted">
          ↳ {running}
        </span>
      )}
      {isCloud && <CloudIcon size={12} className="shrink-0 text-muted" role="img" aria-label="Cloud session" aria-hidden={false} />}
    </span>
  )
}
