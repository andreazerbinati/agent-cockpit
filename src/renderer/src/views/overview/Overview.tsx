import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react'
import type { Digest, SessionView } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { buildOverview, type ProjectRow } from '../../state/selectors'
import { formatAgo, plural, tildify } from '../../lib/format'
import { CLASS_LABEL } from '@shared/reasons'
import { ClassGlyph } from '../../components/ClassBadge'
import { Button } from '../../components/Button'
import { ProjectStateMark } from '../../components/ProjectStateMark'
import { SessionChip } from '../../components/SessionChip'
import { Spinner } from '../../components/Spinner'
import { ChevronRightIcon } from '../../components/icons'
import { DigestActions } from '../project/DigestsSection'
import { ProjectRowItem, ROW_GRID } from './ProjectRowItem'
import { TopBar } from './TopBar'

/** UI state of the overview that survives a visit to a project. */
export interface OverviewUi {
  filter: string
  setFilter: (value: string) => void
  quietOpen: boolean
  setQuietOpen: (open: boolean) => void
  /** Scroll offset of the list, remembered while the detail is shown. */
  scrollTopRef: RefObject<number>
}

/** Same order as the class cells of a row. */
const CLASS_COLUMNS = ['pending', 'review', 'safe'] as const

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
        className="flex w-full items-baseline gap-3 border-b border-line px-4 py-1.5 text-left hover:bg-hover"
      >
        <span className="w-48 shrink-0 truncate font-medium text-fg">{project.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{tildify(project.path)}</span>
        <ProjectStateMark project={project} />
        {counts.stashes > 0 && (
          <span className="text-xs text-muted">{plural(counts.stashes, 'stash', 'stashes')}</span>
        )}
        {counts.digests > 0 && <span className="text-xs text-muted">{plural(counts.digests, 'digest')}</span>}
        <span className="w-20 shrink-0 text-right text-xs text-muted">
          {counts.lastActivityAt > 0 ? formatAgo(counts.lastActivityAt, now) : ''}
        </span>
      </button>
    </li>
  )
}

function OutsideRow({ session }: { session: SessionView }) {
  const api = useCockpit()
  const now = useNow()
  return (
    <li className="flex items-center gap-3 border-b border-line px-4 py-1.5">
      <SessionChip session={session} />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={session.cwd}>
        {tildify(session.cwd)}
      </span>
      <span className="text-xs text-muted">{formatAgo(session.lastActivityAt, now)}</span>
      <Button
        className="h-6 px-2 text-xs"
        aria-label={`Open session ${session.title} in Claude`}
        onClick={() => fireAndForget(api.openSession(session.id))}
      >
        Open in Claude
      </Button>
    </li>
  )
}

function OutsideDigestRow({ digest }: { digest: Digest }) {
  const now = useNow()
  return (
    <li className="flex items-center gap-3 border-b border-line px-4 py-1.5">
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

interface OverviewProps {
  ui: OverviewUi
  onOpenProject: (id: string) => void
  /** The project the developer just came back from: its button gets the keyboard focus on mount. */
  focusProjectId?: string | null
  /** Called once the focus was placed, so the caller can forget the id. */
  onFocusUsed?: () => void
}

export function Overview({ ui, onOpenProject, focusProjectId = null, onFocusUsed }: OverviewProps) {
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
    overview.active.length + overview.quiet.length + overview.outside.length + overview.outsideDigests.length === 0

  return (
    <div className="flex h-full flex-col">
      <TopBar
        ref={filterRef}
        snapshot={snapshot}
        summary={overview.summary}
        filter={ui.filter}
        onFilterChange={ui.setFilter}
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
          snapshot.reading ? (
            <Message title="Reading your projects">
              <span className="inline-flex items-center gap-2">
                <Spinner size={14} />
                Looking for git repositories under <code>{tildify(snapshot.perimeter.root)}</code>
              </span>
            </Message>
          ) : (
            <Message title="No projects found">
              There is no git repository under <code>{tildify(snapshot.perimeter.root)}</code> (down to{' '}
              {plural(snapshot.perimeter.maxDepth, 'level')}).
            </Message>
          )
        ) : nothingMatches ? (
          <Message title={`No project matches “${ui.filter.trim()}”`}>
            <Button onClick={() => ui.setFilter('')}>Clear the filter</Button>
          </Message>
        ) : (
          <>
            {overview.active.length > 0 && (
              <section aria-label="Active projects">
                <ColumnHeader />
                <ul className="m-0 list-none p-0">
                  {overview.active.map((row) => (
                    <ProjectRowItem key={row.project.id} row={row} onOpen={onOpenProject} />
                  ))}
                </ul>
              </section>
            )}
            {overview.active.length === 0 && !overview.filtered && (
              <p className="px-4 py-6 text-muted">No active project: nothing is open, in flight or unmerged.</p>
            )}

            {overview.quiet.length > 0 && (
              <section aria-label="Quiet projects" className="mt-4">
                <button
                  type="button"
                  aria-expanded={ui.quietOpen || overview.filtered}
                  aria-controls="quiet-projects"
                  onClick={() => ui.setQuietOpen(!ui.quietOpen)}
                  className="flex w-full items-center gap-1.5 border-y border-line px-4 py-1.5 text-left text-muted hover:bg-hover hover:text-fg"
                >
                  <ChevronRightIcon
                    size={12}
                    className={ui.quietOpen || overview.filtered ? 'rotate-90' : ''}
                  />
                  {plural(overview.quiet.length, 'quiet project')}
                  <span className="text-xs text-faint">nothing open and nothing unmerged</span>
                </button>
                {(ui.quietOpen || overview.filtered) && (
                  <ul id="quiet-projects" className="m-0 list-none p-0">
                    {overview.quiet.map((row) => (
                      <QuietRow key={row.project.id} row={row} onOpen={onOpenProject} />
                    ))}
                  </ul>
                )}
              </section>
            )}

            {overview.outside.length > 0 && (
              <section aria-labelledby="outside-heading" className="mt-6 pb-6">
                <h2
                  id="outside-heading"
                  className="px-4 pb-1 text-xs font-semibold uppercase tracking-wide text-faint"
                >
                  Sessions outside projects
                </h2>
                <ul className="m-0 list-none border-t border-line p-0">
                  {overview.outside.map((s) => (
                    <OutsideRow key={s.id} session={s} />
                  ))}
                </ul>
              </section>
            )}

            {overview.outsideDigests.length > 0 && (
              <section
                aria-labelledby="outside-digests-heading"
                className={overview.outside.length > 0 ? 'pb-6' : 'mt-6 pb-6'}
              >
                <h2
                  id="outside-digests-heading"
                  className="px-4 pb-1 text-xs font-semibold uppercase tracking-wide text-faint"
                >
                  Digests outside projects
                </h2>
                <ul className="m-0 list-none border-t border-line p-0">
                  {overview.outsideDigests.map((d) => (
                    <OutsideDigestRow key={d.path} digest={d} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}
