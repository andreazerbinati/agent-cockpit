import { Fragment } from 'react'
import type { Project, SessionView } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime, relativeTo } from '../../lib/format'
import { incompleteSessionsReason } from '../../lib/session-notices'
import { Button, LinkButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { SessionMark, SESSION_DETAIL_LABEL, SESSION_STATE_LABEL } from '../../components/SessionMark'
import { TABLE, TD, TH } from '../../components/table'
import { SubagentRows } from './SubagentRows'

function checkoutLabel(session: SessionView, project: Project): string {
  if (session.checkoutPath === null) return 'Not in a known checkout'
  const rel = relativeTo(session.checkoutPath, project.path)
  return rel === '.' ? 'Main checkout' : rel
}

export function SessionsSection({ project, sessions }: { project: Project; sessions: SessionView[] }) {
  const api = useCockpit()
  const now = useNow()
  const snapshot = useSnapshot()
  const incomplete = snapshot ? incompleteSessionsReason(snapshot.sessionsRead) : null
  return (
    <Section title="Open sessions" count={sessions.length}>
      {sessions.length === 0 ? (
        <p className="m-0 text-muted">
          {incomplete === null
            ? 'No open session in this project.'
            : `No open session found in this project. ${incomplete}`}
        </p>
      ) : (
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={TH}>State</th>
              <th className={TH}>Session</th>
              <th className={TH}>Checkout</th>
              <th className={TH}>Last activity</th>
              <th className={TH}>Merge requests</th>
              <th className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <Fragment key={s.id}>
                <tr>
                  <td className={TD}>
                    <div className="flex items-center gap-1.5">
                      <SessionMark state={s.state} />
                      <span className={s.state === 'waiting' ? 'font-medium text-accent' : 'text-fg'}>
                        {SESSION_STATE_LABEL[s.state]}
                      </span>
                    </div>
                    {s.stateDetail && (
                      <div className="mt-0.5 pl-[18px] text-xs text-muted">{SESSION_DETAIL_LABEL[s.stateDetail]}</div>
                    )}
                  </td>
                  <td className={`${TD} max-w-[420px]`}>
                    <div className="text-fg">{s.title}</div>
                    <div className="text-xs text-muted">
                      {s.source === 'cli' ? 'Claude Code CLI' : 'Claude desktop app'}
                      {s.live ? ', process running' : ''}
                    </div>
                  </td>
                  <td className={TD}>
                    <div className="font-mono text-xs text-fg">{checkoutLabel(s, project)}</div>
                    {s.branch && <div className="font-mono text-xs text-muted">{s.branch}</div>}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-muted`} title={formatDateTime(s.lastActivityAt)}>
                    {formatAgo(s.lastActivityAt, now)}
                  </td>
                  <td className={TD}>
                    {s.mergeRequests.length === 0 ? (
                      <span className="text-faint">–</span>
                    ) : (
                      <span className="flex flex-wrap gap-x-2">
                        {s.mergeRequests.map((mr) => (
                          <LinkButton
                            key={mr.url}
                            title={`Open ${mr.number === null ? 'the merge request' : `!${mr.number}`} in the browser`}
                            aria-label={mr.number === null ? 'Open the merge request' : `Open merge request ${mr.number}`}
                            onClick={() => fireAndForget(api.openMergeRequest(mr.url))}
                          >
                            {mr.number === null ? 'Merge request' : `!${mr.number}`}
                          </LinkButton>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className={`${TD} text-right`}>
                    <Button
                      aria-label={`Open in Claude: ${s.title}`}
                      title="Open this session in the Claude desktop app"
                      onClick={() => fireAndForget(api.openSession(s.id))}
                    >
                      Open in Claude
                    </Button>
                  </td>
                </tr>
                <SubagentRows session={s} project={project} now={now} />
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  )
}
