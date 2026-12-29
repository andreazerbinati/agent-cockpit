import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Digest, PerimeterFolder, SessionView, Snapshot } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { buildOverview, type ProjectRow } from '../../state/selectors'
import { formatAgo, plural, snoozeText, tildify } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { incompleteSessionsReason } from '../../lib/session-notices'
import { openSessionLabel, openSessionTooltip } from '../../lib/session-open'
import { CLASS_LABEL } from '@shared/reasons'
import { ClassGlyph } from '../../components/ClassBadge'
import { Button } from '../../components/Button'
import { ProjectStateMark } from '../../components/ProjectStateMark'
import { Section, SECTION_FRAME, SECTION_TITLE } from '../../components/Section'
import { SessionChip } from '../../components/SessionChip'
import { SnoozedCount, useSnooze } from '../../components/Snooze'
import { Spinner } from '../../components/Spinner'
import { ChevronRightIcon } from '../../components/icons'
import { DigestActions } from '../project/DigestsSection'
import type { WorktreesEntry } from '../worktrees/WorktreesView'
import { ProjectRowItem, ROW_GRID } from './ProjectRowItem'
import { TopBar } from './TopBar'

/** UI state of the overview that survives a visit to a project. */
export interface OverviewUi {
  filter: string
  setFilter: (value: string) => void
  quietOpen: boolean
  setQuietOpen: (open: boolean) => void
  /** The snoozed sessions outside projects are listed. */
  snoozedOpen: boolean
  setSnoozedOpen: (open: boolean) => void
  /** Scroll offset of the list, remembered while the detail is shown. */
  scrollTopRef: RefObject<number>
}

/** Same order as the class cells of a row. */
const CLASS_COLUMNS = ['pending', 'review', 'safe'] as const

/** A button in a row of the overview. */
const ROW_BUTTON = 'h-6 px-2 text-xs'

function ColumnHeader() {
  const h = 'text-xs uppercase tracking-wide text-faint'
  return (
    <div
      className={`sticky top-0 z-20 border-b border-line bg-bg px-4 py-1.5 ${ROW_GRID}`}
      role="presentation"
    >
      <span className={h}>Project</span>
      <span className={`${h} hidden wide:inline`}>Open sessions</span>
      <span className={h} title="Extra worktrees, and how many have uncommitted changes">
        Worktrees
      </span>
      <span className={h} title="Unmerged branches">
        Unmerged
      </span>
      {CLASS_COLUMNS.map((cls) => (
        <span key={cls} className="inline-flex items-center" title={CLASS_LABEL[cls]}>
          <ClassGlyph cls={cls} />
          <span className="sr-only">{CLASS_LABEL[cls]}</span>
        </span>
      ))}
      <span className={h}>Stashes</span>
      <span className={h} title="Digests about the project">
        Digests
      </span>
      <span className={h} title="Open merge requests">
        Open MRs
      </span>
      <span className={h} title="Open issues">
        Issues
      </span>
      <span className={h}>Activity</span>
    </div>
  )
}

function QuietRow({ row, onOpen }: { row: ProjectRow; onOpen: (id: string) => void }) {
  const now = useNow()
  const { project, counts } = row
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(project.id)}
        data-project-id={project.id}
        className="flex w-full items-baseline gap-3 border-t border-line px-4 py-1.5 text-left hover:bg-hover"
      >
        <span className="w-48 shrink-0 truncate font-medium text-fg">{project.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{tildify(project.path)}</span>
        <ProjectStateMark project={project} />
        <SnoozedCount sessions={row.snoozed} />
        {counts.stashes > 0 && (
          <span className="text-xs text-muted">{plural(counts.stashes, 'stash', 'stashes')}</span>
        )}
        {counts.digests > 0 && <span className="text-xs text-muted">{plural(counts.digests, 'digest')}</span>}
        {project.issues !== null && project.issues.issues.length > 0 && (
          <span className="text-xs text-muted">{plural(project.issues.issues.length, 'open issue')}</span>
        )}
        <span className="w-20 shrink-0 text-right text-xs text-muted">
          {counts.lastActivityAt > 0 ? formatAgo(counts.lastActivityAt, now) : ''}
        </span>
      </button>
    </li>
  )
}

