import type { ItemClass } from '@shared/model'
import { CLASS_LABEL } from '@shared/reasons'
import { PROBLEM_LABEL, openMergeRequests, projectProblems, readFailure, type ProjectRow } from '../../state/selectors'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { formatAgo, plural, tildify } from '../../lib/format'
import { ClassGlyph } from '../../components/ClassBadge'
import { LinkButton } from '../../components/Button'
import { ProjectStateMark } from '../../components/ProjectStateMark'
import { SessionChip } from '../../components/SessionChip'
import { SnoozedCount } from '../../components/Snooze'
import type { WorktreesEntry } from '../worktrees/WorktreesView'

/** Column template shared by the header and the rows. Below the `wide` breakpoint the sessions move to a second line. */
export const ROW_GRID =
  'grid items-start gap-x-3 grid-cols-[minmax(0,1fr)_104px_84px_48px_48px_48px_72px_72px_104px_64px_92px] wide:grid-cols-[minmax(180px,1fr)_minmax(0,1.6fr)_104px_84px_48px_48px_48px_72px_72px_104px_64px_92px]'

const MAX_CHIPS = 4
const MAX_MR_LINKS = 2

const MAX_PROBLEM_LINES = 2
const FAILED_READ_NOTE = {
  earlier: 'the last read failed: the numbers come from the last successful read',
  none: 'the last read failed: the numbers may be incomplete'
}

const DASH = <span className="text-faint" aria-hidden="true">–</span>

function ClassCount({ cls, count, note }: { cls: ItemClass; count: number; note: string | null }) {
  const title = `${count} ${CLASS_LABEL[cls]}${note ? `: ${note}` : ''}`
  if (count === 0) {
    return (
      <span className="text-faint" title={title} aria-label={`0 ${CLASS_LABEL[cls]}`}>
        –
      </span>
    )
  }
  return (
    <span
      className="inline-flex items-center gap-1"
      title={title}
      aria-label={`${count} ${CLASS_LABEL[cls]}`}
    >
      <ClassGlyph cls={cls} />
      <span className="text-fg" aria-hidden="true">
        {count}
      </span>
    </span>
  )
}

