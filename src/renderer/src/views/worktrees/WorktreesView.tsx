import { useEffect, useMemo, useRef, useState } from 'react'
import type { ItemClass } from '@shared/model'
import type { WorktreeDeletion } from '@shared/worktree-deletion'
import { useCockpit, useSnapshot, fireAndForget } from '../../state/cockpit'
import { CLASS_ORDER } from '../../state/selectors'
import { filterWorktrees, listWorktrees, worktreeKey, type WorktreeRow } from '../../state/worktrees'
import { useSelectionMode } from '../../state/useSelectionMode'
import { plural, relativeTo } from '../../lib/format'
import { Button } from '../../components/Button'
import { ClassFilter } from '../../components/ClassFilter'
import { Section } from '../../components/Section'
import { SelectionBar } from '../../components/SelectionBar'
import { Spinner } from '../../components/Spinner'
import { ThemeToggle } from '../../components/ThemeToggle'
import { WorktreeCells, WorktreeHeaders } from '../../components/WorktreeCells'
import { ArrowLeftIcon, RefreshIcon } from '../../components/icons'
import { TABLE, TD, TH } from '../../components/table'
import { DeletedWorktrees, DeleteWorktreesDialog, type DeletedWorktree } from './WorktreeDeletion'

const NO_REFUSALS: ReadonlyMap<string, string> = new Map()

/** What the page shows first: every worktree, or those behind a number of the overview. */
export interface WorktreesEntry {
  projectId: string | null
  dirtyOnly: boolean
}

export const EVERY_WORKTREE: WorktreesEntry = { projectId: null, dirtyOnly: false }

const nameOf = (row: WorktreeRow): string => `${row.project.name} ${relativeTo(row.worktree.path, row.project.path)}`

