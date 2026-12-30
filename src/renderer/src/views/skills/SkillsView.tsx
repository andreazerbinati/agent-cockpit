import { useEffect, useMemo, useRef, useState } from 'react'
import { canDeleteSkill, deletableSkills, type DeletableSkill, type SkillDeletion } from '@shared/skill-deletion'
import { AGENT_LABEL, SKILL_AGENTS, type Skill, type SkillsRead, type SkillWarning } from '@shared/skills'
import { updatesInForce, type SkillUpdate, type SkillUpdateOutcome } from '@shared/skill-updates'
import { useCockpit } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import { useSelectionMode } from '../../state/useSelectionMode'
import { useSkillUpdates } from '../../state/useSkillUpdates'
import {
  buildSkillsView,
  groupWarnings,
  INVOCATION_HINT,
  INVOCATION_LABEL,
  UPDATE_HINT,
  UPDATE_LABEL,
  lastUseBracket,
  NO_SKILL_FILTERS,
  SKILL_SOURCES,
  SOURCE_HINT,
  SOURCE_LABEL,
  sourceLabel,
  warningText,
  type AgentFilter,
  type InvocationFilter,
  type SkillFilters,
  type SkillGroup,
  type SourceFilter
} from '../../state/skills'
import { formatAgo, formatDateTime, plural, tildify } from '../../lib/format'
import { Button } from '../../components/Button'
import { Section } from '../../components/Section'
import { SelectionBar } from '../../components/SelectionBar'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { TABLE, TD, TH } from '../../components/table'
import { ArrowLeftIcon, RefreshIcon, SearchIcon, WarningIcon } from '../../components/icons'
import { DeletedSkills, DeleteSkillsDialog } from './SkillDeletion'
import { UpdatedSkills, UpdateSkillsDialog, type UpdatableSkill, type UpdatedSkill } from './SkillUpdate'

type ReadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  /** `refreshing` keeps the earlier read on screen while a new one runs. */
  | { status: 'ready'; read: SkillsRead; refreshing: boolean }

const INVOCATION_FILTERS: { value: InvocationFilter; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Every skill' },
  { value: 'auto', label: 'Automatic', title: 'Skills the agent may start by itself' },
  { value: 'manual', label: 'Manual', title: 'Skills that start only when you name them' }
]

/** A row of toggle buttons of which one is pressed. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: { value: T; label: string; title?: string; count?: number }[]
  onChange: (value: T) => void
}) {
  return (
    <span role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-line-strong">
      {options.map((option) => {
        const pressed = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={`inline-flex h-7 items-center gap-1.5 border-l border-line-strong px-2.5 text-sm first:border-l-0 focus-visible:-outline-offset-2 ${
              pressed ? 'bg-hover font-medium text-fg' : 'bg-transparent text-muted hover:bg-hover hover:text-fg'
            }`}
          >
            {option.label}
            {/* The space keeps the count a separate word of the accessible name. */}
            {option.count !== undefined && ' '}
            {option.count !== undefined && <span className="text-xs text-faint">{option.count}</span>}
          </button>
        )
      })}
    </span>
  )
}

