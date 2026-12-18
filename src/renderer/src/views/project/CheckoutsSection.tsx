import type { GitOperation, Project, SessionView, TreeState, WorktreeOrigin } from '@shared/model'
import { describeReason } from '@shared/reasons'
import { sessionsInCheckout } from '../../state/selectors'
import { relativeTo, shortSha } from '../../lib/format'
import { ClassBadge } from '../../components/ClassBadge'
import { OpenButtons } from '../../components/OpenButtons'
import { Section } from '../../components/Section'
import { SessionChip } from '../../components/SessionChip'
import { LockIcon, WarningIcon } from '../../components/icons'
import { TABLE, TD, TH } from '../../components/table'

const ORIGIN_LABEL: Record<WorktreeOrigin, string> = {
  'claude-app': 'Created by the Claude app',
  claude: 'Created by Claude Code',
  cursor: 'Created by Cursor',
  tmp: 'In a temporary folder',
  other: 'Created by hand or by another tool'
}

const OPERATION_LABEL: Record<GitOperation, string> = {
  merge: 'Merge in progress',
  rebase: 'Rebase in progress',
  'cherry-pick': 'Cherry-pick in progress',
  revert: 'Revert in progress',
  bisect: 'Bisect in progress'
}

function Changes({ tree }: { tree: TreeState }) {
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

function Branch({ branch, detached, sha }: { branch: string | null; detached: boolean; sha: string | null }) {
  if (branch) return <span className="font-mono text-xs text-fg">{branch}</span>
  return (
    <span className="font-mono text-xs text-muted">
      {detached ? `detached at ${shortSha(sha)}` : 'no branch'}
    </span>
  )
}

export function CheckoutsSection({ project, sessions }: { project: Project; sessions: SessionView[] }) {
  const main = project.mainCheckout
  const mainSessions = sessionsInCheckout(sessions, main.path)
  return (
    <Section title="Checkouts" count={project.worktrees.length + 1}>
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>Checkout</th>
            <th className={TH}>Changes</th>
            <th className={TH}>Origin</th>
            <th className={TH}>Worktree class</th>
            <th className={TH}>Sessions</th>
            <th className={TH}>
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={TD}>
              <div className="text-fg">Main checkout</div>
              <div className="mt-0.5">
                <Branch branch={main.branch} detached={main.branch === null} sha={main.sha} />
              </div>
            </td>
            <td className={TD}>
              <Changes tree={main.tree} />
            </td>
            <td className={`${TD} text-muted`}>The cloned repository</td>
            <td className={`${TD} text-faint`}>
              <span title="The main checkout has no class">–</span>
            </td>
            <td className={TD}>
              <div className="flex flex-wrap gap-1">
                {mainSessions.map((s) => (
                  <SessionChip key={s.id} session={s} />
                ))}
              </div>
            </td>
            <td className={`${TD} text-right`}>
              <OpenButtons path={main.path} what="the main checkout" />
            </td>
          </tr>
          {project.worktrees.map((w) => {
            const here = sessionsInCheckout(sessions, w.path)
            const branch = w.branch === null ? undefined : project.branches.find((b) => b.name === w.branch)
            const branchDiffers = branch !== undefined && branch.verdict.class !== w.verdict.class
            return (
              <tr key={w.path} className={w.missing ? 'opacity-75' : ''}>
                <td className={TD}>
                  <div className="flex items-center gap-1.5 font-mono text-xs text-fg" title={w.path}>
                    {relativeTo(w.path, project.path)}
                    {w.locked && <LockIcon size={12} className="text-muted" aria-label="Locked" />}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <Branch branch={w.branch} detached={w.detached} sha={w.sha} />
                    {w.locked && <span className="text-xs text-muted">locked</span>}
                  </div>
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
                    {here.map((s) => (
                      <SessionChip key={s.id} session={s} />
                    ))}
                  </div>
                </td>
                <td className={`${TD} text-right`}>
                  <OpenButtons path={w.path} what={`worktree ${relativeTo(w.path, project.path)}`} disabled={w.missing} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Section>
  )
}
