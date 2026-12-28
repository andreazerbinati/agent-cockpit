// Deleting local branches from the branch table: the bar of the selection mode, the dialog that
// confirms the deletion and the list of what was deleted.
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { BranchAtTip, BranchDeletion } from '@shared/deletion'
import type { Branch } from '@shared/model'
import { describeReason } from '@shared/reasons'
import { useCockpit } from '../../state/cockpit'
import { plural } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { Button } from '../../components/Button'
import { ClassBadge } from '../../components/ClassBadge'
import { WarningIcon } from '../../components/icons'

export function SelectionBar({
  ref,
  selected,
  safe,
  onSelectSafe,
  onDelete,
  onCancel
}: {
  ref: Ref<HTMLDivElement>
  /** How many branches are selected. */
  selected: number
  /** How many Safe to clean branches are on the page. */
  safe: number
  onSelectSafe: () => void
  onDelete: () => void
  onCancel: () => void
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-label="Selected branches"
      className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-line-strong bg-raised px-3 py-1.5 text-sm outline-none"
    >
      <span aria-live="polite">{selected} selected</span>
      {safe > 0 && (
        <Button variant="ghost" onClick={onSelectSafe}>
          Select all safe to clean ({safe})
        </Button>
      )}
      <div className="ml-auto flex gap-2">
        <Button variant="danger" disabled={selected === 0} onClick={onDelete}>
          Delete…
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/** The commits that would be lost, by branch; null while they are being counted. */
type Lost = ReadonlyMap<string, number | null> | null

function BranchList({ branches, lost }: { branches: readonly Branch[]; lost: Lost }) {
  return (
    <ul className="m-0 mt-1.5 list-none space-y-2 p-0">
      {branches.map((branch) => {
        const commits = lost?.get(branch.name)
        return (
          <li key={branch.name}>
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="break-all font-mono text-xs text-fg">{branch.name}</span>
              <ClassBadge cls={branch.verdict.class} />
            </div>
            <div className="text-muted">{describeReason(branch.verdict)}</div>
            {commits === null && <div className="text-danger">The commits that would be lost could not be counted</div>}
            {typeof commits === 'number' && commits > 0 && (
              <div className="text-danger">{plural(commits, 'commit')} would be lost</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Confirms the deletion of `branches`, as they were when it opened: they do not follow the snapshot. */
export function DeleteDialog({
  projectId,
  branches,
  onClose,
  onDeleted
}: {
  projectId: string
  branches: readonly Branch[]
  onClose: () => void
  /** Called with what became of each branch; the dialog is still open. */
  onDeleted: (deletions: BranchDeletion[]) => void
}) {
  const api = useCockpit()
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const [targets] = useState<BranchAtTip[]>(() => branches.map(({ name, sha }) => ({ branch: name, tip: sha })))
  const [lost, setLost] = useState<Lost>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const safe = branches.filter((b) => b.verdict.class === 'safe')
  const unsafe = branches.filter((b) => b.verdict.class !== 'safe')
  const what = branches.length === 1 ? 'branch' : 'branches'

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    // Not a button: Return must neither confirm nor cancel by accident.
    title.current?.focus()
    // Closing gives the focus back to the button that opened it.
    return () => element?.close()
  }, [])

  useEffect(() => {
    let left = false
    api.countLostCommits(projectId, targets).then(
      (counts) => {
        if (!left) setLost(new Map(counts.map(({ branch, commits }) => [branch, commits])))
      },
      () => {
        if (!left) setLost(new Map(targets.map(({ branch }) => [branch, null])))
      }
    )
    return () => {
      left = true
    }
  }, [api, projectId, targets])

  useEffect(() => {
    // Before the listener of the view, which would take the same Escape to mean "back to the overview".
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (!busy) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onClose])

  const confirm = async (): Promise<void> => {
    // A button that gets disabled loses the focus.
    title.current?.focus()
    setBusy(true)
    setFailure(null)
    try {
      onDeleted(await api.deleteBranches(projectId, targets))
    } catch (error) {
      setFailure(rejectionText(error, `Couldn't delete the ${what}.`))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => event.preventDefault()}
      className="m-auto max-h-[80vh] w-[32rem] max-w-[90vw] flex-col rounded-md border border-line-strong bg-surface p-0 text-sm text-fg shadow-lg shadow-shadow/40 backdrop:bg-shadow/50 open:flex"
    >
      <h2 ref={title} id={titleId} tabIndex={-1} className="m-0 px-5 pt-4 text-lg font-semibold outline-none">
        {branches.length === 1 ? 'Delete this local branch?' : `Delete ${branches.length} local branches?`}
      </h2>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-3">
        {unsafe.length > 0 && (
          <section aria-label="Not safe to clean yet">
            <p className="m-0 flex items-baseline gap-1.5 font-medium text-danger">
              <WarningIcon size={12} className="shrink-0 translate-y-0.5" />
              {unsafe.length === 1
                ? 'You are about to delete a branch that is not safe to clean yet'
                : `You are about to delete ${unsafe.length} branches that are not safe to clean yet`}
            </p>
            <BranchList branches={unsafe} lost={lost} />
          </section>
        )}
        {safe.length > 0 && (
          <section aria-label="Safe to clean">
            {unsafe.length > 0 && <p className="m-0 font-medium">Safe to clean</p>}
            <BranchList branches={safe} lost={lost} />
          </section>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
        <p aria-live="polite" className="m-0 mr-auto text-muted">
          {busy ? 'Deleting…' : lost === null ? 'Counting the commits that would be lost…' : ''}
        </p>
        {failure !== null && (
          <p role="alert" className="m-0 mr-auto text-danger">
            {failure}
          </p>
        )}
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={busy || lost === null} onClick={() => void confirm()}>
          Delete {branches.length === 1 ? what : `${branches.length} ${what}`}
        </Button>
      </div>
    </dialog>
  )
}

/** The branches deleted since the list was last dismissed, with the hash that brings each one back. */
export function DeletedBranches({ deleted, onDismiss }: { deleted: readonly BranchAtTip[]; onDismiss: () => void }) {
  return (
    <div aria-live="polite">
      {deleted.length > 0 && (
        <div className="mb-3 rounded-md border border-line-strong bg-surface px-3 py-2 text-sm">
          <div className="flex items-start gap-3">
            <p className="m-0">
              Deleted {plural(deleted.length, 'local branch', 'local branches')}.{' '}
              <span className="text-muted">
                To bring one back, run <code className="text-fg">git branch &lt;name&gt; &lt;hash&gt;</code>. It
                works until git garbage-collects its commits.
              </span>
            </p>
            <Button variant="ghost" className="ml-auto" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
          <ul aria-label="Deleted branches" className="m-0 mt-1 list-none space-y-0.5 p-0 font-mono text-xs">
            {deleted.map(({ branch, tip }) => (
              <li key={`${branch} ${tip}`} className="flex flex-wrap gap-x-3">
                <span className="break-all text-fg">{branch}</span>
                <span className="select-all text-muted">{tip}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
