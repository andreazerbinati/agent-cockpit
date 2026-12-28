import type { Project, SessionView, Subagent } from '@shared/model'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { formatAgo, formatDateTime, formatDuration, relativeTo } from '../../lib/format'
import { Button } from '../../components/Button'
import { SessionMark } from '../../components/SessionMark'

/** A running subagent that has written nothing to its transcript for this long is shown as quiet. */
export const SUBAGENT_QUIET_MS = 5 * 60_000

// The cells of a subagent row: no line above, so the rows read as part of their session.
const CELL = 'pb-1.5 pr-3 align-top'

/**
 * How far each subagent is indented: one step more than the subagent that started it, when that one
 * is in the list. The list has each subagent after its starter.
 */
export function subagentLevels(subagents: readonly Subagent[]): Map<string, number> {
  const levels = new Map<string, number>()
  for (const subagent of subagents) {
    const parent = subagent.parentId === null ? undefined : levels.get(subagent.parentId)
    levels.set(subagent.id, parent === undefined ? 0 : parent + 1)
  }
  return levels
}

function name(subagent: Subagent): string {
  return subagent.description ?? subagent.type ?? 'Subagent'
}

/** Who started a nested subagent, in words. Null for one the session started. */
function starter(subagent: Subagent, all: readonly Subagent[]): string | null {
  if (subagent.parentId === null) return subagent.depth > 1 ? `level ${subagent.depth}` : null
  const parent = all.find((candidate) => candidate.id === subagent.parentId)
  return parent === undefined
    ? `level ${subagent.depth}, started by a subagent that has finished`
    : `level ${subagent.depth}, started by “${name(parent)}”`
}

/** The running subagents of one session, as rows of the sessions table below the row of the session. */
export function SubagentRows({ session, project, now }: { session: SessionView; project: Project; now: number }) {
  const api = useCockpit()
  const levels = subagentLevels(session.subagents)
  return (
    <>
      {session.subagents.map((subagent) => {
        const quietFor = now - subagent.lastActivityAt
        const quiet = quietFor >= SUBAGENT_QUIET_MS
        const facts = [
          subagent.type,
          subagent.background ? 'in the background' : null,
          starter(subagent, session.subagents)
        ]
          .filter((fact) => fact !== null)
          .join(', ')
        return (
          <tr key={subagent.id} data-subagent={subagent.id}>
            <td className={CELL} style={{ paddingLeft: 18 + (levels.get(subagent.id) ?? 0) * 16 }}>
              <div className="flex items-center gap-1.5 text-muted">
                <span aria-hidden="true" className="text-faint">
                  ↳
                </span>
                <SessionMark state="running" size={11} />
                <span>Subagent</span>
              </div>
            </td>
            <td className={`${CELL} max-w-[420px]`}>
              <div className="text-fg">{name(subagent)}</div>
              {facts !== '' && <div className="text-xs text-muted">{facts}</div>}
            </td>
            <td className={CELL}>
              {subagent.worktreePath === null ? (
                <div className="text-xs text-muted">Checkout of the session</div>
              ) : (
                <>
                  {subagent.worktreeBranch && (
                    <div className="font-mono text-xs text-fg">{subagent.worktreeBranch}</div>
                  )}
                  <div className="font-mono text-xs text-muted">{relativeTo(subagent.worktreePath, project.path)}</div>
                </>
              )}
            </td>
            <td className={`${CELL} whitespace-nowrap`}>
              <div className="text-fg" title={`Started ${formatDateTime(subagent.startedAt)}`}>
                Running for {formatDuration(now - subagent.startedAt)}
              </div>
              <div
                className={`text-xs ${quiet ? 'font-medium text-accent' : 'text-muted'}`}
                title={`Last write to its transcript: ${formatDateTime(subagent.lastActivityAt)}`}
              >
                {quiet
                  ? `No activity for ${formatDuration(quietFor)}`
                  : `Last activity ${formatAgo(subagent.lastActivityAt, now)}`}
              </div>
            </td>
            <td className={CELL} />
            <td className={`${CELL} text-right`}>
              {session.source === 'desktop' && (
                <Button
                  variant="ghost"
                  aria-label={`Open in Claude the session of the subagent: ${name(subagent)}`}
                  title="Open the session that runs this subagent in the Claude desktop app"
                  onClick={() => fireAndForget(api.openSession(session.id))}
                >
                  Open in Claude
                </Button>
              )}
            </td>
          </tr>
        )
      })}
    </>
  )
}
