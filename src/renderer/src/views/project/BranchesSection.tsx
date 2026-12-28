import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { canDelete, type BranchAtTip, type BranchDeletion } from '@shared/deletion'
import type { Branch, ItemClass, LongLivedMerge, MergeRequestState, Project, SessionView } from '@shared/model'
import { CLASS_LABEL, describeReason } from '@shared/reasons'
import { useCockpit, fireAndForget } from '../../state/cockpit'
import { useNow } from '../../state/useNow'
import {
  CLASS_ORDER,
  DEFAULT_SHOWN_CLASSES,
  classCountsOfBranches,
  filterBranches,
  cloudSessionsOnBranch,
  sessionsInCheckout
} from '../../state/selectors'
import { formatAgo, formatDateTime, relativeTo } from '../../lib/format'
import { ClassBadge, ClassGlyph } from '../../components/ClassBadge'
import { Button, LinkButton } from '../../components/Button'
import { Section } from '../../components/Section'
import { SessionChip } from '../../components/SessionChip'
import { CheckIcon } from '../../components/icons'
import { TABLE, TD, TH, TH_WRAP } from '../../components/table'
import { DeletedBranches, DeleteDialog, SelectionBar } from './BranchDeletion'
import { hasReferenceActions, ReferenceControls, useNotePopover } from './BranchReference'

const MR_STATE_LABEL: Record<MergeRequestState, string> = {
  opened: 'open',
  merged: 'merged',
  closed: 'closed',
  locked: 'locked'
}

