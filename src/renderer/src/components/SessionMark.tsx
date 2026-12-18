import type { SessionState, SessionStateDetail } from '@shared/model'

export const SESSION_STATE_LABEL: Record<SessionState, string> = {
  running: 'Running',
  waiting: 'Waiting for you',
  idle: 'Idle'
}

export const SESSION_DETAIL_LABEL: Record<Exclude<SessionStateDetail, null>, string> = {
  busy: 'Working on a task',
  blocked: 'Blocked, needs your input',
  'review-ready': 'Work ready for your review',
  'awaiting-input': 'Waiting for your answer'
}

/**
 * The state of an open session. Three shapes, so colour is not the only carrier:
 * running is a spinning arc, waiting a solid accent disc, idle a hollow ring.
 */
export function SessionMark({ state, size = 12 }: { state: SessionState; size?: number }) {
  const label = SESSION_STATE_LABEL[state]
  if (state === 'running') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        role="img"
        aria-label={label}
        className="shrink-0 animate-spin-slow text-fg"
      >
        <title>{label}</title>
        <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.6" />
        <path d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    )
  }
  if (state === 'waiting') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="inline-block shrink-0 animate-attention rounded-full bg-accent"
        style={{ width: size - 3, height: size - 3, margin: 1.5 }}
      />
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      role="img"
      aria-label={label}
      className="shrink-0 text-faint"
    >
      <title>{label}</title>
      <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}
