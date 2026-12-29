// The cells of an extra worktree, the same in the checkouts of a project and on the page of the worktrees.
import type { ReactNode } from 'react'
import type { GitOperation, Project, SessionView, TreeState, Worktree, WorktreeOrigin } from '@shared/model'
import { describeReason } from '@shared/reasons'
import { relativeTo, shortSha } from '../lib/format'
import { ClassBadge } from './ClassBadge'
import { LockIcon, WarningIcon } from './icons'
import { OpenButtons } from './OpenButtons'
import { SessionChip } from './SessionChip'
import { TD, TH } from './table'

const ORIGIN_LABEL: Record<WorktreeOrigin, string> = {
  'claude-app': 'Created by the Claude app',
  claude: 'Created by Claude Code',
  cursor: 'Created by Cursor',
  tmp: 'In a temporary folder',
  other: 'Created by hand or by another tool'
}

export const OPERATION_LABEL: Record<GitOperation, string> = {
  merge: 'Merge in progress',
  rebase: 'Rebase in progress',
  'cherry-pick': 'Cherry-pick in progress',
  revert: 'Revert in progress',
  bisect: 'Bisect in progress'
}

/** Modified and untracked files, and the operations in progress. */
export function Changes({ tree }: { tree: TreeState }) {
  if (!tree.statusOk) return <span className="text-muted">git status failed</span>
  const parts: string[] = []
  if (tree.modified > 0) parts.push(`${tree.modified} modified`)
  if (tree.untracked > 0) parts.push(`${tree.untracked} untracked`)
  return (
    <>
      <div className={parts.length > 0 ? 'text-fg' : 'text-muted'}>
        {parts.length > 0 ? parts.join(', ') : 'Clean'}
      </div>
      {tree.ops.map((op) => (
        <div key={op} className="mt-0.5 inline-flex items-center gap-1 text-fg">
          <WarningIcon size={12} className="text-muted" />
          {OPERATION_LABEL[op]}
        </div>
      ))}
    </>
  )
}

/** The branch of a checkout, or the commit of a detached one. */
export function CheckedOut({ branch, detached, sha }: { branch: string | null; detached: boolean; sha: string | null }) {
  if (branch) return <span className="font-mono text-xs text-fg">{branch}</span>
  return (
    <span className="font-mono text-xs text-muted">
      {detached ? `detached at ${shortSha(sha)}` : 'no branch'}
    </span>
  )
}

/** The headers of `WorktreeCells`; `first` names the column of the folder. */
export function WorktreeHeaders({ first }: { first: string }) {
  return (
    <>
      <th className={TH}>{first}</th>
      <th className={TH}>Changes</th>
      <th className={TH}>Origin</th>
      <th className={TH}>Worktree class</th>
      <th className={TH}>Sessions</th>
      <th className={TH}>
        <span className="sr-only">Open</span>
      </th>
    </>
  )
}

export function WorktreeCells({
  project,
  worktree: w,
  sessions,
  children
}: {
  project: Project
  worktree: Worktree
  /** The sessions to show with it. */
  sessions: SessionView[]
  /** Goes under the folder and the branch. */
  children?: ReactNode
}) {
  const folder = relativeTo(w.path, project.path)
  const branch = w.branch === null ? undefined : project.branches.find((b) => b.name === w.branch)
  const branchDiffers = branch !== undefined && branch.verdict.class !== w.verdict.class
  return (
    <>
      <td className={TD}>
        <div className="flex items-center gap-1.5 font-mono text-xs text-fg" title={w.path}>
          {folder}
          {w.locked && <LockIcon size={12} className="text-muted" aria-label="Locked" />}
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <CheckedOut branch={w.branch} detached={w.detached} sha={w.sha} />
          {w.locked && <span className="text-xs text-muted">locked</span>}
        </div>
        {children}
      </td>
      <td className={TD}>
        {w.missing || w.tree === null ? (
          <span className="inline-flex items-center gap-1 text-fg">
            <WarningIcon size={12} className="text-muted" />
            Missing: the folder is gone
          </span>
        ) : (
          <Changes tree={w.tree} />
        )}
      </td>
      <td className={`${TD} text-muted`}>{ORIGIN_LABEL[w.origin]}</td>
      <td className={`${TD} max-w-[300px]`}>
        <ClassBadge cls={w.verdict.class} />
        <div className="mt-0.5 text-xs text-muted">{describeReason(w.verdict)}</div>
        {branchDiffers && (
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            Branch
            <ClassBadge cls={branch.verdict.class} />
            {describeReason(branch.verdict)}
          </div>
        )}
      </td>
      <td className={TD}>
        <div className="flex flex-wrap gap-1">
          {sessions.map((s) => (
            <SessionChip key={s.id} session={s} />
          ))}
        </div>
      </td>
      <td className={`${TD} text-right`}>
        <OpenButtons path={w.path} what={`worktree ${folder}`} disabled={w.missing} />
      </td>
    </>
  )
}