/** One line per kind of warning and skills folder; the box scrolls when the lines are many. */
function Warnings({ warnings }: { warnings: SkillWarning[] }) {
  const groups = useMemo(() => groupWarnings(warnings), [warnings])
  if (groups.length === 0) return null
  return (
    <ul aria-label="Warnings" className="m-0 mt-2 max-h-28 list-none space-y-0.5 overflow-y-auto p-0 text-sm">
      {groups.map((group) => {
        const [only] = group.names
        const single = group.names.length === 1 && only !== undefined
        return (
          <li key={`${group.agent}:${group.code}:${group.dir}`} className="flex items-baseline gap-1.5">
            <WarningIcon size={12} className="shrink-0 translate-y-0.5 text-muted" />
            <span className="shrink-0 text-fg">{warningText(group.code, group.names.length)}</span>
            <span className="shrink-0 text-muted">{AGENT_LABEL[group.agent]}</span>
            {single ? (
              <span className="min-w-0 truncate font-mono text-xs text-muted" title={`${group.dir}/${only}`}>
                {tildify(`${group.dir}/${only}`)}
              </span>
            ) : (
              <>
                <span className="max-w-[45%] shrink-0 truncate font-mono text-xs text-muted" title={group.dir}>
                  {tildify(group.dir)}
                </span>
                <span className="min-w-0 truncate text-xs text-faint" title={group.names.join('\n')}>
                  {group.names.join(', ')}
                </span>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The bracket of the last use, with its date and the number of uses as the tooltip. */
function LastUseCell({ skill, now }: { skill: Skill; now: number }) {
  const { usage } = skill
  if (usage === null) {
    const claude = skill.agent === 'claude'
    return (
      <td
        className={`${TD} whitespace-nowrap text-faint`}
        title={claude ? 'Claude Code has recorded no use of this skill' : `The uses of ${AGENT_LABEL[skill.agent]} are not read`}
      >
        {claude ? 'Never' : '—'}
      </td>
    )
  }
  return (
    <td
      className={`${TD} whitespace-nowrap text-fg`}
      title={`${formatDateTime(usage.lastUsedAt)} · ${plural(usage.count, 'use')} in all`}
    >
      {lastUseBracket(usage.lastUsedAt, now)}
    </td>
  )
}

/** The selection mode of the view, by folder: the skills that are one folder are selected together. */
interface Selecting {
  folders: ReadonlySet<string>
  onToggle: (folder: string) => void
}

/** Why the last operation left a skill as it was. */
interface Refusal {
  operation: 'deleted' | 'updated'
  reason: string
}

const UPDATE_COLOR: Record<SkillUpdate['state'], string> = {
  available: 'text-accent',
  current: 'text-faint',
  gone: 'text-muted',
  unknown: 'text-muted'
}

function SkillRow({
  skill,
  selecting,
  refusal,
  update
}: {
  skill: Skill
  selecting: Selecting | null
  refusal?: Refusal
  update?: SkillUpdate
}) {
  const now = useNow()
  return (
    <tr>
      {selecting !== null && (
        <td className={TD}>
          {canDeleteSkill(skill) && (
            <input
              type="checkbox"
              aria-label={`Select ${skill.name} of ${AGENT_LABEL[skill.agent]}`}
              checked={selecting.folders.has(skill.folder)}
              onChange={() => selecting.onToggle(skill.folder)}
              className="m-0 mt-0.5 block size-4 accent-accent"
            />
          )}
        </td>
      )}
      <td className={`${TD} w-[22%]`}>
        <span className="block break-words font-medium text-fg">{skill.name}</span>
        <span className="block truncate font-mono text-xs text-faint" title={skill.path}>
          {tildify(skill.path)}
        </span>
        {refusal !== undefined && canDeleteSkill(skill) && (
          <p role="alert" className="m-0 mt-0.5 break-words text-danger">
            Not {refusal.operation}: {refusal.reason}
          </p>
        )}
      </td>
      <td className={TD}>
        {skill.description === null ? (
          <span className="text-faint">No description</span>
        ) : (
          <span className="line-clamp-2 text-fg" title={skill.description}>
            {skill.description}
          </span>
        )}
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        <span className={skill.invocation === 'manual' ? 'text-muted' : 'text-fg'} title={INVOCATION_HINT[skill.invocation]}>
          {INVOCATION_LABEL[skill.invocation]}
        </span>
      </td>
      <td className={`${TD} w-[15%] break-words text-muted`} title={skill.installedFrom ?? undefined}>
        {sourceLabel(skill)}
        {update !== undefined && (
          <span className={`block ${UPDATE_COLOR[update.state]}`} title={update.reason ?? UPDATE_HINT[update.state]}>
            {UPDATE_LABEL[update.state]}
          </span>
        )}
        {update?.state === 'available' && update.changedLocally && (
          <span className="block text-muted" title="Its files are not those that were installed: an update overwrites them">
            Changed locally
          </span>
        )}
      </td>
      <LastUseCell skill={skill} now={now} />
      <td className={`${TD} whitespace-nowrap text-right text-muted`} title={formatDateTime(skill.updatedAt)}>
        {formatAgo(skill.updatedAt, now)}
      </td>
    </tr>
  )
}

function AgentSection({
  group,
  filtered,
  selecting,
  refusals,
  updates
}: {
  group: SkillGroup
  filtered: boolean
  selecting: Selecting | null
  /** Why the last operation left a skill as it was, by folder. */
  refusals: ReadonlyMap<string, Refusal>
  /** What the last check said of each skill, by folder. */
  updates: ReadonlyMap<string, SkillUpdate>
}) {
  const title = AGENT_LABEL[group.agent]
  return (
    <Section title={title} count={filtered ? `${group.skills.length} of ${group.total}` : group.total}>
      <table className={`${TABLE} table-fixed`} aria-label={`Skills of ${title}`}>
        <thead>
          <tr>
            {selecting !== null && (
              <th scope="col" className={`${TH} w-7`}>
                <span className="sr-only">Selected</span>
              </th>
            )}
            <th scope="col" className={`${TH} w-[22%]`}>
              Skill
            </th>
            <th scope="col" className={TH}>
              What it does
            </th>
            <th scope="col" className={`${TH} w-28`} title="Whether the agent may start the skill by itself">
              Invocation
            </th>
            <th scope="col" className={`${TH} w-[15%]`}>
              Source
            </th>
            <th scope="col" className={`${TH} w-36`} title="The last time the skill was started, by you or by the agent">
              Last used
            </th>
            <th scope="col" className={`${TH} w-24 pr-0 text-right`}>
              Changed
            </th>
          </tr>
        </thead>
        <tbody>
          {group.skills.map((skill) => (
            <SkillRow
              key={skill.id}
              skill={skill}
              selecting={selecting}
              refusal={refusals.get(skill.folder)}
              update={updates.get(skill.folder)}
            />
          ))}
        </tbody>
      </table>
    </Section>
  )
}

const NO_REFUSALS: ReadonlyMap<string, Refusal> = new Map()
const NO_UPDATES: ReadonlyMap<string, SkillUpdate> = new Map()

/**
 * The skill inspector: every skill of Claude Code, Cursor and Codex found on disk, with what it does,
 * whether the agent starts it by itself, and where it comes from. It asks the API on mount, when
 * Refresh is pressed and after a deletion or an update, and checks for updates only when asked to. The
 * selection mode deletes personal skills and updates installed ones; nothing else here changes one.
 */
export function SkillsView({ onBack }: { onBack: () => void }) {
  const api = useCockpit()
  const now = useNow()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<ReadState>({ status: 'loading' })
  const [filters, setFilters] = useState<SkillFilters>(NO_SKILL_FILTERS)
  const heading = useRef<HTMLHeadingElement>(null)
  const filterRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    let current = true
    api.getSkills().then(
      (read) => {
        if (current) setState({ status: 'ready', read, refreshing: false })
      },
      (error: unknown) => {
        if (current) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    )
    return () => {
      current = false
    }
  }, [api, attempt])

  const refresh = (): void => {
    setState((s) => (s.status === 'ready' ? { ...s, refreshing: true } : { status: 'loading' }))
    setAttempt((n) => n + 1)
  }

  // Escape goes back, unless the focus is in the filter (there it clears the text); `/` focuses the filter.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const inField = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)
      if (event.key === 'Escape' && !event.defaultPrevented && !inField) onBack()
      if (event.key === '/' && !inField && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        filterRef.current?.focus()
        filterRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const read = state.status === 'ready' ? state.read : null
  const view = useMemo(() => (read ? buildSkillsView(read, filters) : null), [read, filters])
  const check = useSkillUpdates()
  const updates = useMemo(
    () => (read && check.result ? updatesInForce(read.skills, check.result) : NO_UPDATES),
    [read, check.result]
  )
  const available = useMemo(
    () => new Map([...updates].filter(([, { state }]) => state === 'available')),
    [updates]
  )

  /** What the open dialog asks about. */
  const [confirming, setConfirming] = useState<DeletableSkill[] | null>(null)
  const [updating, setUpdating] = useState<{ skills: UpdatableSkill[]; others: number } | null>(null)
  const [updated, setUpdated] = useState<UpdatedSkill[]>([])
  const [deleted, setDeleted] = useState<DeletableSkill[]>([])
  const [refusals, setRefusals] = useState(NO_REFUSALS)
  /** The deletions of the whole read, so that one includes the skills that the filters hide. */
  const deletable = useMemo(() => deletableSkills(read?.skills ?? []), [read])
  const onPage = useMemo(
    () => new Set(view?.groups.flatMap(({ skills }) => skills.filter(canDeleteSkill).map(({ folder }) => folder))),
    [view]
  )

  /** The folders picked for an operation. */
  const { selected, bar, selectButton, start, stop, select, toggle } = useSelectionMode([...onPage], () =>
    setRefusals(NO_REFUSALS)
  )
  const selecting: Selecting | null = selected && { folders: selected, onToggle: toggle }

  /** Leaves selected only what was refused, with the reason; without refusals the mode ends. */
  const showRefusals = (operation: Refusal['operation'], refused: ReadonlyMap<string, string>): void => {
    if (refused.size === 0) return stop()
    setRefusals(new Map([...refused].map(([folder, reason]) => [folder, { operation, reason }])))
    select(refused.keys())
  }

  const updatable = selected === null ? [] : [...selected].filter((folder) => available.has(folder))
  const withUpdate = [...onPage].filter((folder) => available.has(folder))

  const confirmUpdate = (): void => {
    const skills = updatable.flatMap((folder): UpdatableSkill[] => {
      const target = deletable.get(folder)
      return target ? [{ target, changedLocally: available.get(folder)?.changedLocally ?? true }] : []
    })
    setUpdating({ skills, others: (selected?.size ?? 0) - skills.length })
  }

  const onUpdated = (skills: readonly UpdatableSkill[], outcomes: SkillUpdateOutcome[]): void => {
    setUpdating(null)
    const byFolder = new Map(outcomes.map((outcome) => [outcome.folder, outcome]))
    const done = skills.flatMap(({ target }): UpdatedSkill[] => {
      const outcome = byFolder.get(target.folder)
      return outcome?.refusal === null ? [{ target, copyInTrash: outcome.copyInTrash }] : []
    })
    setUpdated((before) => [...before, ...done])
    check.onUpdated(outcomes)
    refresh()
    showRefusals('updated', new Map(outcomes.flatMap(({ folder, refusal }) => (refusal === null ? [] : [[folder, refusal] as const]))))
  }

  const onDeleted = (targets: readonly DeletableSkill[], deletions: SkillDeletion[]): void => {
    setConfirming(null)
    const refused = new Map(deletions.flatMap((d) => (d.refusal === null ? [] : [[d.folder, d.refusal] as const])))
    const gone = targets.filter(({ folder }) => !refused.has(folder))
    const goneIds = new Set(gone.flatMap(({ skills }) => skills.map(({ id }) => id)))
    setDeleted((before) => [...before, ...gone])
    // The rows go now; the new read says what else has changed.
    setState((s) =>
      s.status === 'ready' ? { ...s, read: { ...s.read, skills: s.read.skills.filter(({ id }) => !goneIds.has(id)) } } : s
    )
    refresh()
    showRefusals('deleted', refused)
  }

  // Its row is where a refusal is shown, unless the skill is no longer on the page.
  const refusedOffPage = [...refusals].filter(([folder]) => !onPage.has(folder))

  const busy = state.status === 'loading' || (state.status === 'ready' && state.refreshing)

  const agentOptions: { value: AgentFilter; label: string; count?: number }[] = [
    { value: 'all', label: 'All agents', count: view?.counts.all },
    ...SKILL_AGENTS.map((agent) => ({ value: agent, label: AGENT_LABEL[agent], count: view?.counts[agent] }))
  ]

  // Only the sources that have a skill, and the one that is selected.
  const sourceOptions: { value: SourceFilter; label: string; title: string; count?: number }[] = [
    { value: 'all', label: 'All sources', title: 'Every skill' },
    ...SKILL_SOURCES.filter((source) => (view?.sources[source] ?? 0) > 0 || filters.source === source).map((source) => ({
      value: source,
      label: SOURCE_LABEL[source],
      title: SOURCE_HINT[source],
      count: view?.sources[source]
    }))
  ]

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-6 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack} title="Back to the overview (Esc)" className="-ml-2">
            Projects
          </Button>
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-fg outline-none">
            Skills
          </h1>
          {view && (
            <p className="m-0 text-base text-muted" aria-live="polite">
              {plural(view.counts.all, 'skill')}
              <span className="text-faint" aria-hidden="true">
                {' · '}
              </span>
              {view.automatic} the agent may start by itself
            </p>
          )}
          <div className="ml-auto flex items-center gap-2">
            <label className="relative block">
              <span className="sr-only">Filter skills</span>
              <SearchIcon size={13} className="pointer-events-none absolute left-2 top-[9px] text-faint" />
              <input
                ref={filterRef}
                type="text"
                value={filters.text}
                placeholder="Filter by name, description, source"
                onChange={(e) => setFilters((f) => ({ ...f, text: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    if (filters.text) setFilters((f) => ({ ...f, text: '' }))
                    e.currentTarget.blur()
                  }
                }}
                className="h-8 w-72 rounded-md border border-line-strong bg-bg pl-7 pr-2 text-sm text-fg placeholder:text-faint focus-visible:outline-offset-0"
              />
            </label>
            {selected === null && onPage.size > 0 && (
              <Button
                ref={selectButton}
                title="Select personal skills to delete or update"
                onClick={start}
              >
                Select
              </Button>
            )}
            <Button
              icon={busy ? <Spinner /> : <RefreshIcon />}
              disabled={busy}
              title="Read the skill folders again"
              onClick={refresh}
            >
              Refresh
            </Button>
            <ThemeToggle />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
          <Choice label="Agent" value={filters.agent} options={agentOptions} onChange={(agent) => setFilters((f) => ({ ...f, agent }))} />
          <Choice
            label="Invocation"
            value={filters.invocation}
            options={INVOCATION_FILTERS}
            onChange={(invocation) => setFilters((f) => ({ ...f, invocation }))}
          />
          <Choice
            label="Source"
            value={filters.source}
            options={sourceOptions}
            onChange={(source) => setFilters((f) => ({ ...f, source }))}
          />
          {read && <span title={formatDateTime(read.readAt)}>Skill folders read {formatAgo(read.readAt, now)}</span>}
          {view !== null && view.sources.installed > 0 && (
            <span className="flex items-center gap-2">
              <Button
                icon={check.checking ? <Spinner /> : undefined}
                disabled={check.checking}
                title="Compare the installed skills with the repositories they came from (network)"
                onClick={check.start}
              >
                Check for updates
              </Button>
              <span aria-live="polite">
                {check.result && !check.checking && (
                  <span title={formatDateTime(check.result.checkedAt)}>
                    {available.size === 0 ? 'No updates' : plural(available.size, 'update')} · checked{' '}
                    {formatAgo(check.result.checkedAt, now)}
                  </span>
                )}
              </span>
            </span>
          )}
        </div>
        {check.failure !== null && (
          <p role="alert" className="m-0 mt-2 text-sm text-danger">
            Could not check for updates: {check.failure}
          </p>
        )}
        {read && <Warnings warnings={read.warnings} />}
        {selected !== null && (
          <div className="mt-3">
            <SelectionBar
              ref={bar}
              label="Selected skills"
              selected={selected.size}
              onDelete={() => setConfirming([...selected].flatMap((folder) => deletable.get(folder) ?? []))}
              onCancel={stop}
              actions={
                view !== null &&
                view.sources.installed > 0 && (
                  <Button
                    disabled={updatable.length === 0}
                    title={
                      check.result === null
                        ? 'Check for updates first'
                        : 'Install the latest version of the selected skills that have an update'
                    }
                    onClick={confirmUpdate}
                  >
                    Update…
                  </Button>
                )
              }
            >
              {withUpdate.length > 0 && (
                <Button variant="ghost" onClick={() => select([...selected, ...withUpdate])}>
                  Select {withUpdate.length} with an update
                </Button>
              )}
            </SelectionBar>
          </div>
        )}
      </header>
      {confirming !== null && (
        <DeleteSkillsDialog
          targets={confirming}
          onClose={() => setConfirming(null)}
          onDeleted={(deletions) => onDeleted(confirming, deletions)}
        />
      )}
      {updating !== null && (
        <UpdateSkillsDialog
          skills={updating.skills}
          others={updating.others}
          onClose={() => setUpdating(null)}
          onUpdated={(outcomes) => onUpdated(updating.skills, outcomes)}
          onFailed={refresh}
        />
      )}

      <main className="min-h-0 flex-1 overflow-y-auto pb-8">
        {/* Always there, so that what is done is announced. */}
        <div className={`px-6 ${deleted.length + updated.length > 0 || refusedOffPage.length > 0 ? 'pt-4' : ''}`}>
          <DeletedSkills deleted={deleted} onDismiss={() => setDeleted([])} />
          <UpdatedSkills updated={updated} onDismiss={() => setUpdated([])} />
          {refusedOffPage.map(([folder, refusal]) => (
            <p key={folder} role="alert" className="m-0 mt-2 text-sm text-danger">
              <span className="font-mono text-xs">{tildify(folder)}</span> was not {refusal.operation}: {refusal.reason}
            </p>
          ))}
        </div>
        {state.status === 'loading' && (
          <p role="status" className="m-0 flex items-center gap-2 px-6 py-6 text-muted">
            <Spinner size={14} />
            Reading the skill folders
          </p>
        )}
        {state.status === 'error' && (
          <div role="alert" className="flex items-center gap-3 px-6 py-6">
            <span className="text-danger">Could not read the skills: {state.message}</span>
            <Button onClick={refresh}>Try again</Button>
          </div>
        )}
        {view &&
          (view.counts.all === 0 ? (
            <div className="mx-auto mt-24 max-w-md text-center">
              <p className="m-0 text-lg font-semibold text-fg">No skills found</p>
              <p className="mt-2 text-muted">
                No skill folder of Claude Code, Cursor or Codex holds a <code>SKILL.md</code>.
              </p>
            </div>
          ) : view.shown === 0 ? (
            <div className="mx-auto mt-24 max-w-md text-center">
              <p className="m-0 text-lg font-semibold text-fg">No skill matches the filters</p>
              <Button className="mt-3" onClick={() => setFilters(NO_SKILL_FILTERS)}>
                Clear the filters
              </Button>
            </div>
          ) : (
            // On its own, so that the first section is a first child, which has no rule above it.
            <div>
              {view.groups.map((group) => (
                <AgentSection
                  key={group.agent}
                  group={group}
                  filtered={view.filtered}
                  selecting={selecting}
                  refusals={refusals}
                  updates={updates}
                />
              ))}
            </div>
          ))}
      </main>
    </div>
  )
}
