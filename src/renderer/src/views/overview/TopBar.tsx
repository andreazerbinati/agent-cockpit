import { forwardRef } from 'react'
import type { PerimeterFolder, Snapshot } from '@shared/model'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { hasGitHubProject, oldestLocalRead, oldestMergeRequestRead, type Summary } from '../../state/selectors'
import { autoFetchLabel, formatAgo, formatDuration, plural, tildify } from '../../lib/format'
import {
  STORE_MISSING_TOOLTIP,
  cloudNotice,
  incompleteSessionsReason,
  skippedRecordsDetail,
  skippedRecordsLabel
} from '../../lib/session-notices'
import { CLASS_LABEL } from '@shared/reasons'
import { ClassGlyph } from '../../components/ClassBadge'
import { Button } from '../../components/Button'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { CloudDownIcon, GearIcon, InfoIcon, RefreshIcon, SearchIcon, SkillIcon, WarningIcon, WorktreeIcon } from '../../components/icons'

export const FETCH_TOOLTIP =
  'Runs git fetch --prune in every project with a remote and reads its merge requests with glab and its open issues with gh. Nothing else uses the network, except the automatic fetch when the settings turn it on.'

function SummaryLine({ summary, sessionsRead }: { summary: Summary; sessionsRead: Snapshot['sessionsRead'] }) {
  const incomplete = incompleteSessionsReason(sessionsRead)
  return (
    <p className="m-0 flex items-baseline gap-2 text-base" aria-live="polite">
      {summary.waiting > 0 ? (
        <span className="font-semibold text-accent">
          {plural(summary.waiting, 'session')} waiting for you
        </span>
      ) : (
        <span className="text-muted" title={incomplete ?? undefined}>
          {incomplete === null ? 'Nothing is waiting for you' : 'No session found waiting for you'}
        </span>
      )}
      <span className="text-faint" aria-hidden="true">·</span>
      <span className="text-fg">{summary.running} running</span>
      <span className="text-faint" aria-hidden="true">·</span>
      <span className="text-fg">{plural(summary.activeProjects, 'active project')}</span>
      {summary.snoozed > 0 && (
        <>
          <span className="text-faint" aria-hidden="true">·</span>
          <span className="text-muted">{summary.snoozed} snoozed</span>
        </>
      )}
      {summary.problems > 0 && (
        <>
          <span className="text-faint" aria-hidden="true">·</span>
          <span className="font-semibold text-danger">
            {`${plural(summary.problems, 'project')} with errors`}
          </span>
        </>
      )}
    </p>
  )
}

const LEGEND_CLASSES = ['pending', 'review', 'safe'] as const

/** What the glyphs of the class columns mean, so the counts read without hovering. */
function ClassLegend() {
  return (
    <span aria-label="Classes" role="group" className="ml-auto flex items-center gap-3 whitespace-nowrap text-xs text-muted">
      {LEGEND_CLASSES.map((cls) => (
        <span key={cls} className="inline-flex items-center gap-1">
          <ClassGlyph cls={cls} />
          {CLASS_LABEL[cls]}
        </span>
      ))}
    </span>
  )
}

function Notice({ icon, children, title }: { icon: 'info' | 'warning'; children: string; title?: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-fg" title={title}>
      {icon === 'warning' ? <WarningIcon size={12} className="text-muted" /> : <InfoIcon size={12} className="text-muted" />}
      {children}
    </span>
  )
}

/** What is scanned, and which of the scanned folders do not exist. Nothing when no folder is scanned. */
function PerimeterStatus({ folders }: { folders: PerimeterFolder[] }) {
  const [first] = folders
  if (first === undefined) return null
  const missing = folders.filter((f) => f.found === false)
  return (
    <>
      <span title={folders.map((f) => f.path).join('\n')}>
        Scanning {folders.length === 1 ? <code>{tildify(first.path)}</code> : plural(folders.length, 'folder')}
      </span>
      {missing.length > 0 && (
        <Notice icon="warning" title={missing.map((f) => f.path).join('\n')}>
          {`${plural(missing.length, 'scanned folder')} not found`}
        </Notice>
      )}
    </>
  )
}

/** How often every project is fetched by itself, and when next. Nothing when that is off. */
function AutoFetchStatus({ autoFetch, fetching, now }: { autoFetch: Snapshot['autoFetch']; fetching: boolean; now: number }) {
  const { minutes, nextAt } = autoFetch
  if (minutes === 0) return null
  const next = nextAt === null || fetching ? '' : nextAt <= now ? ', due now' : `, next in ${formatDuration(nextAt - now)}`
  return (
    <span title="Runs by itself while the app is open, and waits while the computer has no connection. Change it in the settings.">
      {`Automatic fetch ${autoFetchLabel(minutes).toLowerCase()}${next}`}
    </span>
  )
}

interface TopBarProps {
  snapshot: Snapshot
  summary: Summary
  filter: string
  onFilterChange: (value: string) => void
  onOpenWorktrees: () => void
  onOpenSkills: () => void
  onOpenSettings: () => void
}