function OutsideRow({ session, snoozeAction }: { session: SessionView; snoozeAction: ReactNode }) {
  const api = useCockpit()
  const now = useNow()
  const place = session.cwd === null ? (session.repository ?? 'No repository') : tildify(session.cwd)
  return (
    <li className="flex items-center gap-3 border-t border-line px-4 py-1.5">
      <SessionChip session={session} />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={session.cwd ?? place}>
        {place}
      </span>
      <span className="text-xs text-muted">
        {session.snooze === null ? formatAgo(session.lastActivityAt, now) : snoozeText(session.snooze)}
      </span>
      {snoozeAction}
      <Button
        className={ROW_BUTTON}
        aria-label={`${openSessionLabel(session)}: ${session.title}`}
        title={openSessionTooltip(session)}
        onClick={() => fireAndForget(api.openSession(session.id))}
      >
        {openSessionLabel(session)}
      </Button>
    </li>
  )
}

/** The open sessions in no project, with the snoozed ones in a group that opens at the bottom. */
function OutsideSessions({
  sessions,
  snoozed,
  open,
  onOpenChange
}: {
  sessions: SessionView[]
  snoozed: SessionView[]
  /** The snoozed ones are listed. */
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const snooze = useSnooze(sessions)
  const row = (s: SessionView): ReactNode => (
    <OutsideRow key={s.id} session={s} snoozeAction={snooze.action(s, ROW_BUTTON)} />
  )
  return (
    <Section title="Sessions outside projects" count={sessions.length + snoozed.length} flush>
      <ul className="m-0 list-none p-0">{sessions.map(row)}</ul>
      {snoozed.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="snoozed-outside"
            onClick={() => onOpenChange(!open)}
            className="flex w-full items-center gap-2 border-t border-line px-4 py-1.5 text-left text-sm text-muted hover:bg-hover"
          >
            <ChevronRightIcon size={12} className={open ? 'rotate-90' : ''} />
            {snoozed.length} snoozed
          </button>
          {open && (
            <ul id="snoozed-outside" className="m-0 list-none p-0">
              {snoozed.map(row)}
            </ul>
          )}
        </>
      )}
      <div className="px-4">{snooze.outlet}</div>
    </Section>
  )
}

function OutsideDigestRow({ digest }: { digest: Digest }) {
  const now = useNow()
  return (
    <li className="flex items-center gap-3 border-t border-line px-4 py-1.5">
      <span className="max-w-[40%] shrink-0 truncate text-fg" title={digest.title}>
        {digest.title}
      </span>
      {digest.summary && (
        <span className="min-w-0 flex-1 truncate text-xs text-muted" title={digest.summary}>
          {digest.summary}
        </span>
      )}
      <span
        className={`min-w-0 truncate font-mono text-xs text-muted ${digest.summary ? 'max-w-[30%] shrink-0' : 'flex-1'}`}
        title={digest.projectPath ?? undefined}
      >
        {digest.projectPath === null ? 'No project recorded' : tildify(digest.projectPath)}
      </span>
      <span className="text-xs text-muted">{formatAgo(digest.updatedAt, now)}</span>
      <DigestActions digest={digest} compact />
    </li>
  )
}

function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto mt-24 max-w-md text-center">
      <p className="m-0 text-lg font-semibold text-fg">{title}</p>
      {children && <div className="mt-2 text-muted">{children}</div>}
    </div>
  )
}

function FolderPaths({ folders }: { folders: PerimeterFolder[] }) {
  return folders.map((folder, i) => (
    <Fragment key={folder.path}>
      {i > 0 && ', '}
      <code className="break-words">{tildify(folder.path)}</code>
    </Fragment>
  ))
}

