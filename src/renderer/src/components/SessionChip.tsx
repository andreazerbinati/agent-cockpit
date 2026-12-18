import type { SessionView } from '@shared/model'
import { SessionMark, SESSION_DETAIL_LABEL, SESSION_STATE_LABEL } from './SessionMark'

const CHIP: Record<SessionView['state'], string> = {
  waiting: 'border-accent/60 bg-accent/15 text-fg font-medium',
  running: 'border-line-strong bg-raised text-fg',
  idle: 'border-line bg-transparent text-muted'
}

/** One open session as a small chip: state mark and title, the full story in the tooltip. */
export function SessionChip({ session }: { session: SessionView }) {
  const detail = session.stateDetail ? ` (${SESSION_DETAIL_LABEL[session.stateDetail]})` : ''
  return (
    <span
      title={`${SESSION_STATE_LABEL[session.state]}${detail}: ${session.title}`}
      className={`inline-flex max-w-[min(100%,26rem)] items-center gap-1.5 rounded-md border px-1.5 py-px text-sm ${CHIP[session.state]}`}
    >
      <SessionMark state={session.state} size={11} />
      <span className="truncate">{session.title}</span>
    </span>
  )
}
