// Deleting worktrees from their page: the dialog that confirms the deletion and the list of what was
// deleted.
import { useEffect, useState, type ReactNode } from 'react'
import type { NameList, WorktreeDeletion, WorktreeInspection } from '@shared/worktree-deletion'
import { describeReason } from '@shared/reasons'
import { useCockpit } from '../../state/cockpit'
import { worktreeKey, type WorktreeRow } from '../../state/worktrees'
import { plural, relativeTo } from '../../lib/format'
import { rejectionText } from '../../lib/rejection'
import { Button } from '../../components/Button'
import { ClassBadge } from '../../components/ClassBadge'
import { DeletionDialog, UnsafeWarning } from '../../components/DeletionDialog'
import { CheckedOut, OPERATION_LABEL } from '../../components/WorktreeCells'

/** What the main process read of each worktree, by key; null while it reads. */
type Inspections = ReadonlyMap<string, WorktreeInspection> | null

/** ".env, notes.txt and 3 more". */
function joinNames({ names, total }: NameList): string {
  const more = total - names.length
  return more > 0 ? `${names.join(', ')} and ${more} more` : names.join(', ')
}

function lostFiles({ modified, untracked }: WorktreeInspection): string | null {
  const parts = [modified > 0 ? `${modified} modified` : '', untracked > 0 ? `${untracked} untracked` : ''].filter(Boolean)
  if (parts.length === 0) return null
  return `${parts.join(' and ')} would be lost, and cannot be brought back`
}

/** What deleting one worktree would lose. Nothing when it would lose nothing. */
function Losses({ row, inspection, withBranches }: { row: WorktreeRow; inspection: WorktreeInspection; withBranches: boolean }) {
  const { ops, ignoredFiles, ignoredFolders, branch } = inspection
  const files = lostFiles(inspection)
  const commits = withBranches ? inspection.lostCommitsWithBranches : inspection.lostCommits
  const line = (key: string, tone: string, text: ReactNode): ReactNode => (
    <div key={key} className={`break-words ${tone}`}>
      {text}
    </div>
  )
  return (
    <>
      {files !== null && line('files', 'text-danger', files)}
      {ops.map((op) => line(op, 'text-danger', `${OPERATION_LABEL[op]}: it would be lost`))}
      {commits === null && line('commits', 'text-danger', 'The commits that would be lost could not be counted')}
      {commits !== null && commits > 0 && line('commits', 'text-danger', `${plural(commits, 'commit')} would be lost`)}
      {ignoredFiles.total > 0 && line('ignored', 'text-danger', `Ignored by git and lost too: ${joinNames(ignoredFiles)}`)}
      {ignoredFolders.total > 0 && line('folders', 'text-muted', `With the ignored folders: ${joinNames(ignoredFolders)}`)}
      {row.sessions.map((session) =>
        line(`session ${session.id}`, 'text-fg', `An open session still points to it: ${session.title}`)
      )}
      {withBranches &&
        row.worktree.branch !== null &&
        line(
          'branch',
          'text-fg',
          branch === null ? 'Its branch stays: long-lived branches are never deleted' : 'Its local branch is deleted too'
        )}
    </>
  )
}

function WorktreeList({
  rows,
  inspections,
  withBranches
}: {
  rows: readonly WorktreeRow[]
  inspections: Inspections
  withBranches: boolean
}) {
  return (
    <ul className="m-0 mt-1.5 list-none space-y-2.5 p-0">
      {rows.map((row) => {
        const { worktree, project } = row
        const inspection = inspections?.get(row.key)
        // The class may have changed since the page was read.
        const verdict = inspection?.verdict ?? worktree.verdict
        return (
          <li key={row.key}>
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">{project.name}</span>
              <span className="break-all font-mono text-xs text-fg" title={worktree.path}>
                {relativeTo(worktree.path, project.path)}
              </span>
              <ClassBadge cls={verdict.class} />
            </div>
            <CheckedOut branch={worktree.branch} detached={worktree.detached} sha={worktree.sha} />
            <div className="text-muted">{describeReason(verdict)}</div>
            {inspection !== undefined &&
              (inspection.refusal === null ? (
                <Losses row={row} inspection={inspection} withBranches={withBranches} />
              ) : (
                <div className="break-words text-danger">Not deleted: {inspection.refusal}</div>
              ))}
          </li>
        )
      })}
    </ul>
  )
}