function ClassFilter({
  shown,
  counts,
  onToggle,
  canShowAll,
  onShowAll
}: {
  shown: ReadonlySet<ItemClass>
  counts: Record<ItemClass, number>
  onToggle: (cls: ItemClass) => void
  /** Some branch is hidden by the filter. */
  canShowAll: boolean
  onShowAll: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div role="group" aria-label="Show branches by class" className="flex flex-wrap gap-1.5">
        {CLASS_ORDER.map((cls) => {
          const on = shown.has(cls)
          return (
            <button
              key={cls}
              type="button"
              aria-pressed={on}
              title={`${on ? 'Hide' : 'Show'} the branches of class ${CLASS_LABEL[cls]}`}
              onClick={() => onToggle(cls)}
              className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-sm ${
                on
                  ? 'border-line-strong bg-raised text-fg'
                  : 'border-line bg-transparent text-muted hover:bg-hover'
              }`}
            >
              <ClassGlyph cls={cls} />
              {CLASS_LABEL[cls]}
              <span className={on ? 'text-fg' : 'text-muted'}>{counts[cls]}</span>
            </button>
          )
        })}
      </div>
      {canShowAll && (
        <Button variant="ghost" onClick={onShowAll} title="Show the branches of every class">
          Show all
        </Button>
      )}
    </div>
  )
}

/** "Pending", "Pending or Needs a look", "Pending, Needs a look or Keep". */
function joinLabels(classes: readonly ItemClass[]): string {
  const labels = classes.map((cls) => CLASS_LABEL[cls])
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`
}

/** The text of the empty row: what the filter shows, and what it hides, with counts. */
function emptyRowText(project: Project, shown: ReadonlySet<ItemClass>, counts: Record<ItemClass, number>): string {
  if (project.branches.length === 0) return 'This project has no local branch.'
  const shownClasses = CLASS_ORDER.filter((cls) => shown.has(cls))
  const hidden = CLASS_ORDER.filter((cls) => !shown.has(cls) && counts[cls] > 0)
    .map((cls) => `${counts[cls]} ${CLASS_LABEL[cls]}`)
    .join(', ')
  const head = shownClasses.length === 0 ? 'No class is selected.' : `No ${joinLabels(shownClasses)} branch.`
  return `${head} Hidden: ${hidden}.`
}

function Upstream({ branch }: { branch: Branch }) {
  if (branch.upstreamGone) {
    return (
      <span title={`${branch.upstream ?? 'The upstream'} was deleted on the remote`}>
        <span className="text-fg">upstream gone</span>
        {branch.upstream && (
          <span className="block max-w-[150px] truncate font-mono text-xs text-muted">{branch.upstream}</span>
        )}
      </span>
    )
  }
  if (branch.upstream === null) return <span className="text-muted">no upstream</span>
  return (
    <span className="block max-w-[150px] truncate font-mono text-xs text-fg" title={branch.upstream}>
      {branch.upstream}
    </span>
  )
}

function MergeRequestCell({ branch }: { branch: Branch }) {
  const api = useCockpit()
  const mr = branch.mergeRequest
  if (!mr) return <span className="text-faint">–</span>
  const extra = branch.mergeRequests.length - 1
  return (
    <div className="flex flex-wrap items-center gap-x-1.5">
      <LinkButton
        title={`Open !${mr.iid} in the browser: ${mr.title}`}
        aria-label={`Open merge request ${mr.iid}: ${mr.title}`}
        onClick={() => fireAndForget(api.openMergeRequest(mr.webUrl))}
      >
        !{mr.iid}
      </LinkButton>
      <span className="text-muted">{MR_STATE_LABEL[mr.state]}</span>
      {mr.draft && <span className="rounded border border-line-strong px-1 text-xs text-muted">draft</span>}
      {mr.hasConflicts && (
        <span className="rounded border border-danger/40 px-1 text-xs text-danger">conflicts</span>
      )}
      {extra > 0 && <span className="text-xs text-muted" title="Other merge requests from this branch">+{extra}</span>}
    </div>
  )
}

/** "In origin/dev", "In origin/dev through merge request !12", "Not in origin/master". */
function longLivedMergeLabel(merge: LongLivedMerge): string {
  if (merge.state === 'no') return `Not in ${merge.longLived}`
  if (merge.state === 'tip') return `In ${merge.longLived}`
  return `In ${merge.longLived} through merge request !${merge.iid ?? '?'}`
}

/** Every long-lived branch of the project, marked by whether it has the work of the branch. */
function LongLivedCell({ merges }: { merges: readonly LongLivedMerge[] }) {
  if (merges.length === 0) return <span className="text-faint">–</span>
  return (
    <ul className="m-0 flex max-w-[220px] list-none flex-wrap gap-x-2.5 gap-y-0.5 p-0">
      {merges.map((merge) => {
        const label = longLivedMergeLabel(merge)
        return (
          <li
            key={merge.longLived}
            title={label}
            aria-label={label}
            className={`inline-flex items-center gap-1 whitespace-nowrap font-mono text-xs ${
              merge.state === 'no' ? 'text-faint' : 'text-fg'
            }`}
          >
            {merge.state === 'no' ? <span aria-hidden="true">–</span> : <CheckIcon size={12} />}
            {merge.longLived.replace(/^origin\//, '')}
            {merge.state === 'merge-request' && <span className="text-muted">!{merge.iid}</span>}
          </li>
        )
      })}
    </ul>
  )
}

function SessionsCell({ sessions }: { sessions: SessionView[] }) {
  if (sessions.length === 0) return <span className="text-faint">–</span>
  return (
    <div className="flex max-w-[160px] flex-wrap gap-1">
      {sessions.map((s) => (
        <SessionChip key={s.id} session={s} />
      ))}
    </div>
  )
}

function Ahead({ branch }: { branch: Branch }) {
  const local = branch.localOnlyCommits ?? 0
  if (branch.ahead === 0 && local === 0) return <span className="text-faint">–</span>
  return (
    <div className="whitespace-nowrap">
      {branch.ahead > 0 && <div className="text-fg">{branch.ahead} ahead</div>}
      {local > 0 && (
        <div className="text-muted" title="Commits that exist on no remote branch">
          {local} local only
        </div>
      )}
    </div>
  )
}

/** The selection mode of the table: the branches picked for deletion. */
interface Selection {
  names: ReadonlySet<string>
  /** The class filter of before the mode, which leaving it brings back. */
  shownBefore: ReadonlySet<ItemClass>
}

const NO_REFUSALS: ReadonlyMap<string, string> = new Map()

export function BranchesSection({ project, sessions }: { project: Project; sessions: SessionView[] }) {
  const now = useNow()
  const [shown, setShown] = useState<ReadonlySet<ItemClass>>(() => new Set(DEFAULT_SHOWN_CLASSES))
  const counts = useMemo(() => classCountsOfBranches(project.branches), [project.branches])
  const rows = useMemo(() => filterBranches(project.branches, shown), [project.branches, shown])
  const note = useNotePopover(project.id, (name) => rows.some((b) => b.name === name && hasReferenceActions(b)))

  const [selection, setSelection] = useState<Selection | null>(null)
  /** The branches the open dialog asks about. */
  const [confirming, setConfirming] = useState<Branch[] | null>(null)
  const [deleted, setDeleted] = useState<BranchAtTip[]>([])
  /** Why the last deletion left a branch, by name. */
  const [refusals, setRefusals] = useState(NO_REFUSALS)
  const selecting = selection !== null
  const selectable = rows.filter(canDelete)
  const safe = selectable.filter((b) => b.verdict.class === 'safe')

  // Only what is on the page stays selected, whether the filter or a new snapshot hid the rest.
  if (selection !== null) {
    const names = new Set(selectable.filter((b) => selection.names.has(b.name)).map((b) => b.name))
    if (names.size < selection.names.size) setSelection({ ...selection, names })
  }

  // A refused branch may have changed class, or be gone: its row cannot say why it was not deleted.
  const refusedOffPage = [...refusals].filter(([name]) => !rows.some((b) => b.name === name))

  const bar = useRef<HTMLDivElement>(null)
  const selectButton = useRef<HTMLButtonElement>(null)
  const wasSelecting = useRef(false)
  useEffect(() => {
    // Each of the two goes away with the change that brings the other.
    if (selecting) bar.current?.focus()
    else if (wasSelecting.current) selectButton.current?.focus()
    wasSelecting.current = selecting
  }, [selecting])

  const startSelecting = (): void => {
    setSelection({ names: new Set(), shownBefore: shown })
    // The filter hides them by default, and they are the ones there is most reason to delete.
    setShown(new Set([...shown, 'safe']))
  }

  const stopSelecting = (): void => {
    if (selection === null) return
    setShown(selection.shownBefore)
    setSelection(null)
    setRefusals(NO_REFUSALS)
  }

  const onEscape = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    stopSelecting()
  })
  useEffect(() => {
    if (!selecting) return
    // Before the listener of the view, on the window, which would go back to the overview.
    const listener = (event: KeyboardEvent): void => onEscape(event)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [selecting])

  const select = (names: Iterable<string>): void => {
    if (selection !== null) setSelection({ ...selection, names: new Set(names) })
  }

  const toggleSelected = (name: string): void => {
    const names = new Set(selection?.names)
    if (!names.delete(name)) names.add(name)
    select(names)
  }

  const onDeleted = (deletions: BranchDeletion[]): void => {
    setConfirming(null)
    setDeleted((before) => [...before, ...deletions.filter((d) => d.refusal === null)])
    const refused = deletions.flatMap((d) => (d.refusal === null ? [] : [[d.branch, d.refusal] as const]))
    if (refused.length === 0) {
      stopSelecting()
      return
    }
    setRefusals(new Map(refused))
    select(refused.map(([name]) => name))
  }

  const toggle = (cls: ItemClass): void => {
    setShown((prev) => {
      const next = new Set(prev)
      if (next.has(cls)) next.delete(cls)
      else next.add(cls)
      return next
    })
  }

  const showAll = (): void => setShown(new Set(CLASS_ORDER))
  const sessionsOf = (b: Branch): SessionView[] => {
    const path = b.checkedOutInMain ? project.mainCheckout.path : b.worktreePath
    // A cloud session is in no checkout: it goes with the branch it works on.
    return [...(path ? sessionsInCheckout(sessions, path) : []), ...cloudSessionsOnBranch(sessions, b)]
  }
  const total = project.branches.length

  return (
    <Section
      title="Branches"
      count={rows.length === total ? total : `${rows.length} of ${total}`}
      beside={
        <ClassFilter
          shown={shown}
          counts={counts}
          onToggle={toggle}
          canShowAll={rows.length < total}
          onShowAll={showAll}
        />
      }
      aside={
        !selecting &&
        project.branches.some(canDelete) && (
          <Button ref={selectButton} title="Select local branches to delete" onClick={startSelecting}>
            Select
          </Button>
        )
      }
    >
      {note.refusal}
      {note.popover}
      <DeletedBranches deleted={deleted} onDismiss={() => setDeleted([])} />
      {refusedOffPage.map(([name, refusal]) => (
        <p key={name} role="alert" className="m-0 mb-2 text-sm text-danger">
          <span className="font-mono text-xs">{name}</span> was not deleted: {refusal}
        </p>
      ))}
      {selection !== null && (
        <SelectionBar
          ref={bar}
          selected={selection.names.size}
          safe={safe.length}
          onSelectSafe={() => select([...selection.names, ...safe.map((b) => b.name)])}
          onDelete={() => setConfirming(selectable.filter((b) => selection.names.has(b.name)))}
          onCancel={stopSelecting}
        />
      )}
      {confirming !== null && (
        <DeleteDialog
          projectId={project.id}
          branches={confirming}
          onClose={() => setConfirming(null)}
          onDeleted={onDeleted}
        />
      )}
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              {selecting && (
                <th className={TH}>
                  <span className="sr-only">Selected</span>
                </th>
              )}
              <th className={TH}>Branch</th>
              <th className={TH}>Branch class</th>
              <th className={TH}>Reason</th>
              <th
                className={TH}
                title="Whether each long-lived branch has the work of the branch: it contains the tip, or a merged merge request put it there"
              >
                In long-lived
              </th>
              <th className={TH}>Merge request</th>
              <th className={TH}>Sessions</th>
              <th className={TH}>Worktree</th>
              <th className={TH_WRAP} title="Commits ahead of the upstream, and commits that are on no remote branch">
                Ahead / local only
              </th>
              <th className={TH}>Upstream</th>
              <th className={TH}>Tip</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={selecting ? 11 : 10} className={`${TD} text-muted`}>
                  {emptyRowText(project, shown, counts)}
                </td>
              </tr>
            )}
            {rows.map((b) => (
              <tr key={b.name}>
                {selection !== null && (
                  <td className={`${TD} w-7`}>
                    {canDelete(b) && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${b.name}`}
                        checked={selection.names.has(b.name)}
                        onChange={() => toggleSelected(b.name)}
                        className="m-0 mt-0.5 block size-4 accent-accent"
                      />
                    )}
                  </td>
                )}
                <td className={`${TD} whitespace-nowrap`}>
                  <div className="flex flex-wrap items-center gap-x-1.5">
                    <span className="font-mono text-xs text-fg">{b.name}</span>
                    {b.unmerged && (
                      <span
                        className="rounded border border-line-strong px-1 text-xs text-fg"
                        title="Its work is not in a long-lived branch and not in a merged merge request"
                      >
                        Unmerged
                      </span>
                    )}
                    {b.isLongLived && <span className="text-xs text-muted">long-lived</span>}
                  </div>
                  <ReferenceControls projectId={project.id} branch={b} onOpen={note.open} />
                  {refusals.has(b.name) && (
                    <p role="alert" className="m-0 mt-0.5 w-[140px] whitespace-normal break-words text-danger">
                      Not deleted: {refusals.get(b.name)}
                    </p>
                  )}
                </td>
                <td className={TD}>
                  <ClassBadge cls={b.verdict.class} />
                </td>
                <td className={`${TD} max-w-[280px] text-muted`}>{describeReason(b.verdict)}</td>
                <td className={TD}>
                  <LongLivedCell merges={b.longLivedMerges} />
                </td>
                <td className={TD}>
                  <MergeRequestCell branch={b} />
                </td>
                <td className={TD}>
                  <SessionsCell sessions={sessionsOf(b)} />
                </td>
                <td className={TD}>
                  {b.checkedOutInMain ? (
                    <span className="text-muted">Main checkout</span>
                  ) : b.worktreePath ? (
                    <span className="block max-w-[180px] truncate font-mono text-xs text-fg" title={b.worktreePath}>
                      {relativeTo(b.worktreePath, project.path)}
                    </span>
                  ) : (
                    <span className="text-faint">–</span>
                  )}
                </td>
                <td className={TD}>
                  <Ahead branch={b} />
                </td>
                <td className={`${TD} whitespace-nowrap`}>
                  <Upstream branch={b} />
                </td>
                <td className={`${TD} whitespace-nowrap text-muted`} title={formatDateTime(b.tipDate)}>
                  {formatAgo(b.tipDate, now)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