/** The extra worktrees of every project, which can be deleted together. Main checkouts are not listed. */
export function WorktreesView({ entry, onBack }: { entry: WorktreesEntry; onBack: () => void }) {
  const api = useCockpit()
  const snapshot = useSnapshot()
  const heading = useRef<HTMLHeadingElement>(null)
  const [chosenProject, setChosenProject] = useState(entry.projectId)
  const [dirtyOnly, setDirtyOnly] = useState(entry.dirtyOnly)
  const [classes, setClasses] = useState<ReadonlySet<ItemClass>>(() => new Set(CLASS_ORDER))
  /** The rows the open dialog asks about. */
  const [confirming, setConfirming] = useState<WorktreeRow[] | null>(null)
  const [deleted, setDeleted] = useState<DeletedWorktree[]>([])
  /** Why the last deletion left a worktree, by key, with the name its row had. */
  const [refusals, setRefusals] = useState(NO_REFUSALS)
  const [refusedNames, setRefusedNames] = useState(NO_REFUSALS)

  const all = useMemo(() => (snapshot === null ? [] : listWorktrees(snapshot)), [snapshot])
  const projects = useMemo(() => (snapshot?.projects ?? []).filter((p) => p.worktrees.length > 0 || p.id === chosenProject), [
    snapshot,
    chosenProject
  ])
  // A project that is no longer in the perimeter has no row and no option.
  const projectId = projects.some((p) => p.id === chosenProject) ? chosenProject : null
  const { rows, classCounts, dirtyCount } = useMemo(
    () => filterWorktrees(all, { projectId, classes, dirtyOnly }),
    [all, projectId, classes, dirtyOnly]
  )

  const selectable = rows.filter((row) => row.protection === null)
  const safe = selectable.filter((row) => row.worktree.verdict.class === 'safe')
  const { selected, bar, selectButton, start, stop, select, toggle } = useSelectionMode(
    selectable.map((row) => row.key),
    () => setRefusals(NO_REFUSALS)
  )
  // A refused worktree may be gone, or hidden by a filter: its row cannot say why it was not deleted.
  const refusedOffPage = [...refusals].filter(([key]) => !rows.some((row) => row.key === key))

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // In the list of the projects, Escape closes the list.
      if (event.key !== 'Escape' || event.defaultPrevented || event.target instanceof HTMLSelectElement) return
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const onDeleted = (deletions: WorktreeDeletion[]): void => {
    const asked = new Map((confirming ?? []).map((row) => [row.key, row]))
    setConfirming(null)
    setDeleted((before) => [
      ...before,
      ...deletions.flatMap((deletion) => {
        const row = asked.get(worktreeKey(deletion))
        if (deletion.refusal !== null || row === undefined) return []
        const { project, worktree } = row
        const folder = relativeTo(worktree.path, project.path)
        return [{ deletion, projectName: project.name, folder, onBranch: worktree.branch !== null }]
      })
    ])
    const refused = deletions.flatMap((d) => (d.refusal === null ? [] : [[worktreeKey(d), d.refusal] as const]))
    if (refused.length === 0) {
      stop()
      return
    }
    setRefusals(new Map(refused))
    setRefusedNames(new Map([...asked].map(([key, row]) => [key, nameOf(row)])))
    select(refused.map(([key]) => key))
  }

  const toggleClass = (cls: ItemClass): void => {
    const next = new Set(classes)
    if (!next.delete(cls)) next.add(cls)
    setClasses(next)
  }
  const showAll = (): void => {
    setChosenProject(null)
    setDirtyOnly(false)
    setClasses(new Set(CLASS_ORDER))
  }

  const reading = snapshot?.reading ?? true
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-6 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack} title="Back to the overview (Esc)" className="-ml-2">
            Projects
          </Button>
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-fg outline-none">
            Worktrees
          </h1>
          <p className="m-0 text-base text-muted">
            {plural(all.length, 'extra worktree')} in {plural(projects.filter((p) => p.worktrees.length > 0).length, 'project')}
          </p>
          <div className="ml-auto flex items-center gap-2">
            <Button
              icon={reading ? <Spinner /> : <RefreshIcon />}
              disabled={reading}
              title="Read the local state of every project again (no network)"
              onClick={() => fireAndForget(api.refreshLocal())}
            >
              Refresh
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto pb-8">
        <Section
          title="Extra worktrees"
          count={rows.length === all.length ? all.length : `${rows.length} of ${all.length}`}
          beside={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Project"
                value={projectId ?? ''}
                onChange={(event) => setChosenProject(event.target.value === '' ? null : event.target.value)}
                className="h-7 max-w-60 rounded-md border border-line-strong bg-bg px-1.5 text-sm text-fg"
              >
                <option value="">Every project</option>
                {[...projects]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.worktrees.length})
                    </option>
                  ))}
              </select>
              <button
                type="button"
                aria-pressed={dirtyOnly}
                title="Show only the worktrees with modified or untracked files"
                onClick={() => setDirtyOnly(!dirtyOnly)}
                className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-sm ${
                  dirtyOnly ? 'border-line-strong bg-raised text-fg' : 'border-line bg-transparent text-muted hover:bg-hover'
                }`}
              >
                Dirty only <span>{dirtyCount}</span>
              </button>
              <ClassFilter
                rows="worktrees"
                shown={classes}
                counts={classCounts}
                onToggle={toggleClass}
                canShowAll={rows.length < all.length}
                onShowAll={showAll}
              />
            </div>
          }
          aside={
            selected === null &&
            all.length > 0 && (
              <Button ref={selectButton} title="Select worktrees to delete" onClick={start}>
                Select
              </Button>
            )
          }
        >
          <DeletedWorktrees deleted={deleted} onDismiss={() => setDeleted([])} />
          {refusedOffPage.map(([key, refusal]) => (
            <p key={key} role="alert" className="m-0 mb-2 text-sm text-danger">
              {refusedNames.get(key)} was not deleted: {refusal}
            </p>
          ))}
          {selected !== null && (
            <SelectionBar
              ref={bar}
              label="Selected worktrees"
              selected={selected.size}
              safe={safe.length}
              onSelectSafe={() => select([...selected, ...safe.map((row) => row.key)])}
              onDelete={() => setConfirming(selectable.filter((row) => selected.has(row.key)))}
              onCancel={stop}
            />
          )}
          {confirming !== null && (
            <DeleteWorktreesDialog rows={confirming} onClose={() => setConfirming(null)} onDeleted={onDeleted} />
          )}
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead>
                <tr>
                  {selected !== null && (
                    <th className={TH}>
                      <span className="sr-only">Selected</span>
                    </th>
                  )}
                  <th className={TH}>Project</th>
                  <WorktreeHeaders first="Worktree" />
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={selected === null ? 7 : 8} className={`${TD} text-muted`}>
                      {all.length === 0 ? 'No project has an extra worktree.' : 'The filters hide every worktree.'}
                    </td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.key} className={row.worktree.missing ? 'opacity-75' : ''}>
                    {selected !== null && (
                      <td className={`${TD} w-7`}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${nameOf(row)}`}
                          checked={selected.has(row.key)}
                          disabled={row.protection !== null}
                          onChange={() => toggle(row.key)}
                          className="m-0 mt-0.5 block size-4 accent-accent"
                        />
                      </td>
                    )}
                    <td className={`${TD} whitespace-nowrap font-medium text-fg`} title={row.project.path}>
                      {row.project.name}
                    </td>
                    <WorktreeCells project={row.project} worktree={row.worktree} sessions={row.sessions}>
                      {selected !== null && row.protection !== null && !refusals.has(row.key) && (
                        <p className="m-0 mt-0.5 max-w-[320px] break-words text-xs text-muted">Cannot be deleted: {row.protection}</p>
                      )}
                      {refusals.has(row.key) && (
                        <p role="alert" className="m-0 mt-0.5 max-w-[320px] break-words text-danger">
                          Not deleted: {refusals.get(row.key)}
                        </p>
                      )}
                    </WorktreeCells>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </main>
    </div>
  )
}