/** Confirms the deletion of `rows`, as they were when it opened: they do not follow the snapshot. */
export function DeleteWorktreesDialog({
  rows,
  onClose,
  onDeleted
}: {
  rows: readonly WorktreeRow[]
  onClose: () => void
  /** Called with what became of each worktree, those that could not be deleted included; the dialog is still open. */
  onDeleted: (deletions: WorktreeDeletion[]) => void
}) {
  const api = useCockpit()
  const [targets] = useState(() => rows.map(({ project, worktree }) => ({ projectId: project.id, path: worktree.path })))
  const [inspections, setInspections] = useState<Inspections>(null)
  const [withBranches, setWithBranches] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let left = false
    api.inspectWorktrees(targets).then(
      (read) => {
        if (!left) setInspections(new Map(read.map((inspection) => [worktreeKey(inspection), inspection])))
      },
      (error: unknown) => {
        if (!left) setFailure(rejectionText(error, "Couldn't read the worktrees."))
      }
    )
    return () => {
      left = true
    }
  }, [api, targets])

  const classOf = (row: WorktreeRow) => (inspections?.get(row.key)?.verdict ?? row.worktree.verdict).class
  const isRefused = (row: WorktreeRow): boolean => (inspections?.get(row.key)?.refusal ?? null) !== null
  const refused = rows.filter(isRefused)
  const going = rows.filter((row) => !isRefused(row))
  const safe = going.filter((row) => classOf(row) === 'safe')
  const unsafe = going.filter((row) => classOf(row) !== 'safe')
  const branches = going.filter((row) => (inspections?.get(row.key)?.branch ?? null) !== null).length
  // Said beside the option too: a worktree can be Safe to clean while its branch is not.
  const losing = going.flatMap((row) => {
    const { branch = null, lostCommitsWithBranches = 0 } = inspections?.get(row.key) ?? {}
    return branch !== null && lostCommitsWithBranches !== 0 ? [branch.branch] : []
  })
  const what = going.length === 1 ? 'worktree' : `${going.length} worktrees`

  const confirm = async (): Promise<void> => {
    if (inspections === null) return
    setBusy(true)
    setFailure(null)
    const read = [...inspections.values()]
    try {
      const deletions = await api.deleteWorktrees(
        read
          .filter(({ refusal }) => refusal === null)
          .map(({ projectId, path, state, branch }) => ({ projectId, path, state, branch: withBranches ? branch : null }))
      )
      const left = read
        .filter(({ refusal }) => refusal !== null)
        .map(({ projectId, path, refusal }) => ({ projectId, path, refusal, head: null, branch: null }))
      onDeleted([...deletions, ...left])
    } catch (error) {
      setFailure(rejectionText(error, "Couldn't delete the worktrees."))
      setBusy(false)
    }
  }

  const list = (some: readonly WorktreeRow[]): ReactNode => (
    <WorktreeList rows={some} inspections={inspections} withBranches={withBranches} />
  )
  return (
    <DeletionDialog
      title={rows.length === 1 ? 'Delete this worktree?' : `Delete ${rows.length} worktrees?`}
      status={inspections === null && failure === null ? 'Reading what would be lost…' : ''}
      confirmLabel={`Delete ${what}`}
      ready={inspections !== null && going.length > 0}
      busy={busy}
      failure={failure}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      <p className="m-0 text-muted">The folder of each worktree is deleted with every file in it. Nothing goes to the Trash.</p>
      {refused.length > 0 && (
        <section aria-label="Cannot be deleted">
          <p className="m-0 font-medium">Cannot be deleted now</p>
          {list(refused)}
        </section>
      )}
      {unsafe.length > 0 && (
        <section aria-label="Not safe to clean">
          <UnsafeWarning>
            {unsafe.length === 1
              ? 'You are about to delete a worktree that is not safe to clean'
              : `You are about to delete ${unsafe.length} worktrees that are not safe to clean`}
          </UnsafeWarning>
          {list(unsafe)}
        </section>
      )}
      {safe.length > 0 && (
        <section aria-label="Safe to clean">
          {(unsafe.length > 0 || refused.length > 0) && <p className="m-0 font-medium">Safe to clean</p>}
          {list(safe)}
        </section>
      )}
      {branches > 0 && (
        <div className="border-t border-line pt-3">
          <label className="flex items-baseline gap-2">
            <input
              type="checkbox"
              checked={withBranches}
              disabled={busy}
              onChange={(event) => setWithBranches(event.target.checked)}
              className="m-0 size-4 translate-y-0.5 accent-accent"
            />
            {branches === 1 ? 'Also delete its local branch' : `Also delete their ${branches} local branches`}
          </label>
          <div aria-live="polite">
            {withBranches && losing.length > 0 && (
              <p className="m-0 mt-1 break-words text-danger">
                Commits may be lost with {losing.length === 1 ? 'this branch' : 'these branches'}: {losing.join(', ')}
              </p>
            )}
          </div>
        </div>
      )}
    </DeletionDialog>
  )
}

