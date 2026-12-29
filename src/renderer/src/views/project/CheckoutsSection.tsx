import type { Project, SessionView } from '@shared/model'
import { sessionsInCheckout } from '../../state/selectors'
import { OpenButtons } from '../../components/OpenButtons'
import { Section } from '../../components/Section'
import { SessionChip } from '../../components/SessionChip'
import { TABLE, TD } from '../../components/table'
import { Changes, CheckedOut, WorktreeCells, WorktreeHeaders } from '../../components/WorktreeCells'

export function CheckoutsSection({ project, sessions }: { project: Project; sessions: SessionView[] }) {
  const main = project.mainCheckout
  const mainSessions = sessionsInCheckout(sessions, main.path)
  return (
    <Section title="Checkouts" count={project.worktrees.length + 1}>
      <table className={TABLE}>
        <thead>
          <tr>
            <WorktreeHeaders first="Checkout" />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={TD}>
              <div className="text-fg">Main checkout</div>
              <div className="mt-0.5">
                <CheckedOut branch={main.branch} detached={main.branch === null} sha={main.sha} />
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
          {project.worktrees.map((w) => (
            <tr key={w.path} className={w.missing ? 'opacity-75' : ''}>
              <WorktreeCells project={project} worktree={w} sessions={sessionsInCheckout(sessions, w.path)} />
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}
