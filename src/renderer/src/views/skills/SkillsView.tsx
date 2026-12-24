import { useEffect, useMemo, useRef, useState } from 'react'
import { AGENT_LABEL, SKILL_AGENTS, type Skill, type SkillsRead, type SkillWarning } from '@shared/skills'
import { useCockpit } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import {
  buildSkillsView,
  groupWarnings,
  INVOCATION_HINT,
  INVOCATION_LABEL,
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
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { TABLE, TD, TH } from '../../components/table'
import { ArrowLeftIcon, RefreshIcon, SearchIcon, WarningIcon } from '../../components/icons'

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

function SkillRow({ skill }: { skill: Skill }) {
  const now = useNow()
  return (
    <tr>
      <td className={`${TD} w-[22%]`}>
        <span className="block break-words font-medium text-fg">{skill.name}</span>
        <span className="block truncate font-mono text-xs text-faint" title={skill.path}>
          {tildify(skill.path)}
        </span>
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
      </td>
      <LastUseCell skill={skill} now={now} />
      <td className={`${TD} whitespace-nowrap text-right text-muted`} title={formatDateTime(skill.updatedAt)}>
        {formatAgo(skill.updatedAt, now)}
      </td>
    </tr>
  )
}

function AgentSection({ group, filtered }: { group: SkillGroup; filtered: boolean }) {
  const title = AGENT_LABEL[group.agent]
  return (
    <Section title={title} count={filtered ? `${group.skills.length} of ${group.total}` : group.total}>
      <table className={`${TABLE} table-fixed`} aria-label={`Skills of ${title}`}>
        <thead>
          <tr>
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
            <SkillRow key={skill.id} skill={skill} />
          ))}
        </tbody>
      </table>
    </Section>
  )
}

/**
 * The skill inspector: every skill of Claude Code, Cursor and Codex found on disk, with what it does,
 * whether the agent starts it by itself, and where it comes from. It asks the API on mount and when
 * Refresh is pressed; nothing here changes a skill.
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
                className="h-8 w-80 rounded-md border border-line-strong bg-bg pl-7 pr-2 text-sm text-fg placeholder:text-faint focus-visible:outline-offset-0"
              />
            </label>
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
        </div>
        {read && <Warnings warnings={read.warnings} />}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto pb-8">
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
            view.groups.map((group) => (
              <AgentSection key={group.agent} group={group} filtered={view.filtered} />
            ))
          ))}
      </main>
    </div>
  )
}
