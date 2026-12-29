// Deleting local branches from the branch table: the dialog that confirms the deletion and the list of
// what was deleted.
import { useEffect, useState } from 'react'
import type { BranchAtTip, BranchDeletion } from '@shared/deletion'
import type { Branch } from '@shared/model'
import { describeReason } from '@shared/reasons'
import { useCockpit } from '../../state/cockpit'
import { plural } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { Button } from '../../components/Button'
import { ClassBadge } from '../../components/ClassBadge'
import { DeletionDialog, UnsafeWarning } from '../../components/DeletionDialog'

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
  const [targets] = useState<BranchAtTip[]>(() => branches.map(({ name, sha }) => ({ branch: name, tip: sha })))
  const [lost, setLost] = useState<Lost>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const safe = branches.filter((b) => b.verdict.class === 'safe')
  const unsafe = branches.filter((b) => b.verdict.class !== 'safe')
  const what = branches.length === 1 ? 'branch' : 'branches'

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

  const confirm = async (): Promise<void> => {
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
    <DeletionDialog
      title={branches.length === 1 ? 'Delete this local branch?' : `Delete ${branches.length} local branches?`}
      status={lost === null ? 'Counting the commits that would be lost…' : ''}
      confirmLabel={`Delete ${branches.length === 1 ? what : `${branches.length} ${what}`}`}
      ready={lost !== null}
      busy={busy}
      failure={failure}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      {unsafe.length > 0 && (
        <section aria-label="Not safe to clean yet">
          <UnsafeWarning>
            {unsafe.length === 1
              ? 'You are about to delete a branch that is not safe to clean yet'
              : `You are about to delete ${unsafe.length} branches that are not safe to clean yet`}
          </UnsafeWarning>
          <BranchList branches={unsafe} lost={lost} />
        </section>
      )}
      {safe.length > 0 && (
        <section aria-label="Safe to clean">
          {unsafe.length > 0 && <p className="m-0 font-medium">Safe to clean</p>}
          <BranchList branches={safe} lost={lost} />
        </section>
      )}
    </DeletionDialog>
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
