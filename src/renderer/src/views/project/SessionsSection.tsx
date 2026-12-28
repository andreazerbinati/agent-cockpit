import { useId, useState, type ReactNode } from 'react'
import type { Millis, Project, SessionView, SessionWork } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { splitSnoozed } from '../../state/selectors'
import { useNow } from '../../state/useNow'
import { formatAgo, formatDateTime, relativeTo, snoozeText } from '../../lib/format'
import { incompleteSessionsReason } from '../../lib/session-notices'
import { openSessionLabel, openSessionTooltip } from '../../lib/session-open'
import { Button, LinkButton } from '../../components/Button'
import { ChevronRightIcon, CloudIcon, SnoozeIcon } from '../../components/icons'
import { Section } from '../../components/Section'
import { SessionMark, SESSION_DETAIL_LABEL, SESSION_STATE_LABEL } from '../../components/SessionMark'
import { useSnooze } from '../../components/Snooze'
import { TABLE, TD, TH } from '../../components/table'
import { SubagentRows } from './SubagentRows'

const SOURCE_LABEL: Record<SessionView['source'], string> = {
  desktop: 'Claude desktop app',
  cli: 'Claude Code CLI',
  cloud: 'Claude Code in the cloud'
}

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

/** The branch a cloud session works on: it is in no folder of this computer. */
function CloudWorkCell({ branch }: { branch: string | null }) {
  return (
    <>
      {branch === null ? (
        <div className="text-faint" title="The branch is not known">
          –
        </div>
      ) : (
        <div className="font-mono text-xs break-words text-fg">{branch}</div>
      )}
      <div className="text-xs text-muted">In the cloud</div>
    </>
  )
}

function SessionRow({
  session: s,
  project,
  now,
  snoozeAction
}: {
  session: SessionView
  project: Project
  now: Millis
  snoozeAction: ReactNode
}) {
  const api = useCockpit()
  return (
    <>
      <tr>
        <td className={TD}>
          {s.snooze === null ? (
            <>
              <div className="flex items-center gap-1.5">
                <SessionMark state={s.state} />
                <span className={s.state === 'waiting' ? 'font-medium text-accent' : 'text-fg'}>
                  {SESSION_STATE_LABEL[s.state]}
                </span>
              </div>
              {s.stateDetail && (
                <div className="mt-0.5 pl-[18px] text-xs text-muted">{SESSION_DETAIL_LABEL[s.stateDetail]}</div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 text-muted">
                <SnoozeIcon size={12} />
                Snoozed
              </div>
              <div className="mt-0.5 pl-[18px] text-xs text-muted">{snoozeText(s.snooze)}</div>
            </>
          )}
        </td>
        <td className={`${TD} max-w-[420px]`}>
          <div className="text-fg">{s.title}</div>
          <div className="flex items-center gap-1 text-xs text-muted">
            {s.source === 'cloud' && <CloudIcon size={12} />}
            {SOURCE_LABEL[s.source]}
            {s.live ? (s.source === 'cloud' ? ', connected' : ', process running') : ''}
          </div>
        </td>
        <td className={`${TD} max-w-[320px]`}>
          {s.source === 'cloud' ? <CloudWorkCell branch={s.branch} /> : s.work && <WorkCell work={s.work} project={project} />}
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
          <div className="flex justify-end gap-1.5">
            {snoozeAction}
            <Button
              aria-label={`${openSessionLabel(s)}: ${s.title}`}
              title={openSessionTooltip(s)}
              onClick={() => fireAndForget(api.openSession(s.id))}
            >
              {openSessionLabel(s)}
            </Button>
          </div>
        </td>
      </tr>
      <SubagentRows session={s} project={project} now={now} />
    </>
  )
}

/** `sessions` in the order of `sortSessions`. The snoozed ones are in a group that opens at the bottom. */
export function SessionsSection({ project, sessions }: { project: Project; sessions: SessionView[] }) {
  const now = useNow()
  const snapshot = useSnapshot()
  const snooze = useSnooze(sessions)
  const groupId = useId()
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const incomplete = snapshot ? incompleteSessionsReason(snapshot.sessionsRead) : null
  const { awake, snoozed } = splitSnoozed(sessions)
  const row = (s: SessionView): ReactNode => (
    <SessionRow key={s.id} session={s} project={project} now={now} snoozeAction={snooze.action(s)} />
  )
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
          <tbody>{awake.map(row)}</tbody>
          {snoozed.length > 0 && (
            <tbody>
              <tr>
                <td colSpan={6} className="border-t border-line p-0">
                  <button
                    type="button"
                    aria-expanded={snoozedOpen}
                    aria-controls={groupId}
                    onClick={() => setSnoozedOpen(!snoozedOpen)}
                    className="flex w-full items-center gap-1.5 py-1.5 text-left text-muted hover:bg-hover"
                  >
                    <ChevronRightIcon size={12} className={snoozedOpen ? 'rotate-90' : ''} />
                    {snoozed.length} snoozed
                  </button>
                </td>
              </tr>
            </tbody>
          )}
          {snoozed.length > 0 && snoozedOpen && <tbody id={groupId}>{snoozed.map(row)}</tbody>}
        </table>
      )}
      {snooze.outlet}
    </Section>
  )
}