export const TopBar = forwardRef<HTMLInputElement, TopBarProps>(function TopBar(
  { snapshot, summary, filter, onFilterChange, onOpenWorktrees, onOpenSkills, onOpenSettings },
  filterRef
) {
  const api = useCockpit()
  const now = useNow()
  const mrRead = oldestMergeRequestRead(snapshot.projects)
  const fetching = snapshot.projects.some((p) => p.network.state === 'refreshing')
  const { sessionsRead, tools } = snapshot
  const cloud = cloudNotice(sessionsRead)

  return (
    <header className="shrink-0 border-b border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <h1 className="text-base font-semibold tracking-tight text-fg">Agent Cockpit</h1>
        <SummaryLine summary={summary} sessionsRead={sessionsRead} />
        <div className="ml-auto flex items-center gap-2">
          <label className="relative block">
            <span className="sr-only">Filter projects</span>
            <SearchIcon size={13} className="pointer-events-none absolute left-2 top-[9px] text-faint" />
            <input
              ref={filterRef}
              type="text"
              value={filter}
              placeholder="Filter projects, branches, sessions, digests"
              onChange={(e) => onFilterChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (filter) onFilterChange('')
                  e.currentTarget.blur()
                }
              }}
              className="h-8 w-80 rounded-md border border-line-strong bg-bg pl-7 pr-7 text-sm text-fg placeholder:text-faint focus-visible:outline-offset-0"
            />
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2 top-[7px] rounded border border-line-strong px-1 text-xs leading-4 text-faint"
            >
              /
            </kbd>
          </label>
          <Button
            icon={snapshot.reading ? <Spinner /> : <RefreshIcon />}
            disabled={snapshot.reading}
            title="Read the local state of every project again (no network)"
            onClick={() => fireAndForget(api.refreshLocal())}
          >
            Refresh
          </Button>
          <Button
            icon={fetching ? <Spinner /> : <CloudDownIcon />}
            disabled={fetching}
            title={FETCH_TOOLTIP}
            onClick={() => fireAndForget(api.refreshNetwork())}
          >
            Fetch &amp; merge requests
          </Button>
          <Button icon={<WorktreeIcon />} title="The extra worktrees of every project, and deleting them" onClick={onOpenWorktrees}>
            Worktrees
          </Button>
          <Button
            icon={<SkillIcon />}
            title="The skills of Claude Code, Cursor and Codex found on this computer"
            onClick={onOpenSkills}
          >
            Skills
          </Button>
          <Button icon={<GearIcon />} title="The scanned folders, the long-lived branches, the automatic fetch and the applications the cockpit opens" onClick={onOpenSettings}>
            Settings
          </Button>
          <ThemeToggle />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-1 text-xs text-muted">
        <span title="The oldest local read among the projects that were read without error">
          Local state read {formatAgo(oldestLocalRead(snapshot), now)}
        </span>
        <span title="The oldest merge request read among the projects that have one">
          {mrRead === null ? 'Merge requests not read yet' : `Merge requests read ${formatAgo(mrRead, now)}`}
        </span>
        {sessionsRead.cloud.readAt !== null && (
          <span title="When the Claude desktop app last got the list of cloud sessions from claude.ai. It does so only while it is open">
            Cloud sessions as of {formatAgo(sessionsRead.cloud.readAt, now)}
          </span>
        )}
        <AutoFetchStatus autoFetch={snapshot.autoFetch} fetching={fetching} now={now} />
        <PerimeterStatus folders={snapshot.perimeter.folders} />
        {snapshot.reading && (
          <span className="inline-flex items-center gap-1 text-fg">
            <Spinner />
            Reading projects
          </span>
        )}
        {snapshot.fromDisk && (
          <Notice icon="info" title="Shown from the copy saved when the app last ran; a fresh read is replacing it">
            Showing the copy saved at the last run
          </Notice>
        )}
        {!sessionsRead.storeFound && (
          <Notice icon="warning" title={STORE_MISSING_TOOLTIP}>
            Claude session store not found
          </Notice>
        )}
        {cloud !== null && (
          <Notice icon={cloud.icon} title={cloud.tooltip}>
            {cloud.label}
          </Notice>
        )}
        {sessionsRead.warnings.length > 0 && (
          <Notice icon="warning" title={skippedRecordsDetail(sessionsRead.warnings)}>
            {skippedRecordsLabel(sessionsRead.warnings)}
          </Notice>
        )}
        {tools.git === null && <Notice icon="warning">git was not found: nothing can be read</Notice>}
        {tools.glab === null && (
          <Notice icon="warning" title="Install and sign in to glab to read merge requests">
            glab not found: merge requests unavailable
          </Notice>
        )}
        {tools.gh === null && hasGitHubProject(snapshot.projects) && (
          <Notice icon="warning" title="Install and sign in to gh to read the open issues of GitHub repositories">
            gh not found: issues unavailable
          </Notice>
        )}
        <ClassLegend />
      </div>
    </header>
  )
})