/** A worktree that was deleted, with the names its row had. */
export interface DeletedWorktree {
  deletion: WorktreeDeletion
  projectName: string
  folder: string
  /** It was on a branch, which holds its commits unless the branch was deleted too. */
  onBranch: boolean
}

/** The worktrees deleted since the list was last dismissed, with the hashes that bring commits back. */
export function DeletedWorktrees({ deleted, onDismiss }: { deleted: readonly DeletedWorktree[]; onDismiss: () => void }) {
  const withHash = deleted.some(({ deletion, onBranch }) => deletion.branch?.refusal === null || (!onBranch && deletion.head))
  return (
    <div aria-live="polite">
      {deleted.length > 0 && (
        <div className="mb-3 rounded-md border border-line-strong bg-surface px-3 py-2 text-sm">
          <div className="flex items-start gap-3">
            <p className="m-0">
              Deleted {plural(deleted.length, 'worktree')}.{' '}
              {withHash && (
                <span className="text-muted">
                  The files are gone. To bring back a branch, or the commits of a detached HEAD, run{' '}
                  <code className="text-fg">git branch &lt;name&gt; &lt;hash&gt;</code> in the project. It works until git
                  garbage-collects the commits.
                </span>
              )}
            </p>
            <Button variant="ghost" className="ml-auto" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
          <ul aria-label="Deleted worktrees" className="m-0 mt-1 list-none space-y-0.5 p-0 text-xs">
            {deleted.map(({ deletion, projectName, folder, onBranch }, index) => {
              const { branch, head } = deletion
              return (
                // One path can be deleted, made again and deleted again.
                <li key={`${index} ${deletion.path}`} className="flex flex-wrap gap-x-3">
                  <span className="text-fg">{projectName}</span>
                  <span className="break-all font-mono text-fg">{folder}</span>
                  {branch !== null && branch.refusal === null && (
                    <span className="break-all font-mono text-muted">
                      {branch.branch} <span className="select-all">{branch.tip}</span>
                    </span>
                  )}
                  {branch !== null && branch.refusal !== null && (
                    <span role="alert" className="break-words text-danger">
                      Its branch {branch.branch} was not deleted: {branch.refusal}
                    </span>
                  )}
                  {!onBranch && head !== null && (
                    <span className="font-mono text-muted">
                      detached at <span className="select-all">{head}</span>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