export function ProjectRowItem({
  row,
  onOpen,
  onOpenWorktrees
}: {
  row: ProjectRow
  onOpen: (id: string) => void
  onOpenWorktrees: (entry: WorktreesEntry) => void
}) {
  const api = useCockpit()
  const now = useNow()
  const { project, sessions, snoozed, counts } = row
  const waiting = counts.sessions.waiting > 0
  const openMrs = openMergeRequests(project)
  const issues = project.issues
  const problems = projectProblems(project)
  // After a failed read the counts are old (an earlier successful read) or may be incomplete: dim them and say which.
  // Also while the project is read again, as long as the error stands.
  const failure = readFailure(project)
  const stale = failure !== null
  const note = failure ? (failure.earlierReadAt !== null ? FAILED_READ_NOTE.earlier : FAILED_READ_NOTE.none) : null
  const dim = stale ? 'opacity-50' : ''
  const withNote = (title: string): string => (note ? `${title}: ${note}` : title)

  return (
    <li
      className={`group relative border-b border-line px-4 py-2 last:border-b-0 hover:bg-hover ${
        waiting ? 'before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-accent' : ''
      }`}
    >
      <div className={ROW_GRID}>
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <button
              type="button"
              onClick={() => onOpen(project.id)}
              data-project-id={project.id}
              aria-label={`Open project ${project.name}`}
              className="min-w-0 truncate text-left font-semibold text-fg after:absolute after:inset-0 after:content-['']"
            >
              {project.name}
            </button>
            <ProjectStateMark project={project} />
          </div>
          <div className="truncate font-mono text-xs text-muted" title={project.path}>
            {tildify(project.path)}
          </div>
          {problems.slice(0, MAX_PROBLEM_LINES).map((problem) => (
            <div key={problem.kind} className="truncate text-xs text-danger" title={problem.message}>
              {`${PROBLEM_LABEL[problem.kind]}: ${problem.message.split('\n')[0]}`}
            </div>
          ))}
          {problems.length > MAX_PROBLEM_LINES && (
            <div className="text-xs text-danger">+{problems.length - MAX_PROBLEM_LINES}</div>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap gap-1 max-wide:order-last max-wide:col-span-full max-wide:mt-1.5">
          {sessions.slice(0, MAX_CHIPS).map((s) => (
            <SessionChip key={s.id} session={s} />
          ))}
          {sessions.length > MAX_CHIPS && (
            <span
              className="px-1 text-sm text-muted"
              title={sessions
                .slice(MAX_CHIPS)
                .map((s) => s.title)
                .join('\n')}
            >
              +{sessions.length - MAX_CHIPS}
            </span>
          )}
          <SnoozedCount sessions={snoozed} />
        </div>

        <div
          className={`relative z-10 justify-self-start text-sm ${dim}`}
          title={withNote(`${counts.extraWorktrees} extra worktrees, ${counts.dirtyWorktrees} with uncommitted changes`)}
        >
          {counts.extraWorktrees === 0 ? (
            DASH
          ) : (
            <>
              <LinkButton
                aria-label={`Show the ${plural(counts.extraWorktrees, 'extra worktree')} of ${project.name}`}
                onClick={() => onOpenWorktrees({ projectId: project.id, dirtyOnly: false })}
              >
                {counts.extraWorktrees}
              </LinkButton>
              {counts.dirtyWorktrees > 0 && (
                <LinkButton
                  className="ml-1.5 text-muted"
                  aria-label={`Show the ${plural(counts.dirtyWorktrees, 'dirty worktree')} of ${project.name}`}
                  onClick={() => onOpenWorktrees({ projectId: project.id, dirtyOnly: true })}
                >
                  {counts.dirtyWorktrees} dirty
                </LinkButton>
              )}
            </>
          )}
        </div>

        <div className={`text-sm ${dim}`} title={withNote(`${counts.unmergedBranches} unmerged branches`)}>
          {counts.unmergedBranches === 0 ? DASH : <span className="text-fg">{counts.unmergedBranches}</span>}
        </div>

        <div className={`text-sm ${dim}`}>
          <ClassCount cls="pending" count={counts.classes.pending} note={note} />
        </div>
        <div className={`text-sm ${dim}`}>
          <ClassCount cls="review" count={counts.classes.review} note={note} />
        </div>
        <div className={`text-sm ${dim}`}>
          <ClassCount cls="safe" count={counts.classes.safe} note={note} />
        </div>

        <div className={`text-sm ${dim}`} title={withNote(`${counts.stashes} stashes`)}>
          {counts.stashes === 0 ? DASH : <span className="text-fg">{counts.stashes}</span>}
        </div>

        {/* Not dimmed after a failed read: digests come from the knowledge folder, not from the read of the project. */}
        <div className="text-sm" title={plural(counts.digests, 'digest')}>
          {counts.digests === 0 ? DASH : <span className="text-fg">{counts.digests}</span>}
        </div>

        {/* Not dimmed after a failed read: the links still work. Only the dash says its number is old. */}
        <div
          className="relative z-10 flex flex-wrap gap-x-1.5 text-sm"
          title={stale && openMrs.length === 0 ? withNote('Open merge requests') : undefined}
        >
          {openMrs.length === 0 && DASH}
          {openMrs.slice(0, MAX_MR_LINKS).map((mr) => (
            <LinkButton
              key={mr.iid}
              title={`Open !${mr.iid} in the browser: ${mr.title}`}
              aria-label={`Open merge request ${mr.iid}: ${mr.title}`}
              onClick={() => fireAndForget(api.openMergeRequest(mr.webUrl))}
            >
              !{mr.iid}
            </LinkButton>
          ))}
          {openMrs.length > MAX_MR_LINKS && (
            <span className="text-muted" title={openMrs.slice(MAX_MR_LINKS).map((m) => `!${m.iid} ${m.title}`).join('\n')}>
              +{openMrs.length - MAX_MR_LINKS}
            </span>
          )}
        </div>

        {/* Not dimmed after a failed read: issues come from the network refresh, not from the read of the project. */}
        <div
          className="text-sm"
          title={
            issues === null
              ? 'Open issues not read'
              : `${plural(issues.issues.length, 'open issue')}${issues.partial ? ', and some that were not read' : ''}`
          }
        >
          {issues === null || issues.issues.length === 0 ? (
            DASH
          ) : (
            <span className="text-fg">{`${issues.issues.length}${issues.partial ? '+' : ''}`}</span>
          )}
        </div>

        <div
          className={`text-sm text-muted ${dim}`}
          title={withNote(new Date(counts.lastActivityAt).toLocaleString())}
        >
          {counts.lastActivityAt > 0 ? formatAgo(counts.lastActivityAt, now) : DASH}
        </div>
      </div>
    </li>
  )
}