/** Why the overview has no project: nothing to scan, the first read is running, or nothing was found. */
function NoProjects({ snapshot, onOpenSettings }: { snapshot: Snapshot; onOpenSettings: () => void }) {
  const api = useCockpit()
  const [failure, setFailure] = useState<string | null>(null)
  const { folders, maxDepth } = snapshot.perimeter

  // The folders themselves arrive with the next snapshot.
  const chooseFolders = (): void => {
    setFailure(null)
    api.addScanFolders().catch((error: unknown) => setFailure(rejectionText(error)))
  }

  if (folders.length === 0) {
    return (
      <Message title="No folder to scan">
        <p className="m-0">Choose the folders that hold your git repositories.</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="primary" onClick={chooseFolders}>
            Choose folders
          </Button>
          <Button onClick={onOpenSettings}>Open settings</Button>
        </div>
        {failure !== null && (
          <p role="alert" className="m-0 mt-3 text-sm text-danger">
            {failure}
          </p>
        )}
      </Message>
    )
  }
  if (snapshot.reading) {
    return (
      <Message title="Reading your projects">
        <Spinner size={14} className="mr-2 inline-block align-[-2px]" />
        Looking for git repositories under <FolderPaths folders={folders} />
      </Message>
    )
  }
  const missing = folders.filter((f) => f.found === false)
  return (
    <Message title="No projects found">
      <p className="m-0">
        There is no git repository under <FolderPaths folders={folders} /> (down to {plural(maxDepth, 'level')}).
      </p>
      {missing.length > 0 && (
        <p className="m-0 mt-1">
          Not found: <FolderPaths folders={missing} />
        </p>
      )}
      <Button className="mt-4" onClick={onOpenSettings}>
        Open settings
      </Button>
    </Message>
  )
}

interface OverviewProps {
  ui: OverviewUi
  onOpenProject: (id: string) => void
  /** Opens the page of the worktrees: all of them, or those behind a number of a row. */
  onOpenWorktrees: (entry?: WorktreesEntry) => void
  /** Opens the skill inspector. */
  onOpenSkills: () => void
  /** Opens the settings page. */
  onOpenSettings: () => void
  /** The project the developer just came back from: its button gets the keyboard focus on mount. */
  focusProjectId?: string | null
  /** Called once the focus was placed, so the caller can forget the id. */
  onFocusUsed?: () => void
}

