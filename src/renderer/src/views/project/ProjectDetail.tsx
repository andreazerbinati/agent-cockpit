import { useEffect, useMemo, useRef } from 'react'
import type { Project } from '@shared/model'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { readFailure, sortSessions, type ReadFailure } from '../../state/selectors'
import { formatAgo, formatDateTime, humanizeCode, tildify } from '../../lib/format'
import { Button } from '../../components/Button'
import { ProjectStateMark } from '../../components/ProjectStateMark'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { ArrowLeftIcon, CloudDownIcon, CodeIcon, FolderIcon, RefreshIcon, TerminalIcon, WarningIcon } from '../../components/icons'
import { BranchesSection } from './BranchesSection'
import { CheckoutsSection } from './CheckoutsSection'
import { DigestsSection } from './DigestsSection'
import { IssuesSection } from './IssuesSection'
import { ProjectGraphPanel } from './ProjectGraphPanel'
import { SessionsSection } from './SessionsSection'
import { StashesSection } from './StashesSection'

const NOTE_TEXT: Record<string, string> = {
  'fetch-failed': 'git fetch failed',
  'merge-requests-unavailable': 'Merge requests could not be read',
  'merge-requests-partial': 'Only some merge requests were read',
  'read-failed': 'The project could not be read'
}

/** Notes the header already says through an error of its own: they are not listed twice. */
function noteIsSaidByAnError(project: Project, code: string): boolean {
  if (code === 'read-failed') return Boolean(project.local.error)
  if (code === 'fetch-failed') return Boolean(project.network.fetchError)
  if (code === 'merge-requests-unavailable') return Boolean(project.network.mergeRequestsError)
  return false
}

