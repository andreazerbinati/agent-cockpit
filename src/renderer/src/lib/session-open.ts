// Where the button that opens a session leads: a cloud session has a page on claude.ai, the others open in the app.
import type { SessionView } from '@shared/model'

export function openSessionLabel(session: Pick<SessionView, 'source'>): string {
  return session.source === 'cloud' ? 'Open on claude.ai' : 'Open in Claude'
}

export function openSessionTooltip(session: Pick<SessionView, 'source'>): string {
  return session.source === 'cloud'
    ? 'Open this session on claude.ai, in the browser'
    : 'Open this session in the Claude desktop app'
}
