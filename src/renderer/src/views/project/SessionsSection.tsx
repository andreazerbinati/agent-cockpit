import { Fragment } from 'react'
import type { Project, SessionView, SessionWork } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime, relativeTo } from '../../lib/format'
import { incompleteSessionsReason } from '../../lib/session-notices'
import { Button, LinkButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { SessionMark, SESSION_DETAIL_LABEL, SESSION_STATE_LABEL } from '../../components/SessionMark'
import { TABLE, TD, TH } from '../../components/table'
import { SubagentRows } from './SubagentRows'

/** The branch a session last worked on, and the folder it did it in. */
function WorkCell({ work, project }: { work: SessionWork; project: Project }) {
  const rel = relativeTo(work.path, project.path)
  const elsewhere = !work.missing && work.branch !== null && work.branchNow !== work.branch
  return (
    <>
      {work.branch === null ? (
        <div className="text-faint" title="The branch is not known, or none was checked out">
          –
        </div>
      ) : (
        <div className="font-mono text-xs break-words text-fg">{work.branch}</div>
      )}
      <div className="text-xs text-muted">
        {rel === '.' ? 'Main checkout' : <span className="font-mono break-words">{rel}</span>}
        {work.missing && ', removed'}
        {elsewhere && (
          <span title={work.branchNow === null ? 'No branch is checked out there now' : `Now on ${work.branchNow}`}>
            , now on {work.branchNow === null ? 'no branch' : 'another branch'}
          </span>
        )}
      </div>
    </>
  )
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
              <th className={TH}>Last branch</th>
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
                  <td className={`${TD} max-w-[320px]`}>{s.work && <WorkCell work={s.work} project={project} />}</td>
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