function Problems({ project }: { project: Project }) {
  const items: { key: string; text: string; detail?: string; fullDetail?: string; severe: boolean }[] = []
  if (project.local.error) {
    // The error is the first line of the message, cut short: the note keeps the whole detail.
    const fullDetail = project.notes.find((note) => note.code === 'read-failed')?.detail
    items.push({ key: 'local', text: 'The local read failed', detail: project.local.error, fullDetail, severe: true })
  }
  if (project.network.fetchError) {
    items.push({ key: 'fetch', text: 'git fetch failed', detail: project.network.fetchError, severe: true })
  }
  if (project.network.mergeRequestsError) {
    items.push({
      key: 'mr',
      text: 'Merge requests could not be read',
      detail: project.network.mergeRequestsError,
      severe: true
    })
  }
  if (project.network.issuesError) {
    items.push({ key: 'issues', text: 'Issues could not be read', detail: project.network.issuesError, severe: true })
  }
  for (const note of project.notes) {
    if (noteIsSaidByAnError(project, note.code)) continue
    items.push({
      key: `note-${note.code}`,
      text: NOTE_TEXT[note.code] ?? humanizeCode(note.code),
      detail: note.detail,
      severe: false
    })
  }
  if (items.length === 0) return null
  return (
    <ul aria-label="Notes and errors" className="m-0 mt-2 list-none space-y-0.5 p-0 text-sm">
      {items.map((item) => (
        <li key={item.key} className="flex items-baseline gap-1.5">
          <WarningIcon size={12} className={`translate-y-0.5 ${item.severe ? 'text-danger' : 'text-muted'}`} />
          <span className={item.severe ? 'text-danger' : 'text-fg'}>{item.text}</span>
          {item.detail && (
            <span className="min-w-0 truncate font-mono text-xs text-muted" title={item.fullDetail ?? item.detail}>
              {item.detail}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function Header({ project, onBack }: { project: Project; onBack: () => void }) {
  const api = useCockpit()
  const now = useNow()
  const reading = project.local.state === 'reading'
  const fetching = project.network.state === 'refreshing'
  const main = project.mainCheckout.path
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [project.id])
  return (
    <header className="shrink-0 border-b border-line bg-surface px-6 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack} title="Back to the overview (Esc)" className="-ml-2">
          Projects
        </Button>
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-fg outline-none">
          {project.name}
        </h1>
        <ProjectStateMark project={project} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex gap-1" role="group" aria-label="Open the main checkout">
            <Button
              icon={<CodeIcon />}
              title="Open the main checkout in the editor"
              onClick={() => fireAndForget(api.openPath(main, 'editor'))}
            >
              Editor
            </Button>
            <Button
              icon={<TerminalIcon />}
              title="Open the main checkout in the terminal"
              onClick={() => fireAndForget(api.openPath(main, 'terminal'))}
            >
              Terminal
            </Button>
            <Button
              icon={<FolderIcon />}
              title="Show the main checkout in the Finder"
              onClick={() => fireAndForget(api.openPath(main, 'finder'))}
            >
              Finder
            </Button>
          </span>
          <Button
            icon={reading ? <Spinner /> : <RefreshIcon />}
            disabled={reading}
            title="Read the local state of this project again (no network)"
            onClick={() => fireAndForget(api.refreshLocal(project.id))}
          >
            Refresh
          </Button>
          <Button
            icon={fetching ? <Spinner /> : <CloudDownIcon />}
            disabled={fetching || project.origin === null}
            title={
              project.origin === null
                ? 'This project has no remote to fetch from'
                : 'Runs git fetch --prune and reads the merge requests and the open issues of this project. Nothing else uses the network, except the automatic fetch when the settings turn it on.'
            }
            onClick={() => fireAndForget(api.refreshNetwork(project.id))}
          >
            Fetch &amp; merge requests
          </Button>
          <ThemeToggle />
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-sm text-muted">
        <span className="font-mono text-xs" title={project.path}>
          {tildify(project.path)}
        </span>
        <span>
          Default branch <code className="text-fg">{project.defaultBranch ?? 'unknown'}</code>
        </span>
        <span>
          Long-lived branches{' '}
          {project.longLivedBranches.length === 0 ? (
            'none'
          ) : (
            project.longLivedBranches.map((b) => (
              <code key={b} className="mr-1.5 text-fg">
                {b}
              </code>
            ))
          )}
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-muted">
        <span>Local state read {formatAgo(project.readAt, now)}</span>
        <span>
          {project.mergeRequestData
            ? `Merge requests read ${formatAgo(project.mergeRequestData.readAt, now)}${project.mergeRequestData.partial ? ' (partly)' : ''}`
            : 'Merge requests not read yet'}
        </span>
        <span>
          {project.network.fetchedAt === null ? 'Never fetched from here' : `Last successful fetch ${formatAgo(project.network.fetchedAt, now)}`}
        </span>
      </div>
      <Problems project={project} />
    </header>
  )
}

function ReadFailedBanner({ failure }: { failure: ReadFailure }) {
  const now = useNow()
  const { earlierReadAt } = failure
  return (
    <div role="status" className="mx-6 mt-4 rounded-md border border-danger bg-bg px-3 py-2 text-sm text-danger">
      {earlierReadAt === null ? (
        'The last read of this project failed: what is shown below may be incomplete.'
      ) : (
        <>
          The last read of this project failed. What is shown below comes from the last successful read,{' '}
          <span title={formatDateTime(earlierReadAt)}>{formatAgo(earlierReadAt, now)}</span>.
        </>
      )}
    </div>
  )
}

export function ProjectDetail({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const snapshot = useSnapshot()
  const project = snapshot?.projects.find((p) => p.id === projectId)
  const sessions = useMemo(
    () => sortSessions(snapshot?.sessions.filter((s) => s.projectId === projectId) ?? []),
    [snapshot, projectId]
  )
  const digests = useMemo(
    () => snapshot?.digests.filter((d) => d.projectId === projectId) ?? [],
    [snapshot, projectId]
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  if (!project) {
    return (
      <div className="mx-auto mt-24 max-w-md text-center">
        <p className="m-0 text-lg font-semibold text-fg">This project is no longer in the list</p>
        <p className="mt-2 text-muted">It may have been moved or deleted.</p>
        <Button className="mt-3" icon={<ArrowLeftIcon />} onClick={onBack}>
          Back to the overview
        </Button>
      </div>
    )
  }

  const failure = readFailure(project)
  return (
    <div className="flex h-full flex-col">
      <Header project={project} onBack={onBack} />
      <main className="min-h-0 flex-1 overflow-y-auto pb-8">
        {failure && <ReadFailedBanner failure={failure} />}
        <SessionsSection project={project} sessions={sessions} />
        <DigestsSection digests={digests} sessions={snapshot?.sessions ?? []} />
        <CheckoutsSection project={project} sessions={sessions} />
        {/* The keys reset both sections on another project. They differ: siblings with one key are duplicated. */}
        <ProjectGraphPanel key={`graph:${project.id}`} projectId={project.id} readAt={project.readAt} />
        <BranchesSection key={`branches:${project.id}`} project={project} sessions={sessions} />
        {project.issues && <IssuesSection data={project.issues} />}
        <StashesSection stashes={project.stashes} />
      </main>
    </div>
  )
}