export function Overview({ ui, onOpenProject, onOpenWorktrees, onOpenSkills, onOpenSettings, focusProjectId = null, onFocusUsed }: OverviewProps) {
  const snapshot = useSnapshot()
  const filterRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLElement>(null)
  const { scrollTopRef } = ui

  const overview = useMemo(
    () => (snapshot ? buildOverview(snapshot, ui.filter) : null),
    [snapshot, ui.filter]
  )

  // `/` focuses the filter, as in most dev tools.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      event.preventDefault()
      filterRef.current?.focus()
      filterRef.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const hasContent = snapshot !== null && snapshot.projects.length > 0
  useLayoutEffect(() => {
    if (scrollRef.current && hasContent) scrollRef.current.scrollTop = scrollTopRef.current ?? 0
  }, [hasContent, scrollTopRef])

  // Back from a project: put the keyboard focus where it was, or on the page when that project is not listed.
  const focusedRef = useRef(false)
  const rendered = snapshot !== null
  useLayoutEffect(() => {
    if (!rendered || focusedRef.current || focusProjectId === null) return
    focusedRef.current = true
    const main = scrollRef.current
    const button = main
      ? Array.from(main.querySelectorAll<HTMLElement>('[data-project-id]')).find(
          (el) => el.dataset.projectId === focusProjectId
        )
      : undefined
    ;(button ?? main)?.focus({ preventScroll: true })
    onFocusUsed?.()
  }, [rendered, focusProjectId, onFocusUsed])

  if (!snapshot || !overview) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted">
        <Spinner size={14} />
        Loading
      </div>
    )
  }

  const nothingMatches =
    overview.filtered &&
    overview.active.length +
      overview.quiet.length +
      overview.outside.length +
      overview.outsideSnoozed.length +
      overview.outsideDigests.length ===
      0

  const incompleteSessions = incompleteSessionsReason(snapshot.sessionsRead)
  // A snoozed session is open, but does not make its project active.
  const quietSnoozed = overview.quiet.reduce((sum, row) => sum + row.snoozed.length, 0)
  const exceptSnoozed = quietSnoozed === 0 ? '' : `, apart from ${plural(quietSnoozed, 'snoozed session')}`

  return (
    <div className="flex h-full flex-col">
      <TopBar
        ref={filterRef}
        snapshot={snapshot}
        summary={overview.summary}
        filter={ui.filter}
        onFilterChange={ui.setFilter}
        onOpenWorktrees={() => onOpenWorktrees()}
        onOpenSkills={onOpenSkills}
        onOpenSettings={onOpenSettings}
      />
      <main
        ref={scrollRef}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-y-auto outline-none"
        onScroll={(e) => {
          scrollTopRef.current = e.currentTarget.scrollTop
        }}
      >
        {snapshot.projects.length === 0 ? (
          <NoProjects snapshot={snapshot} onOpenSettings={onOpenSettings} />
        ) : nothingMatches ? (
          <Message title={`No project matches “${ui.filter.trim()}”`}>
            <Button onClick={() => ui.setFilter('')}>Clear the filter</Button>
          </Message>
        ) : (
          <>
            {overview.active.length > 0 && (
              <section aria-label="Active projects" className="pb-6">
                <ColumnHeader />
                <ul className="m-0 list-none p-0">
                  {overview.active.map((row) => (
                    <ProjectRowItem key={row.project.id} row={row} onOpen={onOpenProject} onOpenWorktrees={onOpenWorktrees} />
                  ))}
                </ul>
              </section>
            )}
            {overview.active.length === 0 && !overview.filtered && (
              <p className="px-4 py-6 text-muted">
                {incompleteSessions === null
                  ? `No active project: nothing is open, in flight or unmerged${exceptSnoozed}.`
                  : `No active project: nothing is in flight or unmerged, and no open session was found. ${incompleteSessions}`}
              </p>
            )}

            {overview.quiet.length > 0 && (
              <section aria-label="Quiet projects" className={SECTION_FRAME}>
                <h2>
                  <button
                    type="button"
                    aria-expanded={ui.quietOpen || overview.filtered}
                    aria-controls="quiet-projects"
                    onClick={() => ui.setQuietOpen(!ui.quietOpen)}
                    className="flex w-full items-baseline gap-2 px-4 py-1 text-left hover:bg-hover"
                  >
                    <ChevronRightIcon
                      size={12}
                      className={`text-muted ${ui.quietOpen || overview.filtered ? 'rotate-90' : ''}`}
                    />
                    <span className={SECTION_TITLE}>{plural(overview.quiet.length, 'quiet project')}</span>
                    <span className="text-sm font-normal text-muted">
                      {incompleteSessions === null
                        ? `nothing open and nothing unmerged${exceptSnoozed}`
                        : `no open session found and nothing unmerged${exceptSnoozed}`}
                    </span>
                  </button>
                </h2>
                {(ui.quietOpen || overview.filtered) && (
                  <ul id="quiet-projects" className="m-0 mt-2 list-none p-0">
                    {overview.quiet.map((row) => (
                      <QuietRow key={row.project.id} row={row} onOpen={onOpenProject} />
                    ))}
                  </ul>
                )}
              </section>
            )}

            {overview.outside.length + overview.outsideSnoozed.length > 0 && (
              <OutsideSessions
                sessions={overview.outside}
                snoozed={overview.outsideSnoozed}
                open={ui.snoozedOpen || overview.filtered}
                onOpenChange={ui.setSnoozedOpen}
              />
            )}

            {overview.outsideDigests.length > 0 && (
              <Section title="Digests outside projects" count={overview.outsideDigests.length} flush>
                <ul className="m-0 list-none p-0">
                  {overview.outsideDigests.map((d) => (
                    <OutsideDigestRow key={d.path} digest={d} />
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </main>
    </div>
  )
}
